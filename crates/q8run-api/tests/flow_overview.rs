//! What the workspace overview pages read: the `deployed` flag in the flow
//! list, the engine node map, and when each member joined. One test: `AppState`
//! and the rate limiters are process-wide.

use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

use q8run_api::{build_router, state::AppState};
use q8run_storage::credential_vault::SqliteCredentialVault;
use q8run_storage::sqlite::SqliteStorage;

const JWT_SECRET: &str = "flow-overview-test-jwt-secret";

struct Resp {
    status: StatusCode,
    body: Value,
    cookie_token: Option<String>,
}

async fn test_app() -> (Router, Arc<AppState>, sqlx::SqlitePool) {
    for var in [
        "Q8_RATE_LIMIT_API",
        "Q8_RATE_LIMIT_AUTH",
        "Q8_RATE_LIMIT_HOOK",
    ] {
        std::env::set_var(var, "0");
    }
    std::env::set_var("Q8_CORS_ORIGINS", "http://allowed.test");
    std::env::remove_var("Q8_COOKIE_SECURE");
    std::env::remove_var("Q8_PUBLIC_BASE_URL");

    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    let storage = Arc::new(SqliteStorage::from_pool(pool.clone()));
    storage.migrate().await.unwrap();
    let vault = Arc::new(SqliteCredentialVault::new(
        pool.clone(),
        "test-vault-secret",
    ));
    let state = Arc::new(AppState::new(
        storage.clone(),
        storage.clone(),
        storage.clone(),
        storage,
        vault,
        q8run_api::state::AppStateConfig {
            jwt_secret: JWT_SECRET.to_string(),
            port: 0,
            cluster: None,
        },
    ));
    q8run_core::nodes::register_builtin_nodes(&state.engine).await;
    state.register_resonate_node().await;
    (build_router(Arc::clone(&state)), state, pool)
}

async fn call(app: &Router, req: Request<Body>) -> Resp {
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let cookie_token = res
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .and_then(|c| c.split(';').next())
        .and_then(|kv| kv.strip_prefix("q8_session="))
        .filter(|t| !t.is_empty())
        .map(str::to_string);
    let bytes = to_bytes(res.into_body(), 1 << 20).await.unwrap();
    Resp {
        status,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        cookie_token,
    }
}

fn json_request(method: &str, uri: &str, body: Option<Value>) -> axum::http::request::Builder {
    let b = Request::builder().method(method).uri(uri);
    if body.is_some() {
        b.header("content-type", "application/json")
    } else {
        b
    }
}

/// Bearer-authenticated request.
async fn send(
    app: &Router,
    method: &str,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let req = json_request(method, uri, body.clone())
        .header("authorization", format!("Bearer {token}"))
        .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
        .unwrap();
    let r = call(app, req).await;
    (r.status, r.body)
}

async fn register(app: &Router, name: &str) -> (String, String) {
    let req = json_request(
        "POST",
        "/api/v1/auth/register",
        Some(json!({})),
    )
    .body(Body::from(
        json!({"email": format!("{name}@example.com"), "username": name, "password": "password123"})
            .to_string(),
    ))
    .unwrap();
    let r = call(app, req).await;
    assert_eq!(r.status, StatusCode::OK, "register {name}: {}", r.body);
    (
        r.cookie_token.unwrap(),
        r.body["user"]["id"].as_str().unwrap().to_string(),
    )
}

#[tokio::test]
async fn overview_endpoints_report_deployment_node_map_and_join_time() {
    let (app, _state, _pool) = test_app().await;
    let (owner, owner_id) = register(&app, "ov_owner").await;
    let (other, _) = register(&app, "ov_other").await;
    let (_, ws_list) = send(&app, "GET", "/api/v1/workspaces", &owner, None).await;
    let slug = ws_list["workspaces"][0]["slug"]
        .as_str()
        .unwrap()
        .to_string();
    let base = format!("/api/v1/w/{slug}");

    // A draft flow and a flow with a hook entry point.
    let (_, draft) = send(
        &app,
        "POST",
        &format!("{base}/flows"),
        &owner,
        Some(json!({"name": "draft"})),
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let (_, hooked) = send(
        &app,
        "POST",
        &format!("{base}/flows"),
        &owner,
        Some(json!({"name": "hooked"})),
    )
    .await;
    let hooked_id = hooked["id"].as_str().unwrap().to_string();
    let (status, body) = send(
        &app,
        "PUT",
        &format!("{base}/flows/{hooked_id}"),
        &owner,
        Some(json!({
            "expected_version": 1,
            "canvas_nodes": [
                {"id": "in", "data": {"type": "http-in", "label": "in", "config": {"method": "POST", "path": "/go"}}},
                {"id": "out", "data": {"type": "http-out", "label": "out", "config": {"statusCode": 200}}}
            ],
            "canvas_edges": [{"source": "in", "target": "out", "sourceHandle": "output"}]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "save canvas: {body}");

    let deployed_of = |list: &Value, id: &str| -> bool {
        list["flows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["id"] == id)
            .unwrap_or_else(|| panic!("flow {id} missing in {list}"))["deployed"]
            .as_bool()
            .expect("deployed is a boolean")
    };
    let (_, list) = send(&app, "GET", &format!("{base}/flows"), &owner, None).await;
    assert!(!deployed_of(&list, &draft_id));
    assert!(!deployed_of(&list, &hooked_id), "saved is not deployed");

    let (status, started) = send(
        &app,
        "POST",
        &format!("{base}/flows/{hooked_id}/start"),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{started}");
    assert_eq!(started["status"], "deployed");
    let (_, list) = send(&app, "GET", &format!("{base}/flows"), &owner, None).await;
    assert!(deployed_of(&list, &hooked_id), "deploying sets the flag");
    assert!(!deployed_of(&list, &draft_id), "other flows are unaffected");

    // The node map is readable without starting anything and matches what a start reports.
    let (status, map) = send(
        &app,
        "GET",
        &format!("{base}/flows/{hooked_id}/node-map"),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{map}");
    assert_eq!(map["node_map"], started["node_map"]);
    assert_eq!(map["node_map"].as_object().unwrap().len(), 2);
    let (_, empty) = send(
        &app,
        "GET",
        &format!("{base}/flows/{draft_id}/node-map"),
        &owner,
        None,
    )
    .await;
    assert_eq!(empty["node_map"], json!({}));

    // A user outside the workspace learns nothing.
    let (status, _) = send(
        &app,
        "GET",
        &format!("{base}/flows/{hooked_id}/node-map"),
        &other,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Members carry the time they joined.
    let (_, members) = send(&app, "GET", &format!("{base}/members"), &owner, None).await;
    let me = members["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["user_id"] == owner_id.as_str())
        .expect("owner is listed");
    let joined = chrono::DateTime::parse_from_rfc3339(me["joined_at"].as_str().expect("joined_at"))
        .expect("RFC 3339 timestamp");
    assert!(
        chrono::Utc::now()
            .signed_duration_since(joined)
            .num_seconds()
            < 300
    );
}
