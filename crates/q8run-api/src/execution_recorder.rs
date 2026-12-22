//! Background recorder that persists flow execution history (FUNC-008).
//!
//! The engine broadcasts execution events regardless of trigger source (API or
//! hooks). This task subscribes to that stream and writes each run's start and
//! completion into the `executions` table via [`ExecutionRepository`], so the
//! last-run status of a flow survives after it leaves the in-memory active set.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Duration;

use crate::cluster::PgClusterCoordinator;
use crate::event_fanout;
use q8run_core::engine::EngineEvent;
use q8run_storage::repository::ExecutionRepository;
use serde_json::{json, Value};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::broadcast::Receiver;
use tracing::{debug, warn};
use uuid::Uuid;

/// Most nodes recorded per run; a run beyond this keeps counting edges only.
const MAX_LOGGED_NODES: usize = 500;
/// Serialized `node_logs` above this drops the per-node output previews.
const MAX_NODE_LOGS_BYTES: usize = 256 * 1024;

#[derive(Debug)]
struct NodeRecord {
    status: &'static str,
    duration_us: Option<u64>,
    output: Option<serde_json::Value>,
    error: Option<String>,
}

/// What one run did, per node and per connection, for replay in the editor.
///
/// Keys are engine node ids (`uuid_v5(flow id, canvas id)`), which the editor
/// maps back to canvas nodes. Trace ids route events to their exact execution,
/// including overlapping runs. A lagged event stream marks active runs partial.
#[derive(Debug, Default)]
struct RunLog {
    nodes: BTreeMap<Uuid, NodeRecord>,
    /// `"{from}>{to}"` engine node ids -> messages sent over the connection.
    edges: BTreeMap<String, u64>,
    partial: bool,
}

impl RunLog {
    fn apply(&mut self, event: &EngineEvent) {
        match event {
            EngineEvent::NodeStarted { node_id, .. } => {
                self.record(*node_id, "running", |_| {});
            }
            EngineEvent::NodeWaitingExternal { node_id, .. } => {
                self.record(*node_id, "waiting_external", |_| {});
            }
            // The external wait finished and the flow resumes: the node is done.
            EngineEvent::NodeExternalResolved { node_id, .. } => {
                self.record(*node_id, "completed", |_| {});
            }
            EngineEvent::NodeCompleted {
                node_id,
                duration_us,
                output_preview,
                ..
            } => {
                let (duration_us, output) = (*duration_us, output_preview.clone());
                self.record(*node_id, "completed", |r| {
                    r.duration_us = Some(duration_us);
                    r.output = output;
                });
            }
            EngineEvent::NodeSkipped { node_id, .. } => {
                self.record(*node_id, "skipped", |_| {});
            }
            EngineEvent::NodeError { node_id, error, .. } => {
                let error = error.clone();
                self.record(*node_id, "error", |r| r.error = Some(error));
            }
            EngineEvent::MessageSent {
                from_node, to_node, ..
            } => {
                *self
                    .edges
                    .entry(format!("{from_node}>{to_node}"))
                    .or_insert(0) += 1;
            }
            _ => {}
        }
    }

    fn record(
        &mut self,
        node_id: Uuid,
        status: &'static str,
        update: impl FnOnce(&mut NodeRecord),
    ) {
        if !self.nodes.contains_key(&node_id) && self.nodes.len() >= MAX_LOGGED_NODES {
            self.partial = true;
            return;
        }
        let record = self.nodes.entry(node_id).or_insert(NodeRecord {
            status,
            duration_us: None,
            output: None,
            error: None,
        });
        record.status = status;
        update(record);
    }

