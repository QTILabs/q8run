//! Background recorder that persists flow execution history (FUNC-008).
//!
//! The engine broadcasts execution events regardless of trigger source (API or
//! hooks). This task subscribes to that stream and writes each run's start and
//! completion into the `executions` table via [`ExecutionRepository`], so the
//! last-run status of a flow survives after it leaves the in-memory active set.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Duration;

use q8run_core::engine::EngineEvent;
use q8run_storage::repository::ExecutionRepository;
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
/// maps back to canvas nodes. Node events carry no trace id, so a run is only
/// attributed events while it is the one run of its flow in flight; if another
/// run of the same flow overlaps, both are marked `partial` instead of
/// recording events that may belong to the other run.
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

/// Routes a node/message event to the one in-flight run of its flow.
fn route_event(in_flight: &mut HashMap<Uuid, InFlight>, event: &EngineEvent) {
    let flow_id = event.flow_id();
    let traces: Vec<Uuid> = in_flight
        .iter()
        .filter(|(_, run)| run.flow_id == flow_id)
        .map(|(trace, _)| *trace)
        .collect();
    match traces.as_slice() {
        [] => {}
        [only] => {
            if let Some(run) = in_flight.get_mut(only) {
                run.log.apply(event);
            }
        }
        overlapping => {
            for trace in overlapping {
                if let Some(run) = in_flight.get_mut(trace) {
                    run.log.partial = true;
                }
            }
        }
    }
}

/// Spawns the recorder and keeps active execution ownership leases alive.
pub fn spawn(
    mut events: Receiver<EngineEvent>,
    executions: Arc<dyn ExecutionRepository>,
    owner_id: Uuid,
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
                received = events.recv() => match received {
                    Ok(EngineEvent::FlowStarted { flow_id, trace_id }) => {
                        if in_flight.contains_key(&trace_id) {
                            continue;
                        }
                        match executions.record_start(flow_id, trace_id, owner_id).await {
                            Ok(execution_id) => {
                                // A second run of the same flow makes node events
                                // ambiguous; both runs are then recorded as partial.
                                let overlaps = in_flight.values().any(|run| run.flow_id == flow_id);
                                if overlaps {
                                    for run in in_flight.values_mut().filter(|run| run.flow_id == flow_id) {
                                        run.log.partial = true;
                                    }
                                }
                                let log = RunLog {
                                    partial: overlaps,
                                    ..RunLog::default()
                                };
                                in_flight.insert(trace_id, InFlight { execution_id, flow_id, log });
                            }
                            Err(error) => warn!(%error, %flow_id, "Failed to record execution start"),
                        }
                    }
                    Ok(EngineEvent::FlowCompleted { trace_id, duration_ms, .. }) => {
                        if let Some(run) = in_flight.remove(&trace_id) {
                            if let Err(error) = executions
                                .record_completion(run.execution_id, owner_id, "completed", duration_ms, None, &run.log.to_json())
                                .await
                            {
                                warn!(%error, "Failed to record execution completion");
                            }
                        }
                    }
                    Ok(EngineEvent::FlowError { trace_id, error, .. }) => {
                        if let Some(run) = in_flight.remove(&trace_id) {
                            if let Err(record_error) = executions
                                .record_completion(run.execution_id, owner_id, "error", 0, Some(&error), &run.log.to_json())
                                .await
                            {
                                warn!(%record_error, "Failed to record execution error");
                            }
                        }
                    }
                    Ok(EngineEvent::FlowStopped { trace_id, duration_ms, .. }) => {
                        if let Some(run) = in_flight.remove(&trace_id) {
                            if let Err(error) = executions
                                .record_completion(run.execution_id, owner_id, "stopped", duration_ms, None, &run.log.to_json())
                                .await
                            {
                                warn!(%error, "Failed to record stopped execution");
                            }
                        }
                    }
                    Ok(event) => route_event(&mut in_flight, &event),
                    Err(RecvError::Lagged(missed)) => {
                        warn!(missed, "Execution recorder lagged; some runs may be unrecorded");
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
    use serde_json::json;

    fn ids() -> (Uuid, Uuid, Uuid) {
        (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7())
    }

    #[test]
    fn records_node_outcomes_and_messages_per_connection() {
        let (flow, a, b) = ids();
        let mut log = RunLog::default();
        log.apply(&EngineEvent::NodeStarted {
            flow_id: flow,
            node_id: a,
        });
        log.apply(&EngineEvent::NodeCompleted {
            flow_id: flow,
            node_id: a,
            duration_us: 1200,
            output_preview: Some(json!({ "ok": true })),
        });
        for _ in 0..2 {
            log.apply(&EngineEvent::MessageSent {
                flow_id: flow,
                from_node: a,
                to_node: b,
                message_id: Uuid::now_v7(),
                payload_preview: None,
            });
        }
        log.apply(&EngineEvent::NodeError {
            flow_id: flow,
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
        let mut log = RunLog::default();
        log.apply(&EngineEvent::NodeStarted {
            flow_id: flow,
            node_id: a,
        });
        log.apply(&EngineEvent::NodeWaitingExternal {
            flow_id: flow,
            node_id: a,
        });
        assert_eq!(
            log.to_json()["nodes"][a.to_string()]["status"],
            "waiting_external"
        );
        log.apply(&EngineEvent::NodeExternalResolved {
            flow_id: flow,
            node_id: a,
        });
        assert_eq!(log.to_json()["nodes"][a.to_string()]["status"], "completed");
    }

    #[test]
    fn oversized_logs_drop_outputs_and_say_so() {
        let (flow, _, _) = ids();
        let mut log = RunLog::default();
        let big = "x".repeat(2_000);
        for _ in 0..200 {
            log.apply(&EngineEvent::NodeCompleted {
                flow_id: flow,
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
    fn overlapping_runs_of_one_flow_are_partial_and_get_no_events() {
        let (flow, node, _) = ids();
        let (first, second, other) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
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
            other,
            InFlight {
                execution_id: Uuid::now_v7(),
                flow_id: Uuid::now_v7(),
                log: RunLog::default(),
            },
        );

        route_event(
            &mut in_flight,
            &EngineEvent::NodeStarted {
                flow_id: flow,
                node_id: node,
            },
        );
        for trace in [first, second] {
            let run = &in_flight[&trace];
            assert!(run.log.partial, "overlap must be flagged");
            assert!(
                run.log.nodes.is_empty(),
                "ambiguous events must not be attributed"
            );
        }
        assert!(!in_flight[&other].log.partial);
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
                node_id: node,
            },
        );
        assert_eq!(
            in_flight[&trace].log.to_json()["nodes"][node.to_string()]["status"],
            "skipped"
        );
    }
}
