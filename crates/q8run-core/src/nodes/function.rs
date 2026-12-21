//! Function node: processes messages with configurable transforms.
//!
//! Supports two modes:
//! 1. **Template mode** (`config.template`): A JSON object with `{path.to.field}` placeholders
//!    that get resolved against the input payload using dot-notation.
//! 2. **Static output** (`config.outputValue`): Returns a fixed JSON value.
//! 3. **Pass-through**: If neither is set (or the template is empty), forwards the input payload as-is.
//!
//! A placeholder that is the whole string keeps the value's type (and is null when the
//! field is missing); inside longer text values are written as text and a missing one
//! as nothing.

use crate::engine::NodeExecutor;
use crate::error::Q8Result;
use crate::message::FlowMessage;
use crate::node_factory;
use crate::utils::json_path::json_path_lookup;
use serde_json::Value;
use tracing::{debug, warn};

pub struct FunctionNode {
    name: String,
    /// Template with `{path}` placeholders to resolve against input.
    template: Option<Value>,
    /// Optional static output value (legacy/testing).
    output_value: Option<Value>,
}

/// Resolve `{path.to.field}` placeholders in a JSON template against input data.
fn resolve_template(template: &Value, data: &Value) -> Value {
    match template {
        Value::String(s) => {
            if !s.contains('{') {
                return Value::String(s.clone());
            }

            // Check if the entire string is a single placeholder like "{req.body.name}"
            let trimmed = s.trim();
            if trimmed.starts_with('{')
                && trimmed.ends_with('}')
                && trimmed.matches('{').count() == 1
            {
                let path = &trimmed[1..trimmed.len() - 1];
                // The value itself, typed; a missing field is null, not the text "null".
                return json_path_lookup(data, path);
            }

            // One pass over the template (the shared resolver): a substituted value is
            // never scanned again, so a value that holds `{...}` stays text and cannot
            // loop or pull another field in. Text around placeholders stays text:
            // "{a}{b}" is "12", not 12; a missing field renders as nothing.
            Value::String(crate::utils::node_helpers::resolve_template(s, data))
        }
        Value::Object(map) => {
            let resolved: serde_json::Map<String, Value> = map
                .iter()
                .map(|(k, v)| (k.clone(), resolve_template(v, data)))
                .collect();
            Value::Object(resolved)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(|v| resolve_template(v, data)).collect()),
        // Pass through numbers, bools, null as-is
        other => other.clone(),
    }
}

#[async_trait::async_trait]
impl NodeExecutor for FunctionNode {
    async fn process(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        debug!(node = %self.name, "Processing function node");

        let payload = if let Some(ref tmpl) = self.template {
            // Template mode: resolve placeholders against input
            debug!(template = %tmpl, input = %msg.payload, "Resolving template");
            let resolved = resolve_template(tmpl, &msg.payload);
            debug!(result = %resolved, "Template resolved");
            resolved
        } else if let Some(ref output) = self.output_value {
            output.clone()
        } else {
            // Pass-through
            msg.payload.clone()
        };

        let out = msg.derive(msg.source_node, "output", payload);
        Ok(vec![out])
    }

    async fn configure(&mut self, config: Value) -> Q8Result<()> {
        if let Some(name) = config.get("name").and_then(|v| v.as_str()) {
            self.name = name.to_string();
        }
        if let Some(tmpl) = config
            .get("template")
            .filter(|t| t.as_str().is_none_or(|s| !s.trim().is_empty()))
        {
            // Template can be a JSON object or a JSON string that parses to an object
            if tmpl.is_object() || tmpl.is_array() {
                self.template = Some(tmpl.clone());
            } else if let Some(tmpl_str) = tmpl.as_str() {
                match serde_json::from_str::<Value>(tmpl_str) {
                    Ok(parsed) => self.template = Some(parsed),
                    Err(e) => {
                        warn!(error = %e, "Failed to parse template string as JSON, using as-is");
                        self.template = Some(tmpl.clone());
                    }
                }
            }
        }
        // The editor's older "code" field holding a JSON template is a template too.
        if self.template.is_none() {
            if let Some(Ok(parsed)) = config
                .get("code")
                .and_then(|c| c.as_str())
                .map(serde_json::from_str::<Value>)
            {
                if parsed.is_object() || parsed.is_array() {
                    self.template = Some(parsed);
                }
            }
        }
        if let Some(output) = config.get("outputValue") {
            self.output_value = Some(output.clone());
        }
        Ok(())
    }