    /// The value stored in `executions.node_logs`.
    fn to_json(&self) -> serde_json::Value {
        let build = |with_output: bool| {
            let nodes: serde_json::Map<String, serde_json::Value> = self
                .nodes
                .iter()
                .map(|(id, r)| {
                    let mut entry = serde_json::json!({ "status": r.status });
                    if let Some(us) = r.duration_us {
                        entry["duration_us"] = us.into();
                    }
                    if let Some(error) = &r.error {
                        entry["error"] = error.clone().into();
                    }
                    if with_output {
                        if let Some(output) = &r.output {
                            entry["output"] = output.clone();
                        }
                    }
                    (id.to_string(), entry)
                })
                .collect();
            serde_json::json!({
                "version": 1,
                "partial": self.partial || !with_output,
                "outputs_dropped": !with_output,
                "nodes": nodes,
                "edges": self.edges,
            })
        };
        let full = build(true);
        if full.to_string().len() <= MAX_NODE_LOGS_BYTES {
            full
        } else {
            build(false)
        }
    }
}

struct InFlight {
    execution_id: Uuid,
    flow_id: Uuid,
    log: RunLog,
}

/// Routes a node/message event to its trace's in-flight run.
fn route_event(in_flight: &mut HashMap<Uuid, InFlight>, event: &EngineEvent) {
    let Some(trace_id) = event.trace_id() else {
        return;
    };
    if let Some(run) = in_flight.get_mut(&trace_id) {
        if run.flow_id == event.flow_id() {
            run.log.apply(event);
        }
    }
}

fn take_matching(
    in_flight: &mut HashMap<Uuid, InFlight>,
    flow_id: Uuid,
    trace_id: Uuid,
) -> Option<InFlight> {
    if in_flight
        .get(&trace_id)
        .is_some_and(|run| run.flow_id == flow_id)
    {
        in_flight.remove(&trace_id)
    } else {
        None
    }
}

fn execution_changed_event(flow_id: Uuid, trace_id: Uuid) -> Value {
    json!({
        "type": "execution_changed",
        "flow_id": flow_id.to_string(),
        "trace_id": trace_id.to_string(),
    })
}

