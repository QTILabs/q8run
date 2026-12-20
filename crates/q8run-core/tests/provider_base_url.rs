//! Twilio and HubSpot reach a configured `baseUrl` through the egress policy.
//! One test: the policy is read from the environment once per process.

use std::sync::{Arc, Mutex};

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::crm::CrmNodeFactory;
use q8run_core::nodes::twilio::TwilioNodeFactory;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

/// Serves one canned JSON response per connection on 127.0.0.1 and keeps the
/// head of every request it received.
async fn mock(status: &str, body: &str) -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let (log, status, body) = (Arc::clone(&seen), status.to_owned(), body.to_owned());
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let (log, status, body) = (Arc::clone(&log), status.clone(), body.clone());
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let n = sock.read(&mut buf).await.unwrap_or(0);
                log.lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&buf[..n]).to_string());
                let response = format!(
                    "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(response.as_bytes()).await;
                let _ = sock.shutdown().await;
            });
        }
    });
    (port, seen)
}

async fn run(
    factory: &dyn NodeExecutorFactory,
    config: Value,
    payload: Value,
) -> Result<(String, Value), String> {
    let node = factory.create(config).await.map_err(|e| e.to_string())?;
    let msg = FlowMessage::new(Uuid::now_v7(), "input", payload, Uuid::now_v7());
    let out = node.process(msg).await.map_err(|e| e.to_string())?;
    let first = out.into_iter().next().expect("one output");
    Ok((first.source_port, first.payload))
}

#[tokio::test]
async fn twilio_and_hubspot_follow_base_url_through_the_egress_policy() {
    // Loopback is allowed for the mocks; every other private address stays blocked.
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");

    // ── Twilio SMS
    let (port, seen) = mock("201 Created", r#"{"sid":"SM1","status":"queued"}"#).await;
    let (sms_port, sms) = run(
        &TwilioNodeFactory,
        json!({"accountSid": "ACtest", "authToken": "tok-secret", "fromNumber": "+15550001",
               "action": "sms", "baseUrl": format!("http://127.0.0.1:{port}")}),
        json!({"to": "+15550002", "body": "hello"}),
    )
    .await
    .unwrap();
    assert_eq!(sms_port, "sent", "{sms}");
    assert_eq!(sms["status"], 201);
    let request = seen.lock().unwrap()[0].clone();
    assert!(
        request.starts_with("POST /2010-04-01/Accounts/ACtest/Messages.json "),
        "{request}"
    );
    assert!(request.to_lowercase().contains("authorization: basic "));
    assert!(!sms.to_string().contains("tok-secret"), "secret in output");

    // ── Twilio lookup (a different host by default, the same baseUrl here)
    let (port, seen) = mock(
        "200 OK",
        r#"{"phone_number":"+15550002","country_code":"US"}"#,
    )
    .await;
    let (lookup_port, lookup) = run(
        &TwilioNodeFactory,
        json!({"accountSid": "ACtest", "authToken": "tok-secret", "action": "lookup",
               "baseUrl": format!("http://127.0.0.1:{port}")}),
        json!({"to": "+15550002"}),
    )
    .await
    .unwrap();
    assert_eq!(lookup_port, "sent", "{lookup}");
    assert_eq!(lookup["data"]["country_code"], "US");
    assert!(seen.lock().unwrap()[0].starts_with("GET /v1/PhoneNumbers/+15550002 "));

    // ── HubSpot
    let (port, seen) = mock(
        "201 Created",
        r#"{"id":"101","properties":{"email":"a@example.com"}}"#,
    )
    .await;
    let (crm_port, contact) = run(
        &CrmNodeFactory,
        json!({"provider": "hubspot", "apiKey": "hub-secret", "action": "create_contact",
               "baseUrl": format!("http://127.0.0.1:{port}")}),
        json!({"email": "a@example.com", "firstName": "Ada"}),
    )
    .await
    .unwrap();
    assert_eq!(crm_port, "result", "{contact}");
    assert_eq!(contact["id"], "101");
    let request = seen.lock().unwrap()[0].clone();
    assert!(
        request.starts_with("POST /crm/v3/objects/contacts "),
        "{request}"
    );
    assert!(request.contains("Bearer hub-secret") || request.contains("bearer hub-secret"));

    // ── A host the policy does not allow is refused, not contacted.
    for (label, outcome) in [
        (
            "twilio",
            run(
                &TwilioNodeFactory,
                json!({"accountSid": "ACtest", "authToken": "t", "fromNumber": "+1",
                       "action": "sms", "timeout": 2000, "baseUrl": "http://10.255.255.1:9"}),
                json!({"to": "+15550002", "body": "hi"}),
            )
            .await,
        ),
        (
            "hubspot",
            run(
                &CrmNodeFactory,
                json!({"provider": "hubspot", "apiKey": "k", "action": "create_contact",
                       "timeoutMs": 2000, "baseUrl": "http://10.255.255.1:9"}),
                json!({"email": "a@example.com"}),
            )
            .await,
        ),
    ] {
        let text = match outcome {
            Ok((port, payload)) => {
                assert_eq!(port, "error", "{label}: {payload}");
                payload.to_string()
            }
            Err(error) => error,
        };
        assert!(
            text.to_lowercase().contains("egress"),
            "{label}: expected the egress policy to refuse, got {text}"
        );
    }
}