    async fn validate(&self) -> Q8Result<()> {
        Ok(())
    }

    fn node_type(&self) -> &str {
        "function"
    }
}

node_factory!(FunctionNodeFactory, FunctionNode, "function", {
        name: String::new(),
template: None,
    output_value: None
});

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_simple_template() {
        let template = serde_json::json!({
            "message": "Hello {req.body.name}",
            "valid": true
        });
        let data = serde_json::json!({
            "req": {"body": {"name": "Pool", "age": 30}}
        });
        let result = resolve_template(&template, &data);
        assert_eq!(result["message"], "Hello Pool");
        assert_eq!(result["valid"], true);
    }

    #[test]
    fn test_direct_value_placeholder() {
        let template = serde_json::json!({
            "age": "{req.body.age}"
        });
        let data = serde_json::json!({
            "req": {"body": {"age": 30}}
        });
        let result = resolve_template(&template, &data);
        assert_eq!(result["age"], 30);
    }

    /// The editor's resolver test runs the same file, so preview and server cannot drift.
    #[test]
    fn template_cases_match_the_fixture() {
        let cases: Vec<Value> =
            serde_json::from_str(include_str!("testdata/function_template_cases.json")).unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let got = resolve_template(&case["template"], &case["input"]);
            assert_eq!(got, case["output"], "{}", case["name"]);
        }
    }

    #[test]
    fn a_value_holding_a_placeholder_is_not_resolved_again() {
        // Used to loop forever: the value of {n} is itself "{n}".
        let out = resolve_template(
            &serde_json::json!("Hi {n}"),
            &serde_json::json!({"n": "{n}"}),
        );
        assert_eq!(out, "Hi {n}");
        let out = resolve_template(
            &serde_json::json!("a {x}"),
            &serde_json::json!({"x": "{secret}", "secret": "S"}),
        );
        assert_eq!(out, "a {secret}");
    }

    #[tokio::test]
    async fn code_holding_a_json_template_is_a_template() {
        let mut node = FunctionNode {
            name: "f".into(),
            template: None,
            output_value: None,
        };
        node.configure(serde_json::json!({"code": "{\"hi\": \"{name}\"}"}))
            .await
            .unwrap();
        assert_eq!(
            resolve_template(
                node.template.as_ref().unwrap(),
                &serde_json::json!({"name": "A"})
            ),
            serde_json::json!({"hi": "A"})
        );
    }

    #[test]
    fn placeholders_keep_types_and_missing_fields_are_not_the_text_null() {
        let data = serde_json::json!({"a": 1, "b": 2});
        let t = |s: &str| resolve_template(&serde_json::json!(s), &data);
        assert_eq!(t("{a}{b}"), "12", "text stays text");
        assert_eq!(t("{a}"), 1, "a lone placeholder keeps the type");
        assert_eq!(t("{missing}"), Value::Null);
        assert_eq!(t("x{missing}y"), "xy");
    }

    #[tokio::test]
    async fn an_empty_template_passes_the_message_through() {
        use crate::engine::NodeExecutorFactory;
        let node = FunctionNodeFactory
            .create(serde_json::json!({"template": ""}))
            .await
            .unwrap();
        let msg = FlowMessage::new(
            uuid::Uuid::nil(),
            "input",
            serde_json::json!({"k": 1}),
            uuid::Uuid::now_v7(),
        );
        let out = node.process(msg).await.unwrap().remove(0);
        assert_eq!(out.payload, serde_json::json!({"k": 1}));
    }

    #[test]
    fn test_nested_lookup() {
        let data = serde_json::json!({"a": {"b": {"c": "deep"}}});
        assert_eq!(
            json_path_lookup(&data, "a.b.c"),
            Value::String("deep".into())
        );
        assert_eq!(json_path_lookup(&data, "a.b.missing"), Value::Null);
    }
}