/// Spawns the recorder and keeps active execution ownership leases alive.
pub fn spawn(
    mut engine_events: Receiver<EngineEvent>,
    executions: Arc<dyn ExecutionRepository>,
    owner_id: Uuid,
    client_events: tokio::sync::broadcast::Sender<Value>,
    cluster: Option<Arc<PgClusterCoordinator>>,
) {
    tokio::spawn(async move {
        let mut in_flight: HashMap<Uuid, InFlight> = HashMap::new();
        let mut heartbeat = tokio::time::interval(Duration::from_secs(5));
        heartbeat.tick().await;

        loop {
            tokio::select! {
                _ = heartbeat.tick() => {
                    if let Err(error) = executions.heartbeat_running(owner_id).await {
                        warn!(%error, %owner_id, "Failed to refresh execution owner lease");
                    }
                }
                received = engine_events.recv() => match received {
                    Ok(EngineEvent::FlowStarted { flow_id, trace_id }) => {
                        if in_flight.contains_key(&trace_id) {
                            continue;
                        }
                        match executions.record_start(flow_id, trace_id, owner_id).await {
                            Ok(execution_id) => {
                                in_flight.insert(
                                    trace_id,
                                    InFlight {
                                        execution_id,
                                        flow_id,
                                        log: RunLog::default(),
                                    },
                                );
                                event_fanout::publish(
                                    &client_events,
                                    cluster.as_deref(),
                                    flow_id,
                                    execution_changed_event(flow_id, trace_id),
                                )
                                .await;
                            }
                            Err(error) => warn!(%error, %flow_id, "Failed to record execution start"),
                        }
                    }
                    Ok(EngineEvent::FlowCompleted { flow_id, trace_id, duration_ms }) => {
                        if let Some(run) = take_matching(&mut in_flight, flow_id, trace_id) {
                            match executions
                                .record_completion(run.execution_id, owner_id, "completed", duration_ms, None, &run.log.to_json())
                                .await
                            {
                                Ok(()) => event_fanout::publish(
                                    &client_events,
                                    cluster.as_deref(),
                                    flow_id,
                                    execution_changed_event(flow_id, trace_id),
                                )
                                .await,
                                Err(error) => warn!(%error, %flow_id, %trace_id, "Failed to record execution completion"),
                            }
                        }
                    }
                    Ok(EngineEvent::FlowError { flow_id, trace_id, error }) => {
                        if let Some(run) = take_matching(&mut in_flight, flow_id, trace_id) {
                            match executions
                                .record_completion(run.execution_id, owner_id, "error", 0, Some(&error), &run.log.to_json())
                                .await
                            {
                                Ok(()) => event_fanout::publish(
                                    &client_events,
                                    cluster.as_deref(),
                                    flow_id,
                                    execution_changed_event(flow_id, trace_id),
                                )
                                .await,
                                Err(record_error) => warn!(%record_error, %flow_id, %trace_id, "Failed to record execution error"),
                            }
                        }
                    }
                    Ok(EngineEvent::FlowStopped { flow_id, trace_id, duration_ms }) => {
                        if let Some(run) = take_matching(&mut in_flight, flow_id, trace_id) {
                            match executions
                                .record_completion(run.execution_id, owner_id, "stopped", duration_ms, None, &run.log.to_json())
                                .await
                            {
                                Ok(()) => event_fanout::publish(
                                    &client_events,
                                    cluster.as_deref(),
                                    flow_id,
                                    execution_changed_event(flow_id, trace_id),
                                )
                                .await,
                                Err(error) => warn!(%error, %flow_id, %trace_id, "Failed to record stopped execution"),
                            }
                        }
                    }
                    Ok(event) => route_event(&mut in_flight, &event),
                    Err(RecvError::Lagged(missed)) => {
                        for run in in_flight.values_mut() {
                            run.log.partial = true;
                        }
                        warn!(missed, "Execution recorder lagged; active runs marked partial");
                    }
                    Err(RecvError::Closed) => {
                        debug!("Engine event stream closed; execution recorder stopping");
                        break;
                    }
                }
            }
        }
    });
}

