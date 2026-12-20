//! Shared JSON path utilities for dot-notation field access.
//!
//! Replaces duplicated `json_path_lookup` and `json_path_set` across
//! switch, filter, function, mapper, sanitize, and other nodes.

use serde_json::Value;

/// Look up a value in a JSON structure using dot-notation path.
///
/// Returns `Value::Null` if any segment is missing.
///
/// # Examples
/// ```ignore
/// let data = json!({"req": {"body": {"name": "Pool"}}});
/// assert_eq!(json_path_lookup(&data, "req.body.name"), json!("Pool"));
/// assert_eq!(json_path_lookup(&data, "req.body.missing"), Value::Null);
/// ```
pub fn json_path_lookup(data: &Value, path: &str) -> Value {
    let mut current = data;
    for segment in path.split('.') {
        match current {
            Value::Object(map) => {
                current = match map.get(segment) {
                    Some(v) => v,
                    None => return Value::Null,
                };
            }
            Value::Array(arr) => {
                if let Ok(idx) = segment.parse::<usize>() {
                    current = match arr.get(idx) {
                        Some(v) => v,
                        None => return Value::Null,
                    };
                } else {
                    return Value::Null;
                }
            }
            _ => return Value::Null,
        }
    }
    current.clone()
}

/// Like `json_path_lookup`, but returns `None` instead of `Value::Null`
/// when a path segment is missing.
pub fn json_path_get(data: &Value, path: &str) -> Option<Value> {
    let mut current = data;
    for segment in path.split('.') {
        match current {
            Value::Object(map) => {
                current = map.get(segment)?;
            }
            Value::Array(arr) => {
                if let Ok(idx) = segment.parse::<usize>() {
                    current = arr.get(idx)?;
                } else {
                    return None;
                }
            }
            _ => return None,
        }
    }
    Some(current.clone())
}

/// Set a value using dot-notation path.
///
/// Creates missing intermediate objects. A numeric segment indexes into an
/// existing array (an index equal to its length appends); arrays on the path
/// are never replaced by objects. A path that cannot be followed (an index out
/// of range, a segment below a scalar) leaves `data` unchanged. If `value` is
/// `Value::Null`, the key is set to null (not removed).
///
/// # Examples
/// ```ignore
/// let mut data = json!({});
/// json_path_set(&mut data, "user.name", json!("Pool"));
/// assert_eq!(data, json!({"user": {"name": "Pool"}}));
/// ```
pub fn json_path_set(data: &mut Value, path: &str, value: Value) {
    let parts: Vec<&str> = path.split('.').collect();
    let Some((last, parents)) = parts.split_last() else {
        return;
    };

    let mut current = data;
    for part in parents {
        current = match current {
            Value::Object(map) => {
                let entry = map
                    .entry(part.to_string())
                    .or_insert_with(|| Value::Object(serde_json::Map::new()));
                if !entry.is_object() && !entry.is_array() {
                    *entry = Value::Object(serde_json::Map::new());
                }
                entry
            }
            Value::Array(items) => {
                match part.parse::<usize>().ok().and_then(|i| items.get_mut(i)) {
                    Some(item) => item,
                    None => return,
                }
            }
            _ => return,
        };
    }

    match current {
        Value::Object(map) => {
            map.insert(last.to_string(), value);
        }
        Value::Array(items) => match last.parse::<usize>() {
            Ok(i) if i < items.len() => items[i] = value,
            Ok(i) if i == items.len() => items.push(value),
            _ => {}
        },
        _ => {}
    }
}

/// Remove the key (or array element) at the given dot-notation path. A numeric
/// segment indexes into arrays; removing an element shifts the ones after it.
pub fn json_path_remove(data: &mut Value, path: &str) {
    let parts: Vec<&str> = path.split('.').collect();
    let Some((last, parents)) = parts.split_last() else {
        return;
    };

    let mut current = data;
    for part in parents {
        let next = match current {
            Value::Object(map) => map.get_mut(*part),
            Value::Array(items) => part.parse::<usize>().ok().and_then(|i| items.get_mut(i)),
            _ => None,
        };
        match next {
            Some(v) => current = v,
            None => return,
        }
    }

    match current {
        Value::Object(map) => {
            map.remove(*last);
        }
        Value::Array(items) => {
            if let Ok(i) = last.parse::<usize>() {
                if i < items.len() {
                    items.remove(i);
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn set_and_remove_follow_array_indexes_without_destroying_arrays() {
        let mut data = json!({"users": [{"name": "a", "pw": "x"}, {"name": "b", "pw": "y"}]});
        json_path_set(&mut data, "users.0.pw", json!("***"));
        assert_eq!(data["users"][0]["pw"], "***");
        assert!(data["users"].is_array(), "{data}");
        assert_eq!(data["users"][1]["pw"], "y");

        json_path_remove(&mut data, "users.1.pw");
        assert_eq!(data["users"][1], json!({"name": "b"}));
        json_path_remove(&mut data, "users.0");
        assert_eq!(data, json!({"users": [{"name": "b"}]}));

        // Appending, and paths that cannot be followed.
        json_path_set(&mut data, "users.1", json!({"name": "c"}));
        assert_eq!(data["users"].as_array().unwrap().len(), 2);
        let before = data.clone();
        json_path_set(&mut data, "users.9.name", json!("far"));
        json_path_set(&mut data, "users.x", json!(1));
        assert_eq!(data, before);

        // Missing parents are still created as objects; a scalar is replaced.
        let mut fresh = json!({"a": 1});
        json_path_set(&mut fresh, "a.b", json!(2));
        json_path_set(&mut fresh, "c.d.e", json!(3));
        assert_eq!(fresh, json!({"a": {"b": 2}, "c": {"d": {"e": 3}}}));
    }

    #[test]
    fn test_lookup_nested() {
        let data = json!({"req": {"body": {"name": "Pool"}}});
        assert_eq!(json_path_lookup(&data, "req.body.name"), json!("Pool"));
    }

    #[test]
    fn test_lookup_missing() {
        let data = json!({"req": {}});
        assert_eq!(json_path_lookup(&data, "req.body.name"), Value::Null);
    }

    #[test]
    fn test_lookup_array() {
        let data = json!({"items": [10, 20, 30]});
        assert_eq!(json_path_lookup(&data, "items.1"), json!(20));
    }

    #[test]
    fn test_get_returns_option() {
        let data = json!({"a": 1});
        assert_eq!(json_path_get(&data, "a"), Some(json!(1)));
        assert_eq!(json_path_get(&data, "b"), None);
    }

    #[test]
    fn test_set_creates_nested() {
        let mut data = json!({});
        json_path_set(&mut data, "user.name", json!("Pool"));
        assert_eq!(data, json!({"user": {"name": "Pool"}}));
    }

    #[test]
    fn test_remove() {
        let mut data = json!({"a": {"b": 1, "c": 2}});
        json_path_remove(&mut data, "a.b");
        assert_eq!(data, json!({"a": {"c": 2}}));
    }
}
