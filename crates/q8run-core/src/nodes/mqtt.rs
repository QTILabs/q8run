//! MQTT node: publish and subscribe to MQTT brokers.
//!
//! Supports two modes:
//! - **subscribe**: Connect to broker, subscribe to topic, wait for one message
//! - **publish**: Receive message, publish payload to MQTT topic
//!
//! Outputs:
//!   - "message" port: Received MQTT message (subscribe mode)
//!   - "published" port: Publish confirmation (publish mode)
//!   - "error" port: Connection or operation errors

use crate::configure_fields;
use crate::engine::NodeExecutor;
use crate::error::Q8Result;
use crate::message::FlowMessage;
use crate::node_factory;
use crate::utils::node_helpers::{
    error_output, error_output_with_context, require_non_empty, require_one_of,
};
use rumqttc::{AsyncClient, Event, MqttOptions, Outgoing, Packet, QoS};
use std::time::Duration;
use tracing::{info, warn};

pub struct MqttNode {
    name: String,
    action: String, // "subscribe" or "publish"
    broker: String,
    port: u16,
    topic: String,
    qos: u8,
    client_id: String,
    username: String,
    password: String,
    use_tls: bool,
    keep_alive: u64,
    timeout_ms: u64,
}

#[async_trait::async_trait]
impl NodeExecutor for MqttNode {
    async fn process(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        match self.action.as_str() {
            "publish" => self.handle_publish(msg).await,
            "subscribe" => self.handle_subscribe(msg).await,
            _ => {
                return Ok(error_output(
                    &msg,
                    &format!(
                        "Unknown MQTT action: {}. Expected 'publish' or 'subscribe'",
                        self.action
                    ),
                ));
            }
        }
    }

    async fn configure(&mut self, config: serde_json::Value) -> Q8Result<()> {
        configure_fields!(config, self,
            "name" => name: str,
            "action" => action: str,
            "broker" => broker: str,
            "topic" => topic: str,
            "clientId" => client_id: str,
            "username" => username: str,
            "password" => password: str,
            "useTls" => use_tls: bool,
            "keepAlive" => keep_alive: u64,
            "timeout" => timeout_ms: u64,
        );

        if let Some(v) = config.get("port").and_then(|v| v.as_u64()) {
            self.port = v as u16;
        }
        if let Some(v) = config.get("qos").and_then(|v| v.as_u64()) {
            self.qos = (v as u8).min(2);
        }
        Ok(())
    }

    async fn validate(&self) -> Q8Result<()> {
        require_one_of(
            &self.action,
            &["subscribe", "publish"],
            "Invalid MQTT action",
        )?;
        require_non_empty(&self.broker, "MQTT broker cannot be empty")?;
        require_non_empty(&self.topic, "MQTT topic cannot be empty")?;
        Ok(())
    }

    fn node_type(&self) -> &str {
        "mqtt"
    }
}