/// Reconciles PostgreSQL executions after their owner lease expires.
pub fn spawn_stale_reaper(executions: Arc<dyn ExecutionRepository>) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(5));
        interval.tick().await;
        loop {
            interval.tick().await;
            match executions
                .interrupt_stale_running(
                    chrono::Utc::now() - chrono::Duration::seconds(15),
                    "Interrupted: the owning server stopped while this run was in progress",
                )
                .await
            {
                Ok(0) => {}
                Ok(count) => warn!(
                    executions = count,
                    "Interrupted runs with expired owner leases"
                ),
                Err(error) => warn!(%error, "Could not reconcile expired execution owner leases"),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use q8run_core::flow::Flow;
    use q8run_storage::repository::{
        personal_workspace_id, FlowRepository, UserRecord, UserRepository,
    };
    use q8run_storage::sqlite::SqliteStorage;
    use serde_json::json;
    use tokio::sync::broadcast;

    fn ids() -> (Uuid, Uuid, Uuid) {
        (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7())
    }

    #[test]
    fn records_node_outcomes_and_messages_per_connection() {
        let (flow, a, b) = ids();
        let trace = Uuid::now_v7();
        let mut log = RunLog::default();
        log.apply(&EngineEvent::NodeStarted {
            flow_id: flow,
            trace_id: trace,
            node_id: a,
        });
        log.apply(&EngineEvent::NodeCompleted {
            flow_id: flow,
            trace_id: trace,
            node_id: a,
            duration_us: 1200,
            output_preview: Some(json!({ "ok": true })),
        });
        for _ in 0..2 {
            log.apply(&EngineEvent::MessageSent {
                flow_id: flow,
                trace_id: trace,
                from_node: a,
                to_node: b,
                message_id: Uuid::now_v7(),
                payload_preview: None,
            });
        }
        log.apply(&EngineEvent::NodeError {
            flow_id: flow,
            trace_id: trace,
            node_id: b,
            error: "boom".into(),
        });
        let value = log.to_json();
        assert_eq!(value["version"], 1);
        assert_eq!(value["partial"], false);
        assert_eq!(value["nodes"][a.to_string()]["status"], "completed");
        assert_eq!(value["nodes"][a.to_string()]["duration_us"], 1200);
        assert_eq!(
            value["nodes"][a.to_string()]["output"],
            json!({ "ok": true })
        );
        assert_eq!(value["nodes"][b.to_string()]["status"], "error");
        assert_eq!(value["nodes"][b.to_string()]["error"], "boom");
        assert_eq!(value["edges"][format!("{a}>{b}")], 2);
    }

    #[test]
    fn a_resolved_external_wait_is_recorded_as_completed() {
        let (flow, a, _) = ids();
        let trace = Uuid::now_v7();
        let mut log = RunLog::default();
        log.apply(&EngineEvent::NodeStarted {
            flow_id: flow,
            trace_id: trace,
            node_id: a,
        });
        log.apply(&EngineEvent::NodeWaitingExternal {
            flow_id: flow,
            trace_id: trace,
            node_id: a,
        });
        assert_eq!(
            log.to_json()["nodes"][a.to_string()]["status"],
            "waiting_external"
        );
        log.apply(&EngineEvent::NodeExternalResolved {
            flow_id: flow,
            trace_id: trace,
            node_id: a,
        });
        assert_eq!(log.to_json()["nodes"][a.to_string()]["status"], "completed");
    }

    #[test]
    fn oversized_logs_drop_outputs_and_say_so() {
        let (flow, _, _) = ids();
        let trace = Uuid::now_v7();
        let mut log = RunLog::default();
        let big = "x".repeat(2_000);
        for _ in 0..200 {
            log.apply(&EngineEvent::NodeCompleted {
                flow_id: flow,
                trace_id: trace,
                node_id: Uuid::now_v7(),
                duration_us: 1,
                output_preview: Some(json!({ "blob": big })),
            });
        }
        let value = log.to_json();
        assert!(value.to_string().len() <= MAX_NODE_LOGS_BYTES);
        assert_eq!(value["outputs_dropped"], true);
        assert_eq!(value["partial"], true);
        assert_eq!(value["nodes"].as_object().map(|n| n.len()), Some(200));
    }

    #[test]
    fn same_flow_traces_keep_event_logs_separate() {
        let (flow, first_node, second_node) = ids();
        let first = Uuid::now_v7();
        let second = Uuid::now_v7();
        let other_flow = Uuid::now_v7();
        let other_trace = Uuid::now_v7();
        let mut in_flight = HashMap::new();
        for trace in [first, second] {
            in_flight.insert(
                trace,
                InFlight {
                    execution_id: Uuid::now_v7(),
                    flow_id: flow,
                    log: RunLog::default(),
                },
            );
        }
        in_flight.insert(
            other_trace,
            InFlight {
                execution_id: Uuid::now_v7(),
                flow_id: other_flow,
                log: RunLog::default(),
            },
        );

        route_event(
            &mut in_flight,
            &EngineEvent::NodeStarted {
                flow_id: flow,
                trace_id: first,
                node_id: first_node,
            },
        );
        route_event(
            &mut in_flight,
            &EngineEvent::MessageSent {
                flow_id: flow,
                trace_id: first,
                from_node: first_node,
                to_node: second_node,
                message_id: Uuid::now_v7(),
                payload_preview: None,
            },
        );
        route_event(
            &mut in_flight,
            &EngineEvent::NodeCompleted {
                flow_id: flow,
                trace_id: first,
                node_id: first_node,
                duration_us: 10,
                output_preview: Some(json!({ "run": "first" })),
            },
        );
        route_event(
            &mut in_flight,
            &EngineEvent::NodeStarted {
                flow_id: flow,
                trace_id: second,
                node_id: second_node,
            },
        );
        route_event(
            &mut in_flight,
            &EngineEvent::MessageSent {
                flow_id: flow,
                trace_id: second,
                from_node: second_node,
                to_node: first_node,
                message_id: Uuid::now_v7(),
                payload_preview: None,
            },
        );
        route_event(
            &mut in_flight,
            &EngineEvent::NodeCompleted {
                flow_id: flow,
                trace_id: second,
                node_id: second_node,
                duration_us: 20,
                output_preview: Some(json!({ "run": "second" })),
            },
        );

        let first_log = &in_flight[&first].log;
        assert!(!first_log.partial);
        assert_eq!(first_log.nodes.len(), 1);
        assert_eq!(
            first_log.nodes[&first_node].output,
            Some(json!({ "run": "first" }))
        );
        assert_eq!(first_log.edges[&format!("{first_node}>{second_node}")], 1);

        let second_log = &in_flight[&second].log;
        assert!(!second_log.partial);
        assert_eq!(second_log.nodes.len(), 1);
        assert_eq!(
            second_log.nodes[&second_node].output,
            Some(json!({ "run": "second" }))
        );
        assert_eq!(second_log.edges[&format!("{second_node}>{first_node}")], 1);
        assert!(in_flight[&other_trace].log.nodes.is_empty());
    }

    #[test]
    fn terminal_event_must_match_flow_and_trace() {
        let (flow, node, _) = ids();
        let trace = Uuid::now_v7();
        let mut in_flight = HashMap::from([(
            trace,
            InFlight {
                execution_id: Uuid::now_v7(),
                flow_id: flow,
                log: RunLog::default(),
            },
        )]);
        assert!(take_matching(&mut in_flight, Uuid::now_v7(), trace).is_none());
        assert!(take_matching(&mut in_flight, flow, Uuid::now_v7()).is_none());
        route_event(
            &mut in_flight,
            &EngineEvent::NodeSkipped {
                flow_id: flow,
                trace_id: trace,
                node_id: node,
            },
        );
        assert!(take_matching(&mut in_flight, flow, trace).is_some());
    }

    #[test]
    fn a_single_run_receives_its_flows_events() {
        let (flow, node, _) = ids();
        let trace = Uuid::now_v7();
        let mut in_flight = HashMap::new();
        in_flight.insert(
            trace,
            InFlight {
                execution_id: Uuid::now_v7(),
                flow_id: flow,
                log: RunLog::default(),
            },
        );
        route_event(
            &mut in_flight,
            &EngineEvent::NodeSkipped {
                flow_id: flow,
                trace_id: trace,
                node_id: node,
            },
        );
        assert_eq!(
            in_flight[&trace].log.to_json()["nodes"][node.to_string()]["status"],
            "skipped"
        );
    }

    #[tokio::test]
    async fn overlapping_runs_resume_and_complete_by_trace() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        let storage = Arc::new(SqliteStorage::from_pool(pool));
        storage.migrate().await.unwrap();
        let owner_id = Uuid::now_v7();
        storage
            .create_user(&UserRecord {
                id: owner_id,
                email: format!("{owner_id}@example.test"),
                username: format!("user-{}", owner_id.simple()),
                password_hash: "unused".into(),
                roles: vec!["user".into()],
                created_at: Utc::now(),
                updated_at: Utc::now(),
            })
            .await
            .unwrap();
        let flow = Flow::new("overlapping trace logs");
        let workspace_id = personal_workspace_id(owner_id);
        storage
            .save_flow_in_workspace(workspace_id, &flow, Some(owner_id))
            .await
            .unwrap();

        let (engine_events, recorder_events) = broadcast::channel(32);
        let (client_events, mut notifications) = broadcast::channel(16);
        spawn(
            recorder_events,
            storage.clone(),
            owner_id,
            client_events,
            None,
        );

        let first_trace = Uuid::now_v7();
        let second_trace = Uuid::now_v7();
        let first_node = Uuid::now_v7();
        let second_node = Uuid::now_v7();
        for event in [
            EngineEvent::FlowStarted {
                flow_id: flow.id,
                trace_id: first_trace,
            },
            EngineEvent::FlowStarted {
                flow_id: flow.id,
                trace_id: second_trace,
            },
            EngineEvent::NodeStarted {
                flow_id: flow.id,
                trace_id: first_trace,
                node_id: first_node,
            },
            EngineEvent::MessageSent {
                flow_id: flow.id,
                trace_id: first_trace,
                from_node: first_node,
                to_node: second_node,
                message_id: Uuid::now_v7(),
                payload_preview: None,
            },
            EngineEvent::NodeStarted {
                flow_id: flow.id,
                trace_id: second_trace,
                node_id: second_node,
            },
            EngineEvent::MessageSent {
                flow_id: flow.id,
                trace_id: second_trace,
                from_node: second_node,
                to_node: first_node,
                message_id: Uuid::now_v7(),
                payload_preview: None,
            },
            // Resuming the first trace must keep its already-recorded edge.
            EngineEvent::FlowStarted {
                flow_id: flow.id,
                trace_id: first_trace,
            },
            EngineEvent::NodeCompleted {
                flow_id: flow.id,
                trace_id: first_trace,
                node_id: first_node,
                duration_us: 10,
                output_preview: Some(json!({ "run": "first" })),
            },
            EngineEvent::NodeCompleted {
                flow_id: flow.id,
                trace_id: second_trace,
                node_id: second_node,
                duration_us: 20,
                output_preview: Some(json!({ "run": "second" })),
            },
            EngineEvent::FlowCompleted {
                flow_id: flow.id,
                trace_id: second_trace,
                duration_ms: 20,
            },
            EngineEvent::FlowCompleted {
                flow_id: flow.id,
                trace_id: first_trace,
                duration_ms: 30,
            },
        ] {
            engine_events.send(event).unwrap();
        }

        for _ in 0..4 {
            let changed = tokio::time::timeout(Duration::from_secs(5), async {
                loop {
                    let event = notifications.recv().await.unwrap();
                    if event["type"] == "execution_changed" {
                        return event;
                    }
                }
            })
            .await
            .expect("each successful history write is announced");
            assert_eq!(changed["flow_id"], flow.id.to_string());
        }

        let history = storage
            .get_history_in_workspace(workspace_id, flow.id, 10)
            .await
            .unwrap();
        assert_eq!(history.len(), 2);
        let first = history
            .iter()
            .find(|run| run.trace_id == first_trace)
            .unwrap();
        assert_eq!(first.status, "completed");
        assert_eq!(first.node_logs["partial"], false);
        assert_eq!(first.node_logs["nodes"].as_object().unwrap().len(), 1);
        assert_eq!(
            first.node_logs["nodes"][first_node.to_string()]["output"],
            json!({ "run": "first" })
        );
        assert_eq!(first.node_logs["edges"].as_object().unwrap().len(), 1);
        assert_eq!(
            first.node_logs["edges"][format!("{first_node}>{second_node}")],
            1
        );

        let second = history
            .iter()
            .find(|run| run.trace_id == second_trace)
            .unwrap();
        assert_eq!(second.status, "completed");
        assert_eq!(second.node_logs["partial"], false);
        assert_eq!(second.node_logs["nodes"].as_object().unwrap().len(), 1);
        assert_eq!(
            second.node_logs["nodes"][second_node.to_string()]["output"],
            json!({ "run": "second" })
        );
        assert_eq!(second.node_logs["edges"].as_object().unwrap().len(), 1);
        assert_eq!(
            second.node_logs["edges"][format!("{second_node}>{first_node}")],
            1
        );
    }
}
