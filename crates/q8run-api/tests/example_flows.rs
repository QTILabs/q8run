//! The shipped example flows must import: they pass `validate_canvas`, including the
//! Resonate callback-origin rule.

use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use serde_json::{json, Value};
use tower::ServiceExt;

use q8run_api::{build_router, state::AppState};
use q8run_storage::credential_vault::SqliteCredentialVault;
use q8run_storage::sqlite::SqliteStorage;

async fn call(app: &axum::Router, req: Request<Body>) -> (StatusCode, Value, Option<String>) {
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let cookie = res
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .and_then(|c| c.split(';').next())
        .and_then(|kv| kv.strip_prefix("q8_session="))
        .map(str::to_owned);
    let bytes = to_bytes(res.into_body(), 1 << 20).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        cookie,
    )
}

#[tokio::test]
async fn example_flows_import_with_the_blueprint_node_chain() {
    for var in [
        "Q8_RATE_LIMIT_API",
        "Q8_RATE_LIMIT_AUTH",
        "Q8_RATE_LIMIT_HOOK",
    ] {
        std::env::set_var(var, "0");
    }
    // The examples leave Duckle/Resonate URLs blank, so the server defaults must exist.
    std::env::set_var("Q8_DUCKLE_URL", "https://duckle.example.com");
    std::env::set_var("Q8_RESONATE_URL", "https://resonate.example.com");
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    let storage = Arc::new(SqliteStorage::from_pool(pool.clone()));
    storage.migrate().await.unwrap();
    let vault = Arc::new(SqliteCredentialVault::new(pool, "test-vault-secret"));
    let state = Arc::new(AppState::new(
        storage.clone(),
        storage.clone(),
        storage.clone(),
        storage,
        vault,
        q8run_api::state::AppStateConfig {
            jwt_secret: "example-flows-test-jwt-secret".into(),
            port: 0,
            cluster: None,
        },
    ));
    q8run_core::nodes::register_builtin_nodes(&state.engine).await;
    state.register_resonate_node().await;
    state.register_flyte2_node().await;
    let app = build_router(state);

    let (status, _, token) = call(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/auth/register")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({"email":"examples@example.com","username":"examples","password":"password123"})
                    .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let token = token.unwrap();

    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../examples/flows");
    let mut imported = 0;
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if !path.to_string_lossy().ends_with(".q8flow.json") {
            continue;
        }
        let content = std::fs::read_to_string(&path).unwrap();
        let (status, body, _) = call(
            &app,
            Request::builder()
                .method("POST")
                .uri("/api/v1/w/u-examples/flows/import")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {token}"))
                .body(Body::from(content))
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{}: {body}", path.display());

        let id = body["id"].as_str().unwrap();
        let (status, flow, _) = call(
            &app,
            Request::builder()
                .uri(format!("/api/v1/w/u-examples/flows/{id}"))
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let types: Vec<&str> = flow["canvas_nodes"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|node| node["data"]["type"].as_str())
            .collect();
        for expected in ["duckle", "zen_decision", "flyte2", "resonate"] {
            assert!(
                types.contains(&expected),
                "{} lacks {expected}",
                path.display()
            );
        }
        imported += 1;
    }
    assert_eq!(imported, 2);
}
