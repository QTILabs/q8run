//! HTTP Out node: terminal node that sends an HTTP response.
//!
//! When used with a webhook, it looks up the oneshot sender by trace_id
//! and sends the response back to the waiting HTTP handler.
//! When no webhook is waiting, it logs the response.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use tokio::sync::{oneshot, RwLock};
use uuid::Uuid;

use crate::configure_fields;
use crate::engine::NodeExecutor;
use crate::error::Q8Result;
use crate::message::FlowMessage;
use crate::node_factory;
use tracing::{info, warn};

/// Webhook response data sent through the oneshot channel.
#[derive(Debug, Clone)]
pub struct WebhookResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: serde_json::Value,
}

/// Thread-safe map of trace_id → oneshot sender.
pub type WebhookResponders = Arc<RwLock<HashMap<Uuid, oneshot::Sender<WebhookResponse>>>>;

/// Global responder map, set once during app initialization.
static WEBHOOK_RESPONDERS: OnceLock<WebhookResponders> = OnceLock::new();

/// Initialize the global webhook responders map.
/// Call this once during server startup.
pub fn init_webhook_responders(responders: WebhookResponders) {
    let _ = WEBHOOK_RESPONDERS.set(responders);
}

/// Get the global webhook responders map.
pub fn get_webhook_responders() -> Option<&'static WebhookResponders> {
    WEBHOOK_RESPONDERS.get()
}

pub struct HttpOutNode {
    name: String,
    status_code: u16,
    /// Why the configured status cannot be used; `validate()` reports it.
    status_error: Option<String>,
}

#[async_trait::async_trait]
impl NodeExecutor for HttpOutNode {
    async fn process(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        info!(
            node = %self.name,
            status = self.status_code,
            trace_id = %msg.trace_id,
            payload_bytes = msg.payload.to_string().len(),
            "HTTP Out response"
        );

        // Try to send response through webhook oneshot channel
        if let Some(responders) = WEBHOOK_RESPONDERS.get() {
            let sender = responders.write().await.remove(&msg.trace_id);
            if let Some(tx) = sender {
                let response = WebhookResponse {
                    status: self.status_code,
                    headers: HashMap::new(),
                    body: msg.payload.clone(),
                };
                if tx.send(response).is_err() {
                    warn!(trace_id = %msg.trace_id, "Webhook receiver already dropped");
                } else {
                    info!(trace_id = %msg.trace_id, "Sent webhook response");
                }
            }
        }

        // Also emit the response as an output message (for logging/chaining)
        let payload = serde_json::json!({
            "res": {
                "status": self.status_code,
                "body": msg.payload,
            }
        });

        let out = msg.derive(msg.source_node, "output", payload);
        Ok(vec![out])
    }

    async fn configure(&mut self, config: serde_json::Value) -> Q8Result<()> {
        configure_fields!(config, self,
            "name" => name: str,
        );
        self.status_error = None;
        if let Some(raw) = config.get("statusCode") {
            // A number, or the digits typed into the editor's text box. An
            // out-of-range value must not wrap around to some other status.
            let code = raw
                .as_u64()
                .or_else(|| raw.as_str().and_then(|s| s.trim().parse().ok()));
            match code {
                Some(c) if (200..=599).contains(&c) => self.status_code = c as u16,
                _ => {
                    self.status_error = Some(format!(
                        "HTTP Response statusCode must be a status from 200 to 599, got {raw}"
                    ))
                }
            }
        }
        Ok(())
    }

    async fn validate(&self) -> Q8Result<()> {
        match &self.status_error {
            Some(error) => Err(crate::error::Q8Error::Internal(error.clone())),
            None => Ok(()),
        }
    }

    fn node_type(&self) -> &str {
        "http-out"
    }
}

node_factory!(HttpOutNodeFactory, HttpOutNode, "http-out", {     name: String::new(),
status_code: 200, status_error: None });

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::NodeExecutorFactory;
    use serde_json::json;

    #[tokio::test]
    async fn only_real_statuses_are_accepted() {
        for bad in [json!(99), json!(600), json!(70000), json!("abc"), json!(-1)] {
            let node = HttpOutNodeFactory
                .create(json!({"statusCode": bad}))
                .await
                .unwrap();
            assert!(node.validate().await.is_err(), "{bad} was accepted");
        }
        for good in [json!(200), json!(204), json!("404"), json!(503)] {
            let node = HttpOutNodeFactory
                .create(json!({"statusCode": good}))
                .await
                .unwrap();
            assert!(node.validate().await.is_ok(), "{good} was refused");
        }
    }
}
