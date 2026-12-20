//! Field paths into arrays (`users.0.pw`) in sanitize and mapper: they used to
//! turn the array into an object, or report a removal that never happened.

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::mapper::MapperNodeFactory;
use q8run_core::nodes::sanitize::SanitizeNodeFactory;
use serde_json::{json, Value};
use uuid::Uuid;

async fn run(factory: &dyn NodeExecutorFactory, config: Value, payload: Value) -> Value {
    let node = factory.create(config).await.unwrap();
    let msg = FlowMessage::new(Uuid::nil(), "input", payload, Uuid::now_v7());
    node.process(msg).await.unwrap().remove(0).payload
}

fn users() -> Value {
    json!({"users": [{"name": "a", "pw": "secret-a"}, {"name": "b", "pw": "secret-b"}]})
}

#[tokio::test]
async fn sanitize_masks_and_removes_inside_arrays() {
    let out = run(
        &SanitizeNodeFactory,
        json!({"fields": ["users.0.pw"], "strategy": "mask"}),
        users(),
    )
    .await;
    assert!(out["users"].is_array(), "{out}");
    assert_ne!(out["users"][0]["pw"], "secret-a", "{out}");
    assert_eq!(
        out["users"][1]["pw"], "secret-b",
        "only the listed element: {out}"
    );

    let out = run(
        &SanitizeNodeFactory,
        json!({"fields": ["users.1.pw"], "strategy": "remove"}),
        users(),
    )
    .await;
    assert!(
        out["users"][1].get("pw").is_none(),
        "the password was left in: {out}"
    );
    assert_eq!(out["users"][0]["pw"], "secret-a");
}

#[tokio::test]
async fn mapper_writes_into_an_existing_array_without_replacing_it() {
    let out = run(
        &MapperNodeFactory,
        json!({"passThrough": true, "mappings": [{"from": "n", "to": "items.1"}]}),
        json!({"n": "new", "items": ["x", "y", "z"]}),
    )
    .await;
    assert_eq!(out["items"], json!(["x", "new", "z"]));
}
