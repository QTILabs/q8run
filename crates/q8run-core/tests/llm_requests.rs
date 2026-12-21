//! What the LLM-backed nodes send and how they read a 200 without text.

use std::sync::{Arc, Mutex};

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::{classifier::ClassifierNodeFactory, llm::LlmNodeFactory};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

/// Answers every request with `body`; keeps each request line and JSON body.
async fn mock(body: Value) -> (u16, Arc<Mutex<Vec<(String, Value)>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    let log = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let (log, body) = (Arc::clone(&log), body.to_string());
            tokio::spawn(async move {
                let mut data = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    data.extend_from_slice(&buf[..n]);
                    if let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&data[..at]).to_string();
                        let len = head
                            .to_lowercase()
                            .lines()
                            .find_map(|l| l.strip_prefix("content-length: ").map(str::to_string))
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        if data.len() >= at + 4 + len {
                            let json =
                                serde_json::from_slice(&data[at + 4..]).unwrap_or(Value::Null);
                            let line = head.lines().next().unwrap_or("").to_string();
                            log.lock().unwrap().push((line, json));
                            break;
                        }
                    }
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

async fn run(factory: &dyn NodeExecutorFactory, config: Value) -> (String, Value) {
    let node = factory.create(config).await.unwrap();
    let msg = FlowMessage::new(
        Uuid::nil(),
        "input",
        json!({"text": "hello"}),
        Uuid::now_v7(),
    );
    let out = node.process(msg).await.unwrap().remove(0);
    (out.source_port, out.payload)
}

#[tokio::test]
async fn anthropic_gets_the_temperature_and_a_trailing_slash_does_not_double() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");
    let (port, seen) = mock(json!({"content": [{"type": "text", "text": "hi"}]})).await;
    let (out_port, out) = run(
        &LlmNodeFactory,
        json!({"provider": "anthropic", "apiKey": "k", "model": "m", "temperature": 0.2,
               "baseUrl": format!("http://127.0.0.1:{port}/v1/")}),
    )
    .await;
    assert_eq!(out_port, "response", "{out}");
    let (line, body) = seen.lock().unwrap()[0].clone();
    assert!(line.starts_with("POST /v1/messages "), "{line}");
    assert_eq!(body["temperature"], 0.2, "{body}");
}

#[tokio::test]
async fn a_200_without_message_text_is_an_error_not_an_empty_answer() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");
    let (port, _) = mock(json!({"id": "x", "choices": []})).await;
    let (out_port, out) = run(
        &LlmNodeFactory,
        json!({"provider": "openai", "apiKey": "k", "model": "m",
               "baseUrl": format!("http://127.0.0.1:{port}/v1")}),
    )
    .await;
    assert_eq!(out_port, "error", "{out}");
    assert!(
        out["error"].as_str().unwrap().contains("no message text"),
        "{out}"
    );
}

#[tokio::test]
async fn classifier_reports_a_reply_without_text() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");
    let (port, _) = mock(json!({"choices": []})).await;
    let (out_port, out) = run(
        &ClassifierNodeFactory,
        json!({"provider": "openai", "apiKey": "k", "model": "m",
               "categories": ["a", "b"],
               "baseUrl": format!("http://127.0.0.1:{port}/v1")}),
    )
    .await;
    assert_eq!(out_port, "error", "{out}");
}
