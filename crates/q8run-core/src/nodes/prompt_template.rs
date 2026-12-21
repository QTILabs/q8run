//! Prompt Template node: renders templates with variable injection.
//!
//! Supports Mustache-like {{variable}} syntax with dot notation for nested access.
//! Variables are extracted from the incoming message payload.
//!
//! Outputs:
//!   - "output" port: rendered template with metadata
//!   - "error" port: if template has unresolved variables in strict mode

use crate::configure_fields;
use crate::engine::NodeExecutor;
use crate::error::Q8Result;
use crate::message::FlowMessage;
use crate::node_factory;
use crate::utils::node_helpers::require_non_empty;
use std::collections::HashMap;
use tracing::{info, warn};

pub struct PromptTemplateNode {
    name: String,
    template: String,
    strict_mode: bool,
}

#[async_trait::async_trait]
impl NodeExecutor for PromptTemplateNode {
    async fn process(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        info!(node = %self.name, template_len = self.template.len(), "Rendering template");

        // Extract variables from payload
        let variables = extract_variables(&msg.payload);

        // Render the template
        let (rendered, unresolved) = render_template(&self.template, &variables);

        // Check for unresolved variables if in strict mode
        let has_unresolved = !unresolved.is_empty();
        if has_unresolved && self.strict_mode {
            warn!(node = %self.name, "Template has unresolved variables in strict mode");
            let err_payload = serde_json::json!({
                "error": "Template has unresolved variables",
                "template": self.template,
                "resolved": rendered,
                "unresolved": unresolved,
            });
            return Ok(vec![msg.derive(msg.source_node, "error", err_payload)]);
        }

        if has_unresolved && !self.strict_mode {
            info!(node = %self.name, "Template has unresolved variables but continuing in non-strict mode");
        }

        let output_payload = serde_json::json!({
            "text": rendered,
            "template": self.template,
            "variables": serde_json::Value::Object(
                variables.into_iter()
                    .map(|(k, v)| (k, serde_json::Value::String(v)))
                    .collect()
            ),
        });

        Ok(vec![msg.derive(msg.source_node, "output", output_payload)])
    }

    async fn configure(&mut self, config: serde_json::Value) -> Q8Result<()> {
        configure_fields!(config, self,
            "name" => name: str,
            "template" => template: str,
            "strictMode" => strict_mode: bool,
        );
        Ok(())
    }

    async fn validate(&self) -> Q8Result<()> {
        require_non_empty(&self.template, "Prompt template node requires a template")?;
        Ok(())
    }

    fn node_type(&self) -> &str {
        "prompt-template"
    }
}

/// Extracts all variables from a JSON value using dot notation for nested access.
fn extract_variables(value: &serde_json::Value) -> HashMap<String, String> {
    let mut vars = HashMap::new();
    extract_variables_recursive(value, "", &mut vars);
    vars
}

/// Recursively extract variables with dot-notation keys.
fn extract_variables_recursive(
    value: &serde_json::Value,
    prefix: &str,
    vars: &mut HashMap<String, String>,
) {
    match value {
        serde_json::Value::String(s) => {
            vars.insert(prefix.to_string(), s.clone());
        }
        serde_json::Value::Number(n) => {
            vars.insert(prefix.to_string(), n.to_string());
        }
        serde_json::Value::Bool(b) => {
            vars.insert(prefix.to_string(), b.to_string());
        }
        serde_json::Value::Null => {
            vars.insert(prefix.to_string(), "null".to_string());
        }
        serde_json::Value::Object(obj) => {
            // `{{user}}` for a whole object is its JSON text.
            if !prefix.is_empty() {
                vars.insert(prefix.to_string(), value.to_string());
            }
            for (key, val) in obj {
                let new_prefix = if prefix.is_empty() {
                    key.clone()
                } else {
                    format!("{}.{}", prefix, key)
                };
                extract_variables_recursive(val, &new_prefix, vars);
            }
        }
        serde_json::Value::Array(arr) => {
            if !prefix.is_empty() {
                vars.insert(prefix.to_string(), value.to_string());
            }
            // Both `{{items[0]}}` and `{{items.0}}` (the path style the other
            // nodes use) name an element.
            for (idx, val) in arr.iter().enumerate() {
                extract_variables_recursive(val, &format!("{}[{}]", prefix, idx), vars);
                if !prefix.is_empty() {
                    extract_variables_recursive(val, &format!("{}.{}", prefix, idx), vars);
                }
            }
        }
    }
}

/// Renders a template by replacing {{variable}} placeholders with values in a
/// single pass over the template. What a value contains is never looked at
/// again, so a payload string such as `{{headers.authorization}}` stays text
/// instead of pulling another field into the prompt. Returns the text and the
/// placeholders the template has that no variable answers (left in place).
fn render_template(template: &str, variables: &HashMap<String, String>) -> (String, Vec<String>) {
    let mut out = String::with_capacity(template.len());
    let mut unresolved = Vec::new();
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else { break };
        // `{{ name }}` is `{{name}}`.
        let key = after[..end].trim();
        out.push_str(&rest[..start]);
        match variables.get(key) {
            Some(value) => out.push_str(value),
            None => {
                unresolved.push(key.to_string());
                out.push_str(&rest[start..start + 2 + end + 2]);
            }
        }
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    (out, unresolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::NodeExecutorFactory;
    use serde_json::json;
    use uuid::Uuid;

    async fn render(
        template: &str,
        payload: serde_json::Value,
        strict: bool,
    ) -> (String, serde_json::Value) {
        let node = PromptTemplateNodeFactory
            .create(json!({"template": template, "strictMode": strict}))
            .await
            .unwrap();
        let msg = FlowMessage::new(Uuid::nil(), "input", payload, Uuid::now_v7());
        let out = node.process(msg).await.unwrap().remove(0);
        (out.source_port, out.payload)
    }

    #[tokio::test]
    async fn arrays_objects_and_spaced_placeholders_render() {
        let payload = json!({"items": ["a", "b"], "user": {"name": "Ada"}, "who": "Bob"});
        let (port, out) = render(
            "{{items.0}} {{items[1]}} {{ who }} {{user}} {{user.name}}",
            payload,
            true,
        )
        .await;
        assert_eq!(port, "output", "{out}");
        assert_eq!(out["text"], r#"a b Bob {"name":"Ada"} Ada"#, "{out}");
    }

    #[tokio::test]
    async fn a_value_is_never_rendered_as_a_template_itself() {
        let payload = json!({
            "a": "see {{b}} and {{headers.authorization}}",
            "b": "BBB",
            "headers": {"authorization": "Bearer secret"},
        });
        // Whatever order the variables are visited in, the result is the same.
        for _ in 0..20 {
            let (port, out) = render("Q: {{a}}", payload.clone(), false).await;
            assert_eq!(port, "output");
            assert_eq!(out["text"], "Q: see {{b}} and {{headers.authorization}}");
        }
    }

    #[tokio::test]
    async fn strict_mode_looks_at_the_template_not_at_the_values() {
        // A value with braces is not an unresolved variable...
        let (port, out) = render("{{a}}", json!({"a": "{{literal}}"}), true).await;
        assert_eq!(port, "output");
        assert_eq!(out["text"], "{{literal}}");
        // ...a template variable nobody answers is.
        let (port, out) = render("{{a}} {{missing}}", json!({"a": "x"}), true).await;
        assert_eq!(port, "error");
        assert_eq!(out["unresolved"], json!(["missing"]));
    }
}

node_factory!(PromptTemplateNodeFactory, PromptTemplateNode, "prompt-template", {     name: String::new(),
template: String::new(), strict_mode: false });
