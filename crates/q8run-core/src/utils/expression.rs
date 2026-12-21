//! Output mappings of the editor's `...Expression` / `transform` fields.
//!
//! A mapping is a JSON object whose values are small expressions, for example
//! `{"amount": ".amount * 10", "type": ".type"}`. The result is the input with
//! each mapped key set (the editor's test panel does the same).
//!
//! An expression is one of:
//! - `.path.to.field`: the value at that path in the input, typed as it is;
//! - `.a <op> <number>` or `.a <op> .b` with `+ - * /`: a number; a missing or
//!   non-numeric operand makes it null, and so does a division by zero;
//! - anything else: a literal (a number when it reads as one, otherwise the text).

use crate::utils::json_path::json_path_lookup;
use serde_json::{Map, Value};

/// Checks that a mapping is a JSON object (empty text means no mapping).
pub fn validate_mapping(text: &str) -> Result<(), String> {
    parse_mapping(text).map(|_| ())
}

fn parse_mapping(text: &str) -> Result<Option<Map<String, Value>>, String> {
    if text.trim().is_empty() {
        return Ok(None);
    }
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(map)) => Ok(Some(map)),
        Ok(_) => Err("must be a JSON object such as {\"total\": \".price * .qty\"}".into()),
        Err(e) => Err(format!("is not valid JSON: {e}")),
    }
}

/// The input with the mapping applied; the input itself when there is no mapping.
/// A mapping that does not parse is reported (it is also refused at start).
pub fn apply_mapping(input: &Value, text: &str) -> Result<Value, String> {
    let Some(mapping) = parse_mapping(text)? else {
        return Ok(input.clone());
    };
    let mut out = match input {
        Value::Object(map) => map.clone(),
        _ => Map::new(),
    };
    for (key, expression) in &mapping {
        let source = match expression {
            Value::String(s) => s.clone(),
            other => {
                out.insert(key.clone(), other.clone());
                continue;
            }
        };
        out.insert(key.clone(), evaluate(&source, input));
    }
    Ok(Value::Object(out))
}

fn number(value: &Value) -> Option<f64> {
    match value {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

fn json_number(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n)
            .map(Value::Number)
            .unwrap_or(Value::Null)
    }
}

fn operand(text: &str, input: &Value) -> Option<f64> {
    let text = text.trim();
    match text.strip_prefix('.') {
        Some(path) => number(&json_path_lookup(input, path)),
        None => text.parse().ok(),
    }
}

fn evaluate(expression: &str, input: &Value) -> Value {
    let text = expression.trim();
    if !text.starts_with('.') {
        return match text.parse::<f64>() {
            Ok(n) if text.parse::<i64>().is_ok() => json_number(n),
            Ok(n) => serde_json::Number::from_f64(n)
                .map(Value::Number)
                .unwrap_or_else(|| Value::String(text.to_string())),
            Err(_) => Value::String(text.to_string()),
        };
    }
    // `.left <op> right`: the operator is the first of + - * / after the path.
    let path_end = text
        .char_indices()
        .skip(1)
        .find(|(_, c)| !(c.is_alphanumeric() || matches!(c, '_' | '.' | '-' | '[' | ']')))
        .map(|(i, _)| i)
        .unwrap_or(text.len());
    // A '-' inside the path is part of a key only when no space precedes it.
    let (left, rest) = text.split_at(path_end);
    let rest = rest.trim_start();
    let Some(op) = rest
        .chars()
        .next()
        .filter(|c| matches!(c, '+' | '-' | '*' | '/'))
    else {
        return json_path_lookup(input, &left[1..]);
    };
    let (Some(a), Some(b)) = (operand(left, input), operand(&rest[1..], input)) else {
        return Value::Null;
    };
    let result = match op {
        '+' => a + b,
        '-' => a - b,
        '*' => a * b,
        _ if b == 0.0 => return Value::Null,
        _ => a / b,
    };
    json_number(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn map(input: Value, mapping: &str) -> Value {
        apply_mapping(&input, mapping).unwrap()
    }

    #[test]
    fn math_references_and_literals() {
        let input = json!({"amount": 5, "qty": 3, "name": "Ada", "p": {"x": 2}});
        let out = map(
            input,
            r#"{"a": ".amount * 10", "t": ".amount * .qty", "n": ".name", "x": ".p.x + 1",
                "lit": "paid", "num": "7", "div": ".amount / 0", "half": ".amount / 2"}"#,
        );
        assert_eq!(out["a"], 50);
        assert_eq!(out["t"], 15);
        assert_eq!(out["n"], "Ada");
        assert_eq!(out["x"], 3);
        assert_eq!(out["lit"], "paid");
        assert_eq!(out["num"], 7);
        assert_eq!(out["div"], Value::Null);
        assert_eq!(out["half"], 2.5);
        assert_eq!(out["amount"], 5, "unmapped fields are kept");
    }

    #[test]
    fn empty_is_no_mapping_and_bad_json_is_reported() {
        assert_eq!(map(json!({"a": 1}), "  "), json!({"a": 1}));
        assert!(validate_mapping("{not json").is_err());
        assert!(validate_mapping("[1]").is_err());
        assert!(validate_mapping("").is_ok());
    }
}
