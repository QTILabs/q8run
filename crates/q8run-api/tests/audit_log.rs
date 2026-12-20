//! The workspace audit log end to end (ADR 0027): what is recorded, who may
//! read it, paging and filtering, and that secrets never appear. One test:
//! `AppState` and the rate limiters are process-wide.

use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

use q8run_api::{build_router, state::AppState};
use q8run_storage::credential_vault::SqliteCredentialVault;
use q8run_storage::sqlite::SqliteStorage;

const JWT_SECRET: &str = "audit-log-test-jwt-secret";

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
async fn audit_log_records_actions_and_is_admin_only_and_secret_free() {
    let (app, _state, _pool) = test_app().await;
    let (owner, owner_id) = register(&app, "au_owner").await;
    let (_bob, _) = register(&app, "au_bob").await;
    let (carol, _) = register(&app, "au_carol").await;
    let (stranger, _) = register(&app, "au_stranger").await;
    let (_, ws_list) = send(&app, "GET", "/api/v1/workspaces", &owner, None).await;
    let slug = ws_list["workspaces"][0]["slug"]
        .as_str()
        .unwrap()
        .to_string();
    let base = format!("/api/v1/w/{slug}");

    // A flow with a hook entry point: create, save, deploy, stop, delete.
    let (_, created) = send(
        &app,
        "POST",
        &format!("{base}/flows"),
        &owner,
        Some(json!({"name": "Orders"})),
    )
    .await;
    let flow_id = created["id"].as_str().unwrap().to_string();
    let (status, _) = send(
        &app,
        "PUT",
        &format!("{base}/flows/{flow_id}"),
        &owner,
        Some(json!({
            "expected_version": 1,
            "canvas_nodes": [
                {"id": "in", "data": {"type": "http-in", "label": "in", "config": {"method": "POST", "path": "/o"}}},
                {"id": "out", "data": {"type": "http-out", "label": "out", "config": {"statusCode": 200}}}
            ],
            "canvas_edges": [{"source": "in", "target": "out", "sourceHandle": "output"}]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for step in ["start", "stop"] {
        let (status, body) = send(
            &app,
            "POST",
            &format!("{base}/flows/{flow_id}/start").replace("start", step),
            &owner,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{step}: {body}");
    }
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("{base}/flows/{flow_id}"),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // A flow without hook or schedule entry points is queued as a manual run.
    let (_, manual) = send(
        &app,
        "POST",
        &format!("{base}/flows"),
        &owner,
        Some(json!({"name": "Manual"})),
    )
    .await;
    let manual_id = manual["id"].as_str().unwrap().to_string();
    let (status, _) = send(
        &app,
        "PUT",
        &format!("{base}/flows/{manual_id}"),
        &owner,
        Some(json!({
            "expected_version": 1,
            "canvas_nodes": [{"id": "d", "data": {"type": "debug", "label": "d", "config": {}}}],
            "canvas_edges": []
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, run) = send(
        &app,
        "POST",
        &format!("{base}/flows/{manual_id}/start"),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{run}");
    assert_eq!(run["status"], "queued");

    // Vault: the value must never reach the log.
    let (status, _) = send(
        &app,
        "POST",
        &format!("{base}/vault"),
        &owner,
        Some(json!({"key": "stripe-key", "value": "super-secret-value-123"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("{base}/vault/stripe-key"),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Members and invites.
    let (status, body) = send(
        &app,
        "POST",
        &format!("{base}/members"),
        &owner,
        Some(json!({"email": "au_bob@example.com", "role": "viewer"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let bob_id = body["user_id"].as_str().unwrap().to_string();
    let (status, invite) = send(
        &app,
        "POST",
        &format!("{base}/invites"),
        &owner,
        Some(json!({"role": "viewer"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let token = invite["token"].as_str().unwrap().to_string();
    let (status, _) = send(
        &app,
        "POST",
        &format!("/api/v1/invites/{token}/accept"),
        &carol,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, second) = send(
        &app,
        "POST",
        &format!("{base}/invites"),
        &owner,
        Some(json!({"role": "viewer"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("{base}/invites/{}", second["id"].as_str().unwrap()),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, mapping) = send(
        &app,
        "POST",
        &format!("{base}/group-mappings"),
        &owner,
        Some(json!({"oidc_group": "engineering", "role": "viewer"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{mapping}");
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("{base}/group-mappings/{}", mapping["id"].as_str().unwrap()),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = send(
        &app,
        "DELETE",
        &format!("{base}/members/{bob_id}"),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Newest first, with the actor and the target as they were.
    let (status, log) = send(
        &app,
        "GET",
        &format!("{base}/audit-events?limit=200"),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{log}");
    let events = log["events"].as_array().unwrap();
    let actions: Vec<&str> = events
        .iter()
        .map(|e| e["action"].as_str().unwrap())
        .collect();
    assert_eq!(
        actions,
        [
            "member.remove",
            "group_mapping.delete",
            "group_mapping.create",
            "invite.revoke",
            "invite.create",
            "invite.accept",
            "invite.create",
            "member.add",
            "vault.delete",
            "vault.store",
            "flow.run",
            "flow.create",
            "flow.delete",
            "flow.stop",
            "flow.deploy",
            "flow.create",
        ]
    );
    assert!(log["next_cursor"].is_null());
    let deploy = &events[14];
    assert_eq!(deploy["actor_name"], "au_owner");
    assert_eq!(deploy["actor_user_id"], owner_id.as_str());
    assert_eq!(deploy["target_name"], "Orders");
    assert_eq!(deploy["target_id"], flow_id.as_str());
    assert_eq!(
        events[12]["target_name"], "Orders",
        "a deleted flow keeps its name"
    );
    assert_eq!(events[7]["metadata"]["role"], "viewer");
    assert_eq!(events[2]["target_name"], "engineering");
    assert_eq!(events[9]["target_id"], "stripe-key");
    assert_eq!(events[10]["target_name"], "Manual");
    assert_eq!(
        events[5]["actor_name"], "au_carol",
        "the invitee is the actor"
    );

    // No secret, token or address anywhere in the log.
    let text = log.to_string();
    for secret in [
        "super-secret-value-123",
        token.as_str(),
        "au_bob@example.com",
    ] {
        assert!(!text.contains(secret), "{secret} leaked into the audit log");
    }

    // Paging and filters.
    let (_, page1) = send(
        &app,
        "GET",
        &format!("{base}/audit-events?limit=5"),
        &owner,
        None,
    )
    .await;
    assert_eq!(page1["events"].as_array().unwrap().len(), 5);
    let cursor = page1["next_cursor"]
        .as_str()
        .expect("more pages")
        .to_string();
    let (_, page2) = send(
        &app,
        "GET",
        &format!("{base}/audit-events?limit=200&before={cursor}"),
        &owner,
        None,
    )
    .await;
    let joined: Vec<_> = page1["events"]
        .as_array()
        .unwrap()
        .iter()
        .chain(page2["events"].as_array().unwrap())
        .collect();
    assert_eq!(joined.len(), 16, "no gaps or repeats across pages");
    let (_, flows) = send(
        &app,
        "GET",
        &format!("{base}/audit-events?action=flow."),
        &owner,
        None,
    )
    .await;
    assert_eq!(flows["events"].as_array().unwrap().len(), 6);
    let (_, one) = send(
        &app,
        "GET",
        &format!("{base}/audit-events?action=vault.store"),
        &owner,
        None,
    )
    .await;
    assert_eq!(one["events"].as_array().unwrap().len(), 1);
    for bad in ["action=FLOW", "action=a%25b", "before=nonsense"] {
        let (status, _) = send(
            &app,
            "GET",
            &format!("{base}/audit-events?{bad}"),
            &owner,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }

    // Only admins and owners read it; strangers learn nothing; other workspaces have their own.
    let (status, _) = send(&app, "GET", &format!("{base}/audit-events"), &carol, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "a viewer");
    let (status, _) = send(
        &app,
        "GET",
        &format!("{base}/audit-events"),
        &stranger,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, ws2) = send(&app, "GET", "/api/v1/workspaces", &stranger, None).await;
    let slug2 = ws2["workspaces"][0]["slug"].as_str().unwrap();
    let (_, theirs) = send(
        &app,
        "GET",
        &format!("/api/v1/w/{slug2}/audit-events"),
        &stranger,
        None,
    )
    .await;
    assert_eq!(theirs["events"], json!([]));
}