impl MqttNode {
    /// Publish mode: extract payload from message and publish to MQTT topic
    async fn handle_publish(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        info!(
            node = %self.name,
            broker = %self.broker,
            topic = %self.topic,
            "MQTT publish request"
        );

        if self.topic.is_empty() {
            return Ok(error_output(&msg, "MQTT topic cannot be empty"));
        }

        // Extract payload as string
        let payload = extract_payload(&msg.payload);

        if payload.is_empty() {
            return Ok(error_output(&msg, "No payload found in message. Expected string payload or 'payload'/'body'/'text' field"));
        }

        // Build MQTT options
        let host = match self.broker_host().await {
            Ok(host) => host,
            Err(e) => return Ok(error_output(&msg, &e.to_string())),
        };
        let mut opts = MqttOptions::new(&self.client_id, host, self.port);
        opts.set_keep_alive(Duration::from_secs(self.keep_alive));

        if !self.username.is_empty() {
            opts.set_credentials(&self.username, &self.password);
        }

        if self.use_tls {
            install_crypto_provider();
            opts.set_transport(rumqttc::Transport::tls_with_default_config());
        }

        // Create async client
        let (client, mut eventloop) = AsyncClient::new(opts, 10);

        let qos = match self.qos {
            0 => QoS::AtMostOnce,
            1 => QoS::AtLeastOnce,
            _ => QoS::ExactlyOnce,
        };

        // `publish` only queues the packet: nothing is sent until the event loop
        // runs, and the node may only report success once the broker has taken it.
        if let Err(e) = client
            .publish(&self.topic, qos, false, payload.as_bytes())
            .await
        {
            warn!(node = %self.name, error = %e, "MQTT publish failed");
            return Ok(error_output_with_context(
                &msg,
                &format!("MQTT publish failed: {}", e),
                serde_json::json!({"topic": self.topic}),
            ));
        }

        let timeout = Duration::from_millis(self.timeout_ms.max(1));
        let delivered = tokio::time::timeout(timeout, async {
            loop {
                match eventloop.poll().await {
                    // QoS 0 has no acknowledgement: the packet is written.
                    Ok(Event::Outgoing(Outgoing::Publish(_))) if self.qos == 0 => return Ok(()),
                    Ok(Event::Incoming(Packet::PubAck(_))) if self.qos == 1 => return Ok(()),
                    Ok(Event::Incoming(Packet::PubComp(_))) if self.qos >= 2 => return Ok(()),
                    Ok(_) => continue,
                    Err(e) => return Err(e.to_string()),
                }
            }
        })
        .await;

        // Say goodbye and let the packet go out before the connection is dropped.
        if delivered.as_ref().is_ok_and(|r| r.is_ok()) && client.disconnect().await.is_ok() {
            let _ = tokio::time::timeout(Duration::from_millis(500), async {
                while let Ok(event) = eventloop.poll().await {
                    if matches!(event, Event::Outgoing(Outgoing::Disconnect)) {
                        break;
                    }
                }
            })
            .await;
        }

        match delivered {
            Ok(Ok(())) => {
                info!(
                    node = %self.name,
                    topic = %self.topic,
                    bytes = payload.len(),
                    "MQTT publish successful"
                );
                let resp_payload = serde_json::json!({
                    "topic": self.topic,
                    "qos": self.qos,
                    "payload_size": payload.len(),
                });
                Ok(vec![msg.derive(msg.source_node, "published", resp_payload)])
            }
            Ok(Err(e)) => {
                warn!(node = %self.name, error = %e, "MQTT publish failed");
                Ok(error_output_with_context(
                    &msg,
                    &format!("MQTT publish failed: {}", e),
                    serde_json::json!({"topic": self.topic}),
                ))
            }
            Err(_) => Ok(error_output_with_context(
                &msg,
                &format!("MQTT publish not acknowledged within {}ms", self.timeout_ms),
                serde_json::json!({"topic": self.topic}),
            )),
        }
    }

    /// Checks the broker against the egress policy and returns the host to
    /// connect to. Without TLS the checked IP is used directly, so a DNS
    /// answer that changes between the check and the connection has no
    /// effect; with TLS the name is kept for certificate verification.
    async fn broker_host(&self) -> Result<String, crate::egress::EgressError> {
        let addrs = crate::egress::client()
            .policy()
            .resolve(&self.broker, self.port)
            .await?;
        Ok(match addrs.first() {
            Some(addr) if !self.use_tls => addr.ip().to_string(),
            _ => self.broker.clone(),
        })
    }

