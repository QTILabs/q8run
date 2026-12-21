//! conversation-memory and human-handoff keep their data between runs: every
//! run builds new node instances, which used to start with empty state.

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::conversation_memory::ConversationMemoryNodeFactory;
use q8run_core::nodes::human_handoff::HumanHandoffNodeFactory;
use serde_json::{json, Value};
use uuid::Uuid;

async fn run(factory: &dyn NodeExecutorFactory, config: Value, payload: Value) -> (String, Value) {
    // A new instance per call, as the engine builds one per run.
    let node = factory.create(config).await.unwrap();
    let msg = FlowMessage::new(Uuid::nil(), "input", payload, Uuid::now_v7());
    let out = node.process(msg).await.unwrap().remove(0);
    (out.source_port, out.payload)
}

fn scoped(action: &str, workspace: Uuid, flow: Uuid) -> Value {
    json!({"action": action, "__q8_workspace": workspace.to_string(), "__q8_flow": flow.to_string()})
}

#[tokio::test]
async fn conversation_history_survives_between_runs_and_stays_in_its_flow() {
    let (ws, flow) = (Uuid::now_v7(), Uuid::now_v7());
    let memory = &ConversationMemoryNodeFactory;
    for text in ["hi", "how are you"] {
        let (port, out) = run(
            memory,
            scoped("save", ws, flow),
            json!({"conversationId": "c1", "role": "user", "content": text}),
        )
        .await;
        assert_eq!(port, "saved", "{out}");
    }
    let (port, history) = run(
        memory,
        scoped("load", ws, flow),
        json!({"conversationId": "c1"}),
    )
    .await;
    assert_eq!(port, "history", "{history}");
    assert_eq!(
        history["messages"].as_array().unwrap().len(),
        2,
        "{history}"
    );

    let (_, listed) = run(memory, scoped("list", ws, flow), json!({})).await;
    assert_eq!(listed["total"], 1, "{listed}");

    // Another flow, and another workspace with the same flow id: nothing there.
    for (other_ws, other_flow) in [(ws, Uuid::now_v7()), (Uuid::now_v7(), flow)] {
        let (_, other) = run(
            memory,
            scoped("load", other_ws, other_flow),
            json!({"conversationId": "c1"}),
        )
        .await;
        assert!(
            other["messages"].as_array().is_none_or(|m| m.is_empty()),
            "leaked: {other}"
        );
    }
}

#[tokio::test]
async fn tickets_survive_between_runs_and_a_lost_webhook_is_visible() {
    let (ws, flow) = (Uuid::now_v7(), Uuid::now_v7());
    let handoff = &HumanHandoffNodeFactory;

    // The webhook points at a private address the egress policy refuses.
    let mut config = scoped("escalate", ws, flow);
    config["webhookUrl"] = json!("http://10.255.255.1:9/hook");
    let (port, ticket) = run(
        handoff,
        config,
        json!({"conversationId": "c1", "reason": "angry"}),
    )
    .await;
    assert_eq!(port, "escalated", "{ticket}");
    assert_eq!(ticket["webhook"]["delivered"], false, "{ticket}");
    assert!(ticket["webhook"]["error"].is_string());
    let id = ticket["id"].as_str().unwrap().to_string();

    let (port, status) = run(
        handoff,
        scoped("check_status", ws, flow),
        json!({"ticketId": id}),
    )
    .await;
    assert_eq!(port, "status", "{status}");
    assert_eq!(status["status"], "pending");

    let (port, assigned) = run(
        handoff,
        scoped("assign", ws, flow),
        json!({"ticketId": id, "agentId": "sam"}),
    )
    .await;
    assert_eq!(port, "assigned", "{assigned}");
    let (port, resolved) = run(
        handoff,
        scoped("resolve", ws, flow),
        json!({"ticketId": id}),
    )
    .await;
    assert_eq!(port, "resolved", "{resolved}");

    // Another workspace cannot see the ticket.
    let (port, other) = run(
        handoff,
        scoped("check_status", Uuid::now_v7(), flow),
        json!({"ticketId": id}),
    )
    .await;
    assert_eq!(port, "error", "{other}");
}
