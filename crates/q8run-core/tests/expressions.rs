//! The editor's output expressions are applied by the server.

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::filter::FilterNodeFactory;
use q8run_core::nodes::if_else::IfElseNodeFactory;
use q8run_core::nodes::loop_node::LoopNodeFactory;
use q8run_core::nodes::switch::SwitchNodeFactory;
use serde_json::{json, Value};
use uuid::Uuid;

async fn run(
    factory: &dyn NodeExecutorFactory,
    config: Value,
    payload: Value,
) -> Vec<(String, Value)> {
    let node = factory.create(config).await.unwrap();
    let msg = FlowMessage::new(Uuid::nil(), "input", payload, Uuid::now_v7());
    node.process(msg)
        .await
        .unwrap()
        .into_iter()
        .map(|m| (m.source_port, m.payload))
        .collect()
}

#[tokio::test]
async fn if_else_applies_the_expression_of_the_branch_taken() {
    let config = json!({"field": "amount", "operator": ">", "value": 10,
        "trueExpression": r#"{"amount": ".amount * 10"}"#,
        "falseExpression": r#"{"amount": ".amount * 5"}"#});
    let out = run(&IfElseNodeFactory, config.clone(), json!({"amount": 20})).await;
    assert_eq!(out, [("true".to_string(), json!({"amount": 200}))]);
    let out = run(&IfElseNodeFactory, config, json!({"amount": 2})).await;
    assert_eq!(out, [("false".to_string(), json!({"amount": 10}))]);
}

#[tokio::test]
async fn filter_applies_pass_and_reject_expressions() {
    let config = json!({"property": "age", "condition": "gte", "value": 18,
        "passExpression": r#"{"adult": "yes", "next": ".age + 1"}"#,
        "rejectExpression": r#"{"reason": "too young"}"#});
    let out = run(&FilterNodeFactory, config.clone(), json!({"age": 20})).await;
    assert_eq!(out[0].0, "pass");
    assert_eq!(out[0].1, json!({"age": 20, "adult": "yes", "next": 21}));
    let out = run(&FilterNodeFactory, config, json!({"age": 5})).await;
    assert_eq!(
        out[0],
        (
            "reject".to_string(),
            json!({"age": 5, "reason": "too young"})
        )
    );
}

#[tokio::test]
async fn loop_transforms_each_item() {
    let config = json!({"field": "items",
        "itemExpression": r#"{"total": ".price * .qty"}"#});
    let out = run(
        &LoopNodeFactory,
        config,
        json!({"items": [{"price": 2, "qty": 3}]}),
    )
    .await;
    assert_eq!(out[0].0, "item");
    assert_eq!(out[0].1["item"], json!({"price": 2, "qty": 3, "total": 6}));
}

#[tokio::test]
async fn switch_rule_transform_is_applied() {
    let config = json!({"property": "kind", "rules": [
        {"type": "eq", "value": "a", "port": "out1", "transform": r#"{"tag": "first"}"#}]});
    let out = run(&SwitchNodeFactory, config, json!({"kind": "a"})).await;
    assert_eq!(
        out[0],
        ("out1".to_string(), json!({"kind": "a", "tag": "first"}))
    );
}

#[tokio::test]
async fn a_switch_without_rules_is_refused_at_start() {
    let node = SwitchNodeFactory
        .create(json!({"property": "kind", "cases": [{"value": "a", "port": "out1"}]}))
        .await
        .unwrap();
    let error = node.validate().await.unwrap_err().to_string();
    assert!(error.contains("rules"), "{error}");
}

#[tokio::test]
async fn an_expression_that_is_not_json_is_refused_when_the_flow_starts() {
    let node = FilterNodeFactory
        .create(json!({"property": "a", "passExpression": "{nope"}))
        .await
        .unwrap();
    let error = node.validate().await.unwrap_err().to_string();
    assert!(error.contains("passExpression"), "{error}");
}
