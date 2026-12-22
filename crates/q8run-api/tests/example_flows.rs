//! The shipped example flows must import: they pass `validate_canvas`, including the
//! Resonate callback-origin rule.

use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use q8run_core::flow::Flow;
use q8run_storage::repository::{personal_workspace_id, FlowRepository};
use serde_json::{json, Value};
use tower::ServiceExt;
use uuid::Uuid;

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
        storage.clone(),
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

    let (status, user, token) = call(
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
    let user_id = Uuid::parse_str(user["user"]["id"].as_str().unwrap()).unwrap();
    let workspace_id = personal_workspace_id(user_id);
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

    let legacy_nodes = json!([
        {
            "id": "webhook",
            "type": "z8node",
            "position": {"x": 80, "y": 120},
            "data": {
                "type": "webhook",
                "label": "Webhook",
                "config": {"path": "/legacy", "method": "POST"}
            }
        },
        {
            "id": "database",
            "type": "z8node",
            "position": {"x": 360, "y": 120},
            "data": {
                "type": "database",
                "label": "Database",
                "config": {"dbType": "postgres", "query": "SELECT 1"}
            }
        },
        {
            "id": "http-out",
            "type": "z8node",
            "position": {"x": 640, "y": 120},
            "data": {
                "type": "http-out",
                "label": "HTTP Response",
                "config": {"statusCode": 200}
            }
        }
    ]);
    let legacy_edges = json!([
        {
            "id": "edge-1",
            "source": "webhook",
            "sourceHandle": "payload",
            "target": "database",
            "targetHandle": "query"
        },
        {
            "id": "edge-2",
            "source": "database",
            "sourceHandle": "results",
            "target": "http-out",
            "targetHandle": "input"
        }
    ]);
    let viewport = json!({"x": 24, "y": 48, "zoom": 0.8});
    let (status, imported, _) = call(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/w/u-examples/flows/import")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {token}"))
            .body(Body::from(
                json!({
                    "z8run_version": "0.1.0",
                    "export_format": 1,
                    "flow": {
                        "name": "Legacy import",
                        "description": "Imported from z8run",
                        "version": "0.1.0",
                        "canvas_nodes": legacy_nodes.clone(),
                        "canvas_edges": legacy_edges.clone(),
                        "viewport": viewport.clone()
                    }
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{imported}");
    let imported_id = imported["id"].as_str().unwrap();
    let mut expected_nodes = legacy_nodes.clone();
    for node in expected_nodes.as_array_mut().unwrap() {
        node["type"] = json!("q8node");
    }
    let (status, flow, _) = call(
        &app,
        Request::builder()
            .uri(format!("/api/v1/w/u-examples/flows/{imported_id}"))
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(flow["canvas_nodes"], expected_nodes);
    assert_eq!(flow["canvas_edges"], legacy_edges);
    assert_eq!(flow["viewport"], viewport);
    Uuid::parse_str(imported_id).unwrap();
    let (status, export, _) = call(
        &app,
        Request::builder()
            .uri(format!("/api/v1/w/u-examples/flows/{imported_id}/export"))
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(export["flow"]["canvas_nodes"], expected_nodes);
    assert_eq!(export["flow"]["canvas_edges"], legacy_edges);
    assert_eq!(export["flow"]["viewport"], viewport);

    let mut stored = Flow::new("Stored legacy");
    stored
        .metadata
        .positions
        .insert("canvas_nodes".into(), legacy_nodes.clone());
    stored
        .metadata
        .positions
        .insert("canvas_edges".into(), legacy_edges.clone());
    stored
        .metadata
        .positions
        .insert("viewport".into(), viewport.clone());
    storage
        .save_flow_in_workspace(workspace_id, &stored, Some(user_id))
        .await
        .unwrap();
    let (stored_revision, _) = storage
        .get_flow_revision_in_workspace(workspace_id, stored.id)
        .await
        .unwrap();
    let (status, stored_response, _) = call(
        &app,
        Request::builder()
            .uri(format!("/api/v1/w/u-examples/flows/{}", stored.id))
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stored_response["canvas_nodes"], expected_nodes);
    assert_eq!(stored_response["canvas_edges"], legacy_edges);
    assert_eq!(stored_response["viewport"], viewport);
    let (status, stored_export, _) = call(
        &app,
        Request::builder()
            .uri(format!("/api/v1/w/u-examples/flows/{}/export", stored.id))
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stored_export["flow"]["canvas_nodes"], expected_nodes);
    assert_eq!(stored_export["flow"]["canvas_edges"], legacy_edges);
    assert_eq!(stored_export["flow"]["viewport"], viewport);
    let reread = storage
        .get_flow_in_workspace(workspace_id, stored.id)
        .await
        .unwrap();
    assert_eq!(reread.metadata.positions["canvas_nodes"], legacy_nodes);
    assert_eq!(
        storage
            .get_flow_revision_in_workspace(workspace_id, stored.id)
            .await
            .unwrap()
            .0,
        stored_revision
    );

    let before_unknown = storage
        .list_flows_in_workspace(workspace_id)
        .await
        .unwrap()
        .len();
    let (status, _, _) = call(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/w/u-examples/flows/import")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {token}"))
            .body(Body::from(
                json!({
                    "flow": {
                        "name": "Unsupported",
                        "canvas_nodes": [{
                            "id": "unknown",
                            "type": "z8node",
                            "data": {"type": "unknown-node"}
                        }]
                    }
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        storage
            .list_flows_in_workspace(workspace_id)
            .await
            .unwrap()
            .len(),
        before_unknown
    );
}
