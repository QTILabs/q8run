//! Delay node: pauses message for a configured duration.
//!
//! Config: `{ "delayMs": 1500 }`, or the editor's `{ "delay": 1.5, "unit": "s" }`
//! (`unit` is `ms`, `s` or `m`, like the timer node). `delayMs` wins when both
//! are present.

use crate::configure_fields;
use crate::engine::NodeExecutor;
use crate::error::Q8Result;
use crate::message::FlowMessage;
use crate::node_factory;
use tracing::debug;

pub struct DelayNode {
    name: String,
    delay_ms: u64,
}

#[async_trait::async_trait]
impl NodeExecutor for DelayNode {
    async fn process(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        debug!(node = %self.name, delay_ms = self.delay_ms, "Delaying message");
        tokio::time::sleep(std::time::Duration::from_millis(self.delay_ms)).await;

        let out = msg.derive(msg.source_node, "output", msg.payload.clone());
        Ok(vec![out])
    }

    async fn configure(&mut self, config: serde_json::Value) -> Q8Result<()> {
        configure_fields!(config, self,
            "name" => name: str,
            "delayMs" => delay_ms: u64,
        );
        if config.get("delayMs").and_then(|v| v.as_u64()).is_none() {
            if let Some(amount) = config.get("delay").and_then(|v| v.as_f64()) {
                let per_unit = match config.get("unit").and_then(|v| v.as_str()) {
                    Some("s") => 1_000.0,
                    Some("m") => 60_000.0,
                    _ => 1.0,
                };
                // Negative or non-finite amounts clamp to zero; the cast saturates.
                self.delay_ms = (amount.max(0.0) * per_unit).round() as u64;
            }
        }
        Ok(())
    }

    async fn validate(&self) -> Q8Result<()> {
        Ok(())
    }

    fn node_type(&self) -> &str {
        "delay"
    }
}

node_factory!(DelayNodeFactory, DelayNode, "delay", {     name: String::new(),
delay_ms: 1000 });

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    async fn configured(config: serde_json::Value) -> u64 {
        let mut node = DelayNode {
            name: String::new(),
            delay_ms: 1000,
        };
        node.configure(config).await.unwrap();
        node.delay_ms
    }

    #[tokio::test]
    async fn delay_ms_is_read() {
        assert_eq!(configured(json!({ "delayMs": 1500 })).await, 1500);
    }

    #[tokio::test]
    async fn the_editor_keys_delay_and_unit_are_honoured() {
        assert_eq!(
            configured(json!({ "delay": 1500, "unit": "ms" })).await,
            1500
        );
        assert_eq!(configured(json!({ "delay": 2, "unit": "s" })).await, 2000);
        assert_eq!(configured(json!({ "delay": 1.5, "unit": "s" })).await, 1500);
        assert_eq!(
            configured(json!({ "delay": 2, "unit": "m" })).await,
            120_000
        );
        assert_eq!(configured(json!({ "delay": 700 })).await, 700);
    }

    #[tokio::test]
    async fn delay_ms_wins_over_the_editor_keys() {
        assert_eq!(
            configured(json!({ "delayMs": 300, "delay": 9, "unit": "s" })).await,
            300
        );
    }

    #[tokio::test]
    async fn no_delay_keys_keep_the_default_and_negative_clamps_to_zero() {
        assert_eq!(configured(json!({})).await, 1000);
        assert_eq!(configured(json!({ "delay": -5, "unit": "s" })).await, 0);
    }
}
