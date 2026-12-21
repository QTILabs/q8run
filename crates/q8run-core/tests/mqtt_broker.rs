//! The MQTT node against a small in-process broker: publish must reach the
//! broker (it used to disconnect before anything was sent) and subscribe
//! reports the topic the message arrived on.

use std::sync::{Arc, Mutex};

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::mqtt::MqttNodeFactory;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use uuid::Uuid;

type Received = Arc<Mutex<Vec<(String, String, u8)>>>;

/// Reads one MQTT packet: (first byte, body).
async fn packet(sock: &mut TcpStream) -> Option<(u8, Vec<u8>)> {
    let first = sock.read_u8().await.ok()?;
    let (mut len, mut shift) = (0usize, 0);
    loop {
        let b = sock.read_u8().await.ok()?;
        len |= ((b & 0x7f) as usize) << shift;
        if b & 0x80 == 0 {
            break;
        }
        shift += 7;
        // MQTT allows four length bytes. A fifth means this is not MQTT at all: the
        // TLS test sends a ClientHello here, whose bytes decode to gigabytes.
        if shift > 21 {
            return None;
        }
    }
    // The test packets are tiny; refuse to allocate for anything else.
    if len > 64 * 1024 {
        return None;
    }
    let mut body = vec![0u8; len];
    sock.read_exact(&mut body).await.ok()?;
    Some((first, body))
}

async fn broker(deliver_on_subscribe: Option<(&'static str, &'static str)>) -> (u16, Received) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let received: Received = Arc::default();
    let log = Arc::clone(&received);
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let log = Arc::clone(&log);
            tokio::spawn(async move {
                while let Some((first, body)) = packet(&mut sock).await {
                    match first >> 4 {
                        1 => sock.write_all(&[0x20, 2, 0, 0]).await.unwrap(), // CONNACK
                        3 => {
                            let qos = (first >> 1) & 3;
                            let tlen = u16::from_be_bytes([body[0], body[1]]) as usize;
                            let topic = String::from_utf8_lossy(&body[2..2 + tlen]).to_string();
                            let mut at = 2 + tlen;
                            let id = if qos > 0 {
                                at += 2;
                                Some([body[2 + tlen], body[3 + tlen]])
                            } else {
                                None
                            };
                            let text = String::from_utf8_lossy(&body[at..]).to_string();
                            log.lock().unwrap().push((topic, text, qos));
                            match (qos, id) {
                                (1, Some(id)) => {
                                    sock.write_all(&[0x40, 2, id[0], id[1]]).await.unwrap()
                                }
                                (2, Some(id)) => {
                                    sock.write_all(&[0x50, 2, id[0], id[1]]).await.unwrap()
                                }
                                _ => {}
                            }
                        }
                        6 => sock.write_all(&[0x70, 2, body[0], body[1]]).await.unwrap(), // PUBREL -> PUBCOMP
                        8 => {
                            sock.write_all(&[0x90, 3, body[0], body[1], 0])
                                .await
                                .unwrap(); // SUBACK
                            if let Some((topic, text)) = deliver_on_subscribe {
                                let mut out = vec![0x30];
                                let rest = 2 + topic.len() + text.len();
                                out.push(rest as u8);
                                out.extend((topic.len() as u16).to_be_bytes());
                                out.extend(topic.as_bytes());
                                out.extend(text.as_bytes());
                                sock.write_all(&out).await.unwrap();
                            }
                        }
                        12 => sock.write_all(&[0xd0, 0]).await.unwrap(), // PINGRESP
                        14 => break,
                        _ => {}
                    }
                }
            });
        }
    });
    (port, received)
}

async fn run(config: Value, payload: Value) -> (String, Value) {
    let node = MqttNodeFactory.create(config).await.unwrap();
    let msg = FlowMessage::new(Uuid::nil(), "input", payload, Uuid::now_v7());
    let out = node.process(msg).await.unwrap().remove(0);
    (out.source_port, out.payload)
}

#[tokio::test]
async fn publish_reaches_the_broker_and_subscribe_reports_the_received_topic() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");

    for qos in [0, 1, 2] {
        let (port, received) = broker(None).await;
        let (out_port, out) = run(
            json!({"action": "publish", "broker": "127.0.0.1", "port": port, "topic": "t/qos",
                   "qos": qos, "clientId": format!("pub{qos}"), "timeout": 3000}),
            json!({"payload": format!("hello {qos}")}),
        )
        .await;
        assert_eq!(out_port, "published", "qos {qos}: {out}");
        // The broker task reads asynchronously; give it a moment.
        for _ in 0..40 {
            if !received.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        let got = received.lock().unwrap().clone();
        assert_eq!(
            got,
            vec![("t/qos".to_string(), format!("hello {qos}"), qos as u8)],
            "qos {qos}: the broker did not receive the message"
        );
    }

    // Nothing listens: the node must not claim it published.
    let closed = {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let (out_port, out) = run(
        json!({"action": "publish", "broker": "127.0.0.1", "port": closed, "topic": "t",
               "clientId": "closed", "timeout": 2000}),
        json!({"payload": "x"}),
    )
    .await;
    assert_eq!(out_port, "error", "{out}");

    // Empty topic is an error, not a publish.
    let (out_port, _) = run(
        json!({"action": "publish", "broker": "127.0.0.1", "port": closed, "topic": "",
               "clientId": "empty"}),
        json!({"payload": "x"}),
    )
    .await;
    assert_eq!(out_port, "error");

    // Subscribe with a wildcard filter: the topic is the one the message came on.
    let (port, _) = broker(Some(("sensors/temp/room1", "21.5"))).await;
    let (out_port, out) = run(
        json!({"action": "subscribe", "broker": "127.0.0.1", "port": port,
               "topic": "sensors/#", "clientId": "sub", "timeout": 3000}),
        json!({}),
    )
    .await;
    assert_eq!(out_port, "message", "{out}");
    assert_eq!(out["topic"], "sensors/temp/room1");
    assert_eq!(out["subscription"], "sensors/#");
    assert_eq!(out["payload"], "21.5");
}

#[tokio::test]
async fn tls_publish_does_not_panic_without_a_crypto_provider() {
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");
    // A plain-TCP broker cannot complete a TLS handshake; the point is that
    // building the TLS transport used to panic the whole process.
    let (port, _) = broker(None).await;
    let (out_port, _) = run(
        json!({"action": "publish", "broker": "127.0.0.1", "port": port, "topic": "t",
               "useTls": true, "clientId": "tls", "timeout": 1500}),
        json!({"payload": "x"}),
    )
    .await;
    assert_eq!(out_port, "error");
}
