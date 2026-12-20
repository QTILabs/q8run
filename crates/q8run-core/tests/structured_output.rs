//! structured-output checks the reply against the schema, makes one provider
//! call per attempt, and refuses a schema that forces nothing.

use std::sync::{Arc, Mutex};

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::structured_output::StructuredOutputNodeFactory;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

/// OpenAI-style mock: the n-th request gets the n-th reply text (the last one repeats).
async fn mock(replies: Vec<&'static str>) -> (u16, Arc<Mutex<Vec<Value>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let log = Arc::clone(&log);
            let replies = replies.clone();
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
                let index = {
                    let mut log = log.lock().unwrap();
                    log.push(serde_json::from_slice(&data[head_end..]).unwrap_or(Value::Null));
                    log.len() - 1
                };
                let reply = replies[index.min(replies.len() - 1)];
                let body =
                    json!({"choices": [{"message": {"role": "assistant", "content": reply}}]})
                        .to_string();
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

const SCHEMA: &str = r#"{"type":"object","properties":{"name":{"type":"string"},"score":{"type":"number"}},"required":["name"]}"#;

async fn run(port: u16, retries: u32, schema: Value) -> (String, Value) {
    let node = StructuredOutputNodeFactory
        .create(
            json!({"provider": "openai", "apiKey": "k", "schema": schema, "retries": retries,
                       "baseUrl": format!("http://127.0.0.1:{port}")}),
        )
        .await
        .unwrap();
    let msg = FlowMessage::new(
        Uuid::nil(),
        "input",
        json!({"text": "Ada scored 9"}),
        Uuid::now_v7(),
    );
    let out = node.process(msg).await.unwrap().remove(0);
    (out.source_port, out.payload)
}

#[tokio::test]
async fn the_reply_has_to_match_the_schema_and_each_attempt_is_one_call() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");

    // Valid JSON that breaks the schema (no `name`, wrong type): error after retries + 1 calls.
    let (port, seen) = mock(vec![r#"{"score": "nine"}"#]).await;
    let (out_port, out) = run(port, 2, json!(SCHEMA)).await;
    assert_eq!(out_port, "error", "{out}");
    assert!(out["error"].as_str().unwrap().contains("schema"), "{out}");
    assert_eq!(
        seen.lock().unwrap().len(),
        3,
        "retries: 2 means three calls, not five"
    );

    // Wrong first, right second: the retry tells the model what was wrong.
    let (port, seen) = mock(vec![r#"{"score": 9}"#, r#"{"name": "Ada", "score": 9}"#]).await;
    let (out_port, out) = run(port, 2, json!(SCHEMA)).await;
    assert_eq!(out_port, "output", "{out}");
    assert_eq!(out["name"], "Ada");
    let requests = seen.lock().unwrap().clone();
    assert_eq!(requests.len(), 2);
    assert!(requests[1].to_string().contains("Previous attempt failed"));

    // The schema typed in the editor is JSON text: the prompt must carry the
    // schema itself, not an escaped string.
    let system = requests[0]["messages"][0]["content"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        system.contains(r#""type":"object""#) && !system.contains('\\'),
        "escaped schema in the prompt: {system}"
    );
}

#[tokio::test]
async fn a_schema_that_forces_nothing_is_refused() {
    for schema in [
        json!({}),
        json!("{}"),
        json!("not json"),
        json!([1]),
        json!({"type": "nope"}),
    ] {
        let node = StructuredOutputNodeFactory
            .create(json!({"provider": "ollama", "schema": schema}))
            .await
            .unwrap();
        assert!(node.validate().await.is_err(), "{schema} was accepted");
    }
    let node = StructuredOutputNodeFactory
        .create(json!({"provider": "ollama", "schema": SCHEMA}))
        .await
        .unwrap();
    assert!(node.validate().await.is_ok());
}
