//! A node's `validate()` is applied when a flow is checked and when it runs:
//! with `node_factory!` nodes it used to be dead code.

use q8run_core::engine::{EngineEvent, ExecutionOutcome, FlowEngine, NodeExecutorFactory};
use q8run_core::flow::Flow;
use q8run_core::message::FlowMessage;
use q8run_core::node::{Node, PortType};
use serde_json::{json, Value};
use uuid::Uuid;

fn flow_with(node_type: &str, config: Value) -> (Flow, Uuid) {
    let mut flow = Flow::new("v");
    let node = Node::new("n", node_type)
        .with_input("input", PortType::Any)
        .with_config(config);
    let id = node.id;
    flow.add_node(node);
    (flow, id)
}

async fn engine() -> FlowEngine {
    let engine = FlowEngine::new();
    q8run_core::nodes::register_builtin_nodes(&engine).await;
    engine
}

#[tokio::test]
async fn misconfigured_nodes_are_reported_before_they_run() {
    let engine = engine().await;
    let bad = [
        ("batch", json!({"size": 0})),
        ("aggregator", json!({"operation": "bogus"})),
        ("database", json!({"query": ""})),
        ("mqtt", json!({"topic": ""})),
        ("llm", json!({"provider": "nope", "apiKey": "k"})),
        ("llm", json!({"provider": "openai", "apiKey": ""})),
        (
            "embeddings",
            json!({"provider": "anthropic", "apiKey": "k"}),
        ),
        ("twilio", json!({"accountSid": ""})),
        ("crm", json!({"apiKey": ""})),
        (
            "mcp",
            json!({"serverUrl": "https://x.example/mcp", "tool": "t", "timeoutMs": 0}),
        ),
        ("conversation-memory", json!({"action": "summary"})),
        (
            "http-request",
            json!({"url": "https://x.example", "method": "FETCH"}),
        ),
        ("text-splitter", json!({"chunkSize": 0})),
    ];
    for (node_type, config) in bad {
        let (flow, id) = flow_with(node_type, config.clone());
        let problems = engine.validate_nodes(&flow).await;
        assert_eq!(problems.len(), 1, "{node_type} {config} was accepted");
        assert_eq!(problems[0].0, id);
        assert_eq!(problems[0].1, node_type);
    }

    let (ok, _) = flow_with("batch", json!({"size": 5}));
    assert!(engine.validate_nodes(&ok).await.is_empty());
}

#[tokio::test]
async fn a_disabled_node_is_not_validated() {
    let engine = engine().await;
    let (mut flow, id) = flow_with("batch", json!({"size": 0}));
    flow.nodes.iter_mut().find(|n| n.id == id).unwrap().enabled = false;
    assert!(engine.validate_nodes(&flow).await.is_empty());
}

#[tokio::test]
async fn running_a_misconfigured_node_fails_with_its_message() {
    let engine = engine().await;
    let (flow, id) = flow_with("batch", json!({"size": 0}));
    let msg = FlowMessage::new(id, "trigger", json!([1, 2]), Uuid::now_v7());
    match engine
        .execute_with_trigger_and_wait(flow, msg)
        .await
        .unwrap()
    {
        ExecutionOutcome::Failed(error) => assert!(error.contains("Batch size"), "{error}"),
        other => panic!("expected a failure, got {other:?}"),
    }
}

/// trigger -> `node_type` (error port wired to a debug node) and whether the
/// debug node ran.
async fn error_edge_receives(
    node_type: &str,
    config: Value,
    payload: Value,
) -> (ExecutionOutcome, bool) {
    let engine = engine().await;
    let mut flow = Flow::new("e");
    let node = Node::new("n", node_type)
        .with_input("input", PortType::Any)
        .with_output("output", PortType::Any)
        .with_output("error", PortType::Any)
        .with_config(config);
    let handler = Node::new("handler", "debug").with_input("input", PortType::Any);
    let (node_id, handler_id) = (node.id, handler.id);
    flow.add_node(node);
    flow.add_node(handler);
    flow.connect(node_id, "error", handler_id, "input").unwrap();
    let mut events = engine.subscribe_events();
    let msg = FlowMessage::new(node_id, "trigger", payload, Uuid::now_v7());
    let outcome = engine
        .execute_with_trigger_and_wait(flow, msg)
        .await
        .unwrap();
    let mut handled = false;
    while let Ok(event) = events.try_recv() {
        handled |=
            matches!(event, EngineEvent::NodeStarted { node_id, .. } if node_id == handler_id);
    }
    (outcome, handled)
}

#[tokio::test]
async fn bad_input_goes_to_the_error_port_when_it_is_wired() {
    // Not arrays / missing fields: these used to fail the whole flow.
    let cases = [
        ("aggregator", json!({"operation": "count"}), json!({"x": 1})),
        ("batch", json!({"size": 2}), json!({"x": 1})),
        ("csv", json!({"action": "stringify"}), json!({"x": 1})),
        (
            "crm",
            json!({"provider": "hubspot", "apiKey": "k", "action": "get_contact"}),
            json!({}),
        ),
    ];
    for (node_type, config, payload) in cases {
        let (outcome, handled) = error_edge_receives(node_type, config, payload).await;
        assert_eq!(outcome, ExecutionOutcome::Completed, "{node_type}");
        assert!(
            handled,
            "{node_type}: the error port did not receive the failure"
        );
    }
}

#[tokio::test]
async fn without_an_error_edge_the_failure_still_fails_the_flow() {
    let engine = engine().await;
    let (flow, id) = flow_with("aggregator", json!({"operation": "count"}));
    let msg = FlowMessage::new(id, "trigger", json!({"x": 1}), Uuid::now_v7());
    let outcome = engine
        .execute_with_trigger_and_wait(flow, msg)
        .await
        .unwrap();
    assert!(
        matches!(outcome, ExecutionOutcome::Failed(_)),
        "{outcome:?}"
    );
}

#[tokio::test]
async fn an_empty_array_still_yields_a_batch_and_size_zero_cannot_panic() {
    let node = q8run_core::nodes::batch::BatchNodeFactory
        .create(json!({"size": 3}))
        .await
        .unwrap();
    let msg = FlowMessage::new(Uuid::nil(), "input", json!([]), Uuid::now_v7());
    let out = node.process(msg).await.unwrap();
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].payload["data"], json!([]));
    assert_eq!(out[0].payload["total_items"], 0);

    let node = q8run_core::nodes::batch::BatchNodeFactory
        .create(json!({"size": 0}))
        .await
        .unwrap();
    let msg = FlowMessage::new(Uuid::nil(), "input", json!([1]), Uuid::now_v7());
    assert!(node.process(msg).await.is_err());
}
