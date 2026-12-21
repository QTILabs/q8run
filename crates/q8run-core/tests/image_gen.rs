//! image-gen sends only what the chosen OpenAI model accepts.

use std::sync::{Arc, Mutex};

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::image_gen::ImageGenNodeFactory;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

async fn mock() -> (u16, Arc<Mutex<Vec<Value>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let log = Arc::clone(&log);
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
                        let head = String::from_utf8_lossy(&data[..at]).to_lowercase();
                        let len = head
                            .lines()
                            .find_map(|l| l.strip_prefix("content-length: "))
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        if data.len() >= at + 4 + len {
                            if let Ok(v) = serde_json::from_slice(&data[at + 4..]) {
                                log.lock().unwrap().push(v);
                            }
                            break;
                        }
                    }
                }
                let body = json!({"data": [{"url": "http://img/1.png"}]}).to_string();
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

#[tokio::test]
async fn quality_and_style_go_to_dall_e_3_only() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");
    let (port, seen) = mock().await;
    for model in ["dall-e-3", "dall-e-2"] {
        let node = ImageGenNodeFactory
            .create(json!({"provider": "openai", "apiKey": "k", "model": model,
                           "baseUrl": format!("http://127.0.0.1:{port}"),
                           "quality": "hd", "style": "natural"}))
            .await
            .unwrap();
        let msg = FlowMessage::new(
            Uuid::nil(),
            "input",
            json!({"prompt": "a cat"}),
            Uuid::now_v7(),
        );
        let out = node.process(msg).await.unwrap().remove(0);
        assert_eq!(out.source_port, "image", "{}", out.payload);
    }
    let bodies = seen.lock().unwrap().clone();
    assert_eq!(bodies[0]["quality"], "hd");
    assert_eq!(bodies[0]["style"], "natural");
    assert!(
        bodies[1].get("quality").is_none() && bodies[1].get("style").is_none(),
        "{}",
        bodies[1]
    );
}
