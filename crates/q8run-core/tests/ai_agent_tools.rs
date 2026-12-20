//! ai-agent with several tool calls in one step, Anthropic tool schemas and
//! tool configuration that cannot be used.

use std::sync::{Arc, Mutex};

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::ai_agent::AiAgentNodeFactory;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

/// Answers every request with `body`; keeps each request's JSON body.
async fn mock(body: Value) -> (u16, Arc<Mutex<Vec<Value>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let (log, body) = (Arc::clone(&log), body.to_string());
            tokio::spawn(async move {
                let mut data = Vec::new();
                let mut buf = [0u8; 4096];
                let (head_end, length) = loop {
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    data.extend_from_slice(&buf[..n]);
                    if let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&data[..at]).to_lowercase();
                        let length = head
                            .lines()
                            .find_map(|l| l.strip_prefix("content-length: "))
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        break (at + 4, length);
                    }
                };
                while data.len() < head_end + length {
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    data.extend_from_slice(&buf[..n]);
                }
                if let Ok(json) = serde_json::from_slice::<Value>(&data[head_end..]) {
                    log.lock().unwrap().push(json);
                }
                let response = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(response.as_bytes()).await;
                let _ = sock.shutdown().await;
            });
        }
    });
    (port, seen)
}

async fn step(config: Value, payload: Value) -> (String, Value) {
    let node = AiAgentNodeFactory.create(config).await.unwrap();
    let msg = FlowMessage::new(Uuid::nil(), "input", payload, Uuid::now_v7());
    let out = node.process(msg).await.unwrap().remove(0);
    (out.source_port, out.payload)
}

fn tools() -> Value {
    json!([{"name": "lookup", "description": "Find a record",
            "parameters": {"type": "object",
                           "properties": {"id": {"type": "string"}},
                           "required": ["id"]}}])
}

#[tokio::test]
async fn anthropic_keeps_required_and_answers_every_parallel_tool_use() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");
    let two_calls = json!({"content": [
        {"type": "tool_use", "id": "tu_1", "name": "lookup", "input": {"id": "1"}},
        {"type": "tool_use", "id": "tu_2", "name": "lookup", "input": {"id": "2"}}
    ]});
    let (port, seen) = mock(two_calls).await;
    let config = json!({"provider": "anthropic", "apiKey": "k", "tools": tools(),
                        "baseUrl": format!("http://127.0.0.1:{port}")});

    let (out_port, call) = step(config.clone(), json!({"text": "find 1 and 2"})).await;
    assert_eq!(out_port, "tool_call", "{call}");
    assert_eq!(call["tool_call_id"], "tu_1");
    assert_eq!(
        call["tool_calls"].as_array().unwrap().len(),
        2,
        "both calls are surfaced: {call}"
    );
    assert_eq!(call["tool_calls"][1]["tool_call_id"], "tu_2");
    let request = seen.lock().unwrap()[0].clone();
    assert_eq!(
        request["tools"][0]["input_schema"]["required"],
        json!(["id"]),
        "{request}"
    );

    // The flow answers the first call only: the other one must still get a
    // result in the same message, or the API refuses the request.
    let (port2, seen2) = mock(json!({"content": [{"type": "text", "text": "done"}]})).await;
    let config = json!({"provider": "anthropic", "apiKey": "k", "tools": tools(),
                        "baseUrl": format!("http://127.0.0.1:{port2}")});
    let (out_port, done) = step(
        config,
        json!({"conversation_history": call["conversation_history"], "iteration": 1,
               "tool_call_id": "tu_1", "tool_result": "record 1"}),
    )
    .await;
    assert_eq!(out_port, "response", "{done}");
    let request = seen2.lock().unwrap()[0].clone();
    let last = request["messages"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()
        .clone();
    let ids: Vec<&str> = last["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["tool_use_id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["tu_1", "tu_2"], "{last}");
}

#[tokio::test]
async fn openai_parallel_calls_are_surfaced_and_all_answered() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");
    let calls = json!({"choices": [{"message": {"role": "assistant", "content": null, "tool_calls": [
        {"id": "c1", "type": "function", "function": {"name": "lookup", "arguments": "{\"id\":\"1\"}"}},
        {"id": "c2", "type": "function", "function": {"name": "lookup", "arguments": "{\"id\":\"2\"}"}}
    ]}}]});
    let (port, _) = mock(calls).await;
    let config = json!({"provider": "openai", "apiKey": "k", "tools": tools(),
                        "baseUrl": format!("http://127.0.0.1:{port}")});
    let (out_port, call) = step(config, json!({"text": "go"})).await;
    assert_eq!(out_port, "tool_call", "{call}");
    assert_eq!(call["tool_calls"].as_array().unwrap().len(), 2);

    // Both results given together.
    let (port2, seen2) =
        mock(json!({"choices": [{"message": {"role": "assistant", "content": "ok"}}]})).await;
    let config = json!({"provider": "openai", "apiKey": "k", "tools": tools(),
                        "baseUrl": format!("http://127.0.0.1:{port2}")});
    let (out_port, _) = step(
        config.clone(),
        json!({"conversation_history": call["conversation_history"], "iteration": 1,
               "tool_results": [{"tool_call_id": "c1", "tool_result": "r1"},
                                {"tool_call_id": "c2", "tool_result": "r2"}]}),
    )
    .await;
    assert_eq!(out_port, "response");
    let request = seen2.lock().unwrap()[0].clone();
    let tool_messages: Vec<&Value> = request["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["role"] == "tool")
        .collect();
    assert_eq!(tool_messages.len(), 2, "{request}");

    // One result only: the other call is answered with a placeholder.
    let (_, _) = step(
        config,
        json!({"conversation_history": call["conversation_history"], "iteration": 1,
               "tool_call_id": "c1", "tool_result": "r1"}),
    )
    .await;
    let request = seen2.lock().unwrap()[1].clone();
    let ids: Vec<&str> = request["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["role"] == "tool")
        .map(|m| m["tool_call_id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["c1", "c2"], "{request}");
}

#[tokio::test]
async fn tools_that_cannot_be_used_are_reported_not_dropped() {
    for (tools, expect) in [
        (json!([{"name": "a"}]), "no description"),
        (json!([{"description": "x"}]), "no name"),
        (json!("[{not json"), "not a JSON array"),
        (
            json!([{"name": "a", "description": "d", "parameters": "nope"}]),
            "parameters",
        ),
    ] {
        let node = AiAgentNodeFactory
            .create(json!({"provider": "ollama", "tools": tools}))
            .await
            .unwrap();
        let error = node.validate().await.unwrap_err().to_string();
        assert!(error.contains(expect), "{tools}: {error}");
    }
    let node = AiAgentNodeFactory
        .create(json!({"provider": "ollama", "tools": [{"name": "a", "description": "d"}]}))
        .await
        .unwrap();
    assert!(node.validate().await.is_ok(), "parameters are optional");
}
