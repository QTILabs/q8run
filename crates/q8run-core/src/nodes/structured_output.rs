//! Structured Output node: forces LLM response into a JSON schema.
//!
//! Sends text to an LLM with instructions to respond only in the given JSON schema format.
//! Retries up to the configured limit if JSON parsing fails.
//!
//! Outputs:
//!   - "output" port: parsed JSON object matching the schema
//!   - "error" port: if all retries fail

use crate::configure_fields;
use crate::engine::NodeExecutor;
use crate::error::Q8Result;
use crate::message::FlowMessage;
use crate::node_factory;
use crate::utils::extract::TEXT_FIELDS;
use crate::utils::llm_client::{call_llm, LlmCallParams};
use crate::utils::node_helpers::error_output;
use tracing::{info, warn};

pub struct StructuredOutputNode {
    name: String,
    provider: String,
    model: String,
    api_key: String,
    base_url: String,
    schema: serde_json::Value,
    retries: u32,
    timeout_ms: u64,
}

#[async_trait::async_trait]
impl NodeExecutor for StructuredOutputNode {
    async fn process(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        let text = crate::utils::extract::extract_text(&msg.payload, TEXT_FIELDS);
        if text.is_empty() {
            let err_payload = serde_json::json!({
                "error": "No text found in message",
            });
            return Ok(vec![msg.derive(msg.source_node, "error", err_payload)]);
        }

        info!(node = %self.name, provider = %self.provider, model = %self.model, "Structured output request");

        let client = crate::egress::client();
        let timeout = std::time::Duration::from_millis(self.timeout_ms);

        // Build system prompt with schema
        let schema_str = self.schema.to_string();
        let system_prompt = format!(
            "You are a JSON extraction assistant. You MUST respond ONLY with a valid JSON object that matches this schema:\n\n{}\n\nRespond with ONLY the JSON object, nothing else.",
            schema_str
        );

        let validator = match schema_validator(&self.schema) {
            Ok(v) => v,
            Err(e) => return Ok(error_output(&msg, &e)),
        };

        // One provider call per attempt: the first with the text alone, a retry
        // with what was wrong with the previous reply.
        let mut last_error = String::new();
        for attempt in 0..=self.retries {
            let user_prompt = if attempt == 0 {
                text.clone()
            } else {
                format!(
                    "Previous attempt failed: {}. Please try again and respond with ONLY valid JSON that matches the schema.\n\nOriginal text: {}",
                    last_error, text
                )
            };
            let result = call_llm(
                client,
                &LlmCallParams {
                    provider: &self.provider,
                    model: &self.model,
                    api_key: &self.api_key,
                    base_url: &self.base_url,
                    system_prompt: &system_prompt,
                    user_prompt: &user_prompt,
                    max_tokens: 4096,
                    temperature: 0.0,
                    timeout,
                },
            )
            .await;

            match result {
                Ok(response_text) => match parse_json_from_response(&response_text) {
                    Ok(json) => {
                        let problems: Vec<String> = validator
                            .iter_errors(&json)
                            .take(5)
                            .map(|e| format!("{} (at {})", e, e.instance_path()))
                            .collect();
                        if problems.is_empty() {
                            info!(node = %self.name, attempt = attempt, "Structured output matches the schema");
                            return Ok(vec![msg.derive(msg.source_node, "output", json)]);
                        }
                        last_error = format!("Does not match the schema: {}", problems.join("; "));
                        warn!(node = %self.name, attempt = attempt, error = %last_error, "Reply does not match the schema");
                    }
                    Err(parse_err) => {
                        last_error = format!("JSON parse error: {}", parse_err);
                        warn!(node = %self.name, attempt = attempt, error = %last_error, "Reply is not JSON");
                    }
                },
                Err(e) => {
                    last_error = e;
                    warn!(node = %self.name, attempt = attempt, error = %last_error, "LLM request failed");
                }
            }
        }

        warn!(node = %self.name, retries = self.retries, error = %last_error, "All retries exhausted");
        let err_payload = serde_json::json!({
            "error": last_error,
            "retries": self.retries,
        });
        Ok(vec![msg.derive(msg.source_node, "error", err_payload)])
    }

    async fn configure(&mut self, config: serde_json::Value) -> Q8Result<()> {
        configure_fields!(config, self,
            "name" => name: str,
            "provider" => provider: str_lower,
            "model" => model: str,
            "apiKey" => api_key: str,
            "baseUrl" => base_url: str,
            "schema" => schema: value,
            "timeout" => timeout_ms: u64,
        );

        if let Some(v) = config.get("retries").and_then(|v| v.as_u64()) {
            self.retries = v as u32;
        }
        // The editor stores the schema as JSON text; keep the parsed value so the
        // prompt carries a schema, not an escaped string.
        if let Some(text) = self.schema.as_str() {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(text) {
                self.schema = parsed;
            }
        }
        Ok(())
    }

    async fn validate(&self) -> Q8Result<()> {
        if self.provider != "ollama" && self.api_key.is_empty() {
            return Err(crate::error::Q8Error::Internal(
                "Structured output node requires an API key (except for Ollama)".to_string(),
            ));
        }
        schema_validator(&self.schema)
            .map_err(|e| crate::error::Q8Error::Internal(format!("Structured output node: {e}")))?;
        Ok(())
    }

    fn node_type(&self) -> &str {
        "structured-output"
    }
}

/// Parse JSON from response, handling markdown code blocks.
/// Compiles the node's schema. An empty schema (`{}`) accepts anything and so
/// forces nothing: it is refused like a missing or invalid one.
fn schema_validator(schema: &serde_json::Value) -> Result<jsonschema::Validator, String> {
    let Some(object) = schema.as_object() else {
        return Err("the schema must be a JSON object (a JSON Schema)".to_string());
    };
    if object.is_empty() {
        return Err("the schema is empty".to_string());
    }
    jsonschema::validator_for(schema)
        .map_err(|e| format!("the schema is not a valid JSON Schema: {e}"))
}

fn parse_json_from_response(response: &str) -> Result<serde_json::Value, String> {
    let trimmed = response.trim();

    // Try direct JSON parsing
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(trimmed) {
        return Ok(json);
    }

    // Try extracting from markdown code blocks
    let json_str = if trimmed.contains("```json") {
        trimmed
            .split("```json")
            .nth(1)
            .and_then(|s| s.split("```").next())
            .unwrap_or(trimmed)
    } else if trimmed.contains("```") {
        trimmed
            .split("```")
            .nth(1)
            .and_then(|s| s.split("```").next())
            .unwrap_or(trimmed)
    } else {
        trimmed
    };

    serde_json::from_str::<serde_json::Value>(json_str.trim())
        .map_err(|e| format!("Failed to parse JSON: {}", e))
}

node_factory!(StructuredOutputNodeFactory, StructuredOutputNode, "structured-output", {
    name: "StructuredOutput".to_string(),
    provider: "openai".to_string(),
    model: "gpt-4o-mini".to_string(),
    api_key: String::new(),
    base_url: String::new(),
    schema: serde_json::json!({}),
    retries: 2,
    timeout_ms: 30000
});