    /// Subscribe mode: connect, subscribe to topic, wait for one message
    async fn handle_subscribe(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        info!(
            node = %self.name,
            broker = %self.broker,
            topic = %self.topic,
            "MQTT subscribe request"
        );

        // Build MQTT options
        let host = match self.broker_host().await {
            Ok(host) => host,
            Err(e) => return Ok(error_output(&msg, &e.to_string())),
        };
        let mut opts = MqttOptions::new(&self.client_id, host, self.port);
        opts.set_keep_alive(Duration::from_secs(self.keep_alive));

        if !self.username.is_empty() {
            opts.set_credentials(&self.username, &self.password);
        }

        if self.use_tls {
            install_crypto_provider();
            opts.set_transport(rumqttc::Transport::tls_with_default_config());
        }

        // Create async client
        let (client, mut eventloop) = AsyncClient::new(opts, 10);

        // Subscribe to topic
        let qos = match self.qos {
            0 => QoS::AtMostOnce,
            1 => QoS::AtLeastOnce,
            _ => QoS::ExactlyOnce,
        };

        match client.subscribe(&self.topic, qos).await {
            Ok(_) => {
                info!(node = %self.name, topic = %self.topic, "MQTT subscribed");
            }
            Err(e) => {
                warn!(node = %self.name, error = %e, "MQTT subscribe failed");
                return Ok(error_output_with_context(
                    &msg,
                    &format!("MQTT subscribe failed: {}", e),
                    serde_json::json!({"topic": self.topic}),
                ));
            }
        }

        // Wait for one message with timeout
        let timeout = Duration::from_millis(self.timeout_ms);
        let wait_result =
            tokio::time::timeout(timeout, self.poll_for_message(&mut eventloop)).await;

        match wait_result {
            Ok(Ok(Some((received_topic, publish_payload, retain)))) => {
                info!(
                    node = %self.name,
                    topic = %self.topic,
                    bytes = publish_payload.len(),
                    "MQTT message received"
                );
                let payload_str = String::from_utf8_lossy(&publish_payload).to_string();
                let resp_payload = serde_json::json!({
                    "topic": received_topic,
                    "subscription": self.topic,
                    "payload": payload_str,
                    "qos": self.qos,
                    "retain": retain,
                });
                Ok(vec![msg.derive(msg.source_node, "message", resp_payload)])
            }
            Ok(Ok(None)) => {
                warn!(node = %self.name, "MQTT poll failed: unexpected None");
                Ok(error_output_with_context(
                    &msg,
                    "MQTT polling ended unexpectedly",
                    serde_json::json!({"topic": self.topic}),
                ))
            }
            Ok(Err(e)) => {
                warn!(node = %self.name, error = %e, "MQTT poll error");
                Ok(error_output_with_context(
                    &msg,
                    &format!("MQTT poll error: {}", e),
                    serde_json::json!({"topic": self.topic}),
                ))
            }
            Err(_) => {
                warn!(
                    node = %self.name,
                    timeout_ms = self.timeout_ms,
                    "MQTT receive timeout"
                );
                Ok(error_output_with_context(
                    &msg,
                    &format!("MQTT receive timeout after {}ms", self.timeout_ms),
                    serde_json::json!({"topic": self.topic}),
                ))
            }
        }
    }

    /// Poll eventloop until a Publish packet is received
    async fn poll_for_message(
        &self,
        eventloop: &mut rumqttc::EventLoop,
    ) -> Result<Option<(String, Vec<u8>, bool)>, String> {
        loop {
            match eventloop.poll().await {
                Ok(Event::Incoming(Packet::Publish(p))) => {
                    return Ok(Some((p.topic.clone(), p.payload.to_vec(), p.retain)));
                }
                Ok(Event::Incoming(_)) => {
                    // Skip other packet types, keep polling
                    continue;
                }
                Ok(Event::Outgoing(_)) => {
                    // Skip outgoing events
                    continue;
                }
                Err(e) => {
                    return Err(format!("EventLoop error: {}", e));
                }
            }
        }
    }
}

/// rustls needs a process-wide crypto provider, and the build links two of them
/// (ring and aws-lc), so it cannot pick one itself and `tls_with_default_config`
/// panics. Install ring once; if something else already did, keep that.
#[allow(deprecated)] // only the missing post-quantum key exchange; fine for a broker connection
fn install_crypto_provider() {
    let _ = rumqttc::tokio_rustls::rustls::crypto::ring::default_provider().install_default();
}

/// Extract payload from message (similar to extract_prompt in LLM node)
fn extract_payload(payload: &serde_json::Value) -> String {
    // If payload is a string directly
    if let Some(s) = payload.as_str() {
        return s.to_string();
    }
    // Try common field names
    for key in &["payload", "text", "body", "message", "content", "input"] {
        if let Some(s) = payload.get(key).and_then(|v| v.as_str()) {
            return s.to_string();
        }
    }
    // Try nested: req.body.payload, req.body.text, etc.
    if let Some(body) = payload.get("req").and_then(|r| r.get("body")) {
        for key in &["payload", "text", "message", "content", "input"] {
            if let Some(s) = body.get(key).and_then(|v| v.as_str()) {
                return s.to_string();
            }
        }
        // If body is a string
        if let Some(s) = body.as_str() {
            return s.to_string();
        }
    }
    String::new()
}

node_factory!(MqttNodeFactory, MqttNode, "mqtt", {
    name: "MQTT".to_string(),
    action: "publish".to_string(),
    broker: "localhost".to_string(),
    port: 1883,
    topic: "q8run/default".to_string(),
    qos: 0,
    client_id: format!("q8run-{}", &uuid::Uuid::new_v4().to_string()[..8]),
    username: String::new(),
    password: String::new(),
    use_tls: false,
    keep_alive: 30,
    timeout_ms: 30000
});
