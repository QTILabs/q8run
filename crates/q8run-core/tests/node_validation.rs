//! A node's `validate()` is applied when a flow is checked and when it runs:
//! with `node_factory!` nodes it used to be dead code.

use q8run_core::engine::{ExecutionOutcome, FlowEngine};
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
