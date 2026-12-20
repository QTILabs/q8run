//! HTTP-level regression tests for the hook and flow-ownership fixes from the
//! 2026-09-18 security audit (A-01, A-02, A-05, A-06, A-09).
//!
//! The whole scenario runs in ONE test on ONE `AppState`: the `http-out`
//! responder map and the rate limiters are process-wide `OnceLock`s, so only
//! the first state built in a process is wired to them.

use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

use q8run_api::{build_router, state::AppState};
use q8run_storage::credential_vault::{CredentialVault, PgCredentialVault, SqliteCredentialVault};
use q8run_storage::postgres::PgStorage;
use q8run_storage::repository::{
    ExecutionRepository, FlowRepository, UserRepository, WorkspaceRepository,
};
use q8run_storage::sqlite::SqliteStorage;

type Backends = (
    Arc<dyn FlowRepository>,
    Arc<dyn UserRepository>,
    Arc<dyn WorkspaceRepository>,
    Arc<dyn ExecutionRepository>,
    Arc<dyn CredentialVault>,
);

/// PostgreSQL when `Q8_TEST_POSTGRES_URL` names a disposable test database
/// (the CI Postgres job sets it; R-05), otherwise in-memory SQLite. The
/// Postgres database is wiped first, so its name must contain "test".
async fn backends() -> Backends {
    if let Ok(url) = std::env::var("Q8_TEST_POSTGRES_URL") {
        let database = url
            .rsplit('/')
            .next()
            .unwrap_or("")
            .split('?')
            .next()
            .unwrap_or("");
        assert!(
            database.contains("test"),
            "refusing to wipe '{database}': Q8_TEST_POSTGRES_URL must name a test database"
        );
        let pool = sqlx::PgPool::connect(&url).await.expect("connect postgres");
        sqlx::raw_sql("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
            .execute(&pool)
            .await
            .expect("reset schema");
        let pg = Arc::new(PgStorage::new(&url).await.expect("connect postgres"));
        pg.migrate().await.expect("migrate");
        let vault = Arc::new(PgCredentialVault::new(
            pg.pool().clone(),
            "test-vault-secret",
        ));
        eprintln!("hook_security: running on PostgreSQL ({database})");
        return (pg.clone(), pg.clone(), pg.clone(), pg, vault);
    }

    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .expect("connect in-memory sqlite");
    let storage = Arc::new(SqliteStorage::from_pool(pool.clone()));
    storage.migrate().await.expect("migrate");
    let vault = Arc::new(SqliteCredentialVault::new(pool, "test-vault-secret"));
    (
        storage.clone(),
        storage.clone(),
        storage.clone(),
        storage,
        vault,
    )
}

async fn test_app() -> (Router, Arc<AppState>) {
    // 0 disables a limiter (SEC-006); keep the suite from being throttled.
    for var in [
        "Q8_RATE_LIMIT_API",
        "Q8_RATE_LIMIT_AUTH",
        "Q8_RATE_LIMIT_HOOK",
    ] {
        std::env::set_var(var, "0");
    }
    // Tight hook limits so A-06 is observable quickly (read in AppState::new).
    std::env::set_var("Q8_HOOK_MAX_BODY_BYTES", "4096");
    std::env::set_var("Q8_HOOK_MAX_CONCURRENCY", "1");
    std::env::set_var("Q8_HOOK_TIMEOUT_SECS", "1");

    // A single shared connection keeps the in-memory database alive.
    let (flows, users, workspaces, executions, vault) = backends().await;
    let state = Arc::new(AppState::new(
        flows,
        users,
        workspaces,
        executions,
        vault,
        q8run_api::state::AppStateConfig {
            jwt_secret: "integration-test-jwt-secret".to_string(),
            port: 0,
            cluster: None,
        },
    ));
    q8run_core::nodes::register_builtin_nodes(&state.engine).await;
    state.register_resonate_node().await;
    (build_router(Arc::clone(&state)), state)
}

/// Sends a request and returns `(status, json body or Null)`.
async fn send(
    app: &Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        req = req.header("authorization", format!("Bearer {t}"));
    }
    let req = match body {
        Some(b) => req
            .header("content-type", "application/json")
            .body(Body::from(b.to_string())),
        None => req.body(Body::empty()),
    }
    .unwrap();

    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = to_bytes(res.into_body(), 1 << 20).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// Registers a user and returns their session token.
///
/// The token is only issued in the HttpOnly `q8_session` cookie (A-09), so it
/// is read from `Set-Cookie`; the JSON body must not carry it.
async fn register(app: &Router, name: &str) -> String {
    let req = Request::builder()
        .method("POST")
        .uri("/api/v1/auth/register")
        .header("content-type", "application/json")
        .body(Body::from(
            json!({
                "email": format!("{name}@example.com"),
                "username": name,
                "password": "password123",
            })
            .to_string(),
        ))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK, "register {name}");

    let cookie = res
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .expect("session cookie")
        .to_string();
    assert!(
        cookie.contains("HttpOnly"),
        "session cookie must be HttpOnly"
    );

    let bytes = to_bytes(res.into_body(), 1 << 20).await.unwrap();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert!(
        body.get("token").is_none(),
        "the JWT must not be exposed in the response body: {body}"
    );
    assert_eq!(body["user"]["username"], name);

    cookie
        .split(';')
        .next()
        .and_then(|kv| kv.strip_prefix("q8_session="))
        .expect("q8_session value")
        .to_string()
}

fn trigger(id: &str, path: &str, auth: Value) -> Value {
    let mut config = json!({"method": "POST", "path": path});
    config
        .as_object_mut()
        .unwrap()
        .extend(auth.as_object().unwrap().clone());
    json!({"id": id, "data": {"type": "webhook-trigger", "label": id, "config": config}})
}

fn http_out(id: &str, status: u16) -> Value {
    json!({"id": id, "data": {"type": "http-out", "label": id, "config": {"statusCode": status}}})
}

fn edge(source: &str, target: &str) -> Value {
    json!({"source": source, "target": target})
}

/// Creates a flow owned by `token` and saves the given canvas. Returns its id.
async fn create_flow(app: &Router, token: &str, nodes: Vec<Value>, edges: Vec<Value>) -> String {
    let (status, body) = send(
        app,
        "POST",
        "/api/v1/w/u-alice/flows",
        Some(token),
        Some(json!({"name": "hooks"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "create flow: {body}");
    let id = body["id"].as_str().unwrap().to_string();
    save_canvas(app, token, &id, nodes, edges).await;
    id
}

async fn save_canvas(app: &Router, token: &str, id: &str, nodes: Vec<Value>, edges: Vec<Value>) {
    let (get_status, current) = send(
        app,
        "GET",
        &format!("/api/v1/w/u-alice/flows/{id}"),
        Some(token),
        None,
    )
    .await;
    assert_eq!(
        get_status,
        StatusCode::OK,
        "load flow before save: {current}"
    );
    let expected_version = current["revision"].as_i64().unwrap();
    let (status, body) = send(
        app,
        "PUT",
        &format!("/api/v1/w/u-alice/flows/{id}"),
        Some(token),
        Some(json!({"expected_version": expected_version, "canvas_nodes": nodes, "canvas_edges": edges})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "save canvas: {body}");
}

async fn deploy(app: &Router, token: &str, id: &str) -> (StatusCode, Value) {
    send(
        app,
        "POST",
        &format!("/api/v1/w/u-alice/flows/{id}/start"),
        Some(token),
        None,
    )
    .await
}

async fn hook(app: &Router, id: &str, path: &str, bearer: Option<&str>) -> StatusCode {
    send(
        app,
        "POST",
        &format!("/hook/u-alice/{id}{path}"),
        bearer,
        Some(json!({})),
    )
    .await
    .0
}

/// Two triggers with different auth policies, each wired to its own
/// `http-out` so the response status reveals which branch actually ran.
fn two_trigger_canvas(open_status: u16) -> (Vec<Value>, Vec<Value>) {
    (
        vec![
            trigger("t_open", "/open", json!({"authType": "none"})),
            http_out("out_open", open_status),
            trigger(
                "t_secure",
                "/secure",
                json!({"authType": "bearer", "authToken": "s3cret"}),
            ),
            http_out("out_secure", 202),
            trigger("t_magic", "/magic", json!({"authType": "magic"})),
            http_out("out_magic", 203),
        ],
        vec![
            edge("t_open", "out_open"),
            edge("t_secure", "out_secure"),
            edge("t_magic", "out_magic"),
        ],
    )
}

#[tokio::test]
async fn hook_and_flow_ownership_security() {
    let (app, state) = test_app().await;
    let alice = register(&app, "alice").await;
    let bob = register(&app, "bob").await;

    let (nodes, edges) = two_trigger_canvas(201);
    let flow = create_flow(&app, &alice, nodes, edges).await;
    let (status, body) = deploy(&app, &alice, &flow).await;
    assert_eq!(status, StatusCode::OK, "deploy: {body}");
    assert_eq!(body["status"], "deployed");

    // ── A-01: each route enforces its OWN trigger's policy and runs only
    // that trigger's branch.
    assert_eq!(
        hook(&app, &flow, "/secure", None).await,
        StatusCode::UNAUTHORIZED,
        "anonymous call to the bearer-protected route must be rejected, \
         even though the first trigger on the canvas has no auth"
    );
    assert_eq!(
        hook(&app, &flow, "/secure", Some("wrong")).await,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        hook(&app, &flow, "/secure", Some("s3cret")).await,
        StatusCode::ACCEPTED,
        "valid bearer must run the secure branch (http-out 202)"
    );
    assert_eq!(
        hook(&app, &flow, "/open", None).await,
        StatusCode::CREATED,
        "open route must run only the open branch (http-out 201)"
    );
    assert_eq!(
        hook(&app, &flow, "/magic", None).await,
        StatusCode::INTERNAL_SERVER_ERROR,
        "unknown authType must fail closed, not let the request through"
    );

    // ── The URL's slug must name the flow's workspace: another user's slug
    // and an unknown slug are the same 404 as a missing route.
    for wrong in ["u-bob", "no-such-workspace", "Not A Slug"] {
        let (status, _) = send(
            &app,
            "POST",
            &format!("/hook/{}/{flow}/open", wrong.replace(' ', "%20")),
            None,
            Some(json!({})),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "slug {wrong}");
    }

    // ── A-05: editing the canvas does not change the deployed version.
    let (nodes, edges) = two_trigger_canvas(299);
    save_canvas(&app, &alice, &flow, nodes, edges).await;
    assert_eq!(
        hook(&app, &flow, "/open", None).await,
        StatusCode::CREATED,
        "hooks must keep running the deployed snapshot until redeploy"
    );
    let (status, _) = deploy(&app, &alice, &flow).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        hook(&app, &flow, "/open", None).await.as_u16(),
        299,
        "after redeploy the new version runs"
    );

    // ── A-06: bounded body, bounded concurrency, and cancellation on timeout.
    let big = "x".repeat(8 * 1024);
    let (status, _) = send(
        &app,
        "POST",
        &format!("/hook/u-alice/{flow}/open"),
        None,
        Some(json!({ "blob": big })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::PAYLOAD_TOO_LARGE,
        "body over the hook limit"
    );

    // A slow flow: trigger -> 3s delay -> http-out. With a 1s hook timeout the
    // caller gets 504 and the execution must be cancelled, not left running.
    let slow = create_flow(
        &app,
        &alice,
        vec![
            trigger("t_slow", "/slow", json!({"authType": "none"})),
            json!({"id": "wait", "data": {"type": "delay", "label": "wait", "config": {"delayMs": 3000}}}),
            http_out("out_slow", 200),
        ],
        vec![edge("t_slow", "wait"), edge("wait", "out_slow")],
    )
    .await;
    assert_eq!(deploy(&app, &alice, &slow).await.0, StatusCode::OK);
    let slow_id: uuid::Uuid = slow.parse().unwrap();

    assert_eq!(
        hook(&app, &slow, "/slow", None).await,
        StatusCode::GATEWAY_TIMEOUT
    );
    let still_running = async {
        for _ in 0..40 {
            if !state.engine.active_flow_ids().await.contains(&slow_id) {
                return false;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        true
    }
    .await;
    assert!(
        !still_running,
        "a timed-out hook execution must be cancelled, not keep running for 3s"
    );
    // R-02: the history records it as stopped instead of running forever.
    let mut last_status = String::new();
    let slow_ws = state.storage.get_flow_workspace(slow_id).await.unwrap();
    for _ in 0..40 {
        let history = state
            .executions
            .get_history_in_workspace(slow_ws, slow_id, 1)
            .await
            .unwrap();
        last_status = history
            .first()
            .map(|e| e.status.clone())
            .unwrap_or_default();
        if last_status != "running" {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    assert_eq!(
        last_status, "stopped",
        "a cancelled run must not stay running"
    );

    // Concurrency limit 1: while one slow call holds the slot, a second is 429.
    let (first, second) = tokio::join!(hook(&app, &slow, "/slow", None), async {
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        hook(&app, &slow, "/slow", None).await
    });
    assert_eq!(first, StatusCode::GATEWAY_TIMEOUT);
    assert_eq!(
        second,
        StatusCode::TOO_MANY_REQUESTS,
        "second concurrent call is rejected"
    );

    // ── A-02: another user can neither stop nor probe the flow.
    let (status, _) = send(
        &app,
        "POST",
        &format!("/api/v1/w/u-bob/flows/{flow}/stop"),
        Some(&bob),
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "bob must not stop alice's flow"
    );
    assert_eq!(
        hook(&app, &flow, "/open", None).await.as_u16(),
        299,
        "bob's attempt must not have undeployed the flow"
    );

    // The owner can stop it, and stopping retires the public hooks.
    let tracked_before = state.hook_limits.tracked_flows();
    let (status, _) = send(
        &app,
        "POST",
        &format!("/api/v1/w/u-alice/flows/{flow}/stop"),
        Some(&alice),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        hook(&app, &flow, "/open", None).await,
        StatusCode::NOT_FOUND,
        "a stopped flow must stop accepting webhooks"
    );
    // R-07: its concurrency slots are forgotten too.
    assert_eq!(state.hook_limits.tracked_flows(), tracked_before - 1);

    // ── Duplicate method + path across triggers is an ambiguous deploy.
    let dup = create_flow(
        &app,
        &alice,
        vec![
            trigger("a", "/same", json!({"authType": "none"})),
            trigger("b", "/same", json!({"authType": "none"})),
        ],
        vec![],
    )
    .await;
    let (status, body) = deploy(&app, &alice, &dup).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "duplicate routes: {body}");

    // ── A disabled middle node is bypassed and a sticky note never runs; the
    // run's per-node log (what the editor replays) names only real nodes.
    let passthrough = create_flow(
        &app,
        &alice,
        vec![
            trigger("t", "/pass", json!({"authType": "none"})),
            json!({"id": "mid", "data": {"type": "debug", "label": "mid", "disabled": true}}),
            http_out("out", 201),
            json!({"id": "note", "data": {"type": "sticky_note", "label": "note",
                "config": {"content": "explains the flow"}}}),
        ],
        vec![edge("t", "mid"), edge("mid", "out"), edge("note", "out")],
    )
    .await;
    let (status, body) = deploy(&app, &alice, &passthrough).await;
    assert_eq!(status, StatusCode::OK, "deploy: {body}");
    assert_eq!(
        hook(&app, &passthrough, "/pass", None).await,
        StatusCode::CREATED,
        "data must flow past the disabled node to http-out"
    );

    let passthrough_id: uuid::Uuid = passthrough.parse().unwrap();
    let workspace = state
        .storage
        .get_flow_workspace(passthrough_id)
        .await
        .unwrap();
    let mut logs = Value::Null;
    for _ in 0..80 {
        let history = state
            .executions
            .get_history_in_workspace(workspace, passthrough_id, 1)
            .await
            .unwrap();
        if let Some(run) = history.first() {
            if run.status != "running" && run.node_logs["nodes"].is_object() {
                logs = run.node_logs.clone();
                break;
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    let engine_id = |canvas_id: &str| uuid::Uuid::new_v5(&passthrough_id, canvas_id.as_bytes());
    let nodes = logs["nodes"].as_object().expect("node log recorded");
    assert_eq!(nodes[&engine_id("t").to_string()]["status"], "completed");
    assert_eq!(nodes[&engine_id("out").to_string()]["status"], "completed");
    assert!(
        !nodes.contains_key(&engine_id("mid").to_string()),
        "a disabled node must not run: {logs}"
    );
    assert!(
        !nodes.contains_key(&engine_id("note").to_string()),
        "a note must not run: {logs}"
    );
    assert_eq!(
        logs["edges"][format!("{}>{}", engine_id("t"), engine_id("out"))],
        1,
        "the bridged connection carried one message: {logs}"
    );

    // ── The palette's Webhook node as an entry node sees the request.
    webhook_entry_node_verifies_signatures_of_the_received_bytes(&app, &alice).await;

    // ── A node that fails answers the caller at once with a generic error.
    failing_flow_answers_the_caller_without_waiting_for_the_timeout(&app, &alice).await;

    // ── Routing is by port: a flow saved by an older editor wires HTTP In from `response`.
    legacy_http_in_response_handle_still_routes(&app, &alice).await;

    // ── A node its own validate() rejects stops the flow from starting.
    invalid_node_configuration_is_refused_at_start(&app, &alice).await;

    // ── A loop in the graph is refused when the flow starts.
    cycle_is_refused_at_start(&app, &alice).await;

    // ── Method ANY and the immediate response mode promised by the editor.
    any_method_and_immediate_response(&app, &alice).await;

    // ── A protected trigger without a secret is refused when deployed.
    empty_token_is_refused_at_deploy(&app, &alice).await;

    // ── The root hook answers with and without a trailing slash.
    root_hook_with_trailing_slash(&app, &alice).await;

    // ── 204 and 304 have no body.
    no_content_statuses_have_no_body(&app, &alice).await;

    // ── A vault reference to a key the workspace does not have is an error, not a literal credential.
    missing_vault_reference_is_refused_at_deploy(&app, &alice).await;
}

/// POSTs `raw` to a hook exactly as given, optionally with a signature header.
async fn hook_signed(
    app: &Router,
    id: &str,
    path: &str,
    raw: &str,
    signature: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> (StatusCode, Value) {
    let mut req = Request::builder()
        .method("POST")
        .uri(format!("/hook/u-alice/{id}{path}"))
        .header("content-type", "application/json");
    for (name, value) in extra_headers {
        req = req.header(*name, *value);
    }
    if let Some(sig) = signature {
        req = req.header("x-hub-signature-256", sig);
    }
    let res = app
        .clone()
        .oneshot(req.body(Body::from(raw.to_string())).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let bytes = to_bytes(res.into_body(), 1 << 20).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// `sha256=<hex>` HMAC of `body`, from the `hmac` crate (independent of the node's own implementation).
fn hmac_header(secret: &str, body: &str) -> String {
    use hmac::{Hmac, Mac};
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).unwrap();
    mac.update(body.as_bytes());
    let hex: String = mac
        .finalize()
        .into_bytes()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("sha256={hex}")
}

/// The palette's Webhook node as the entry node: it must see the request, so
/// a genuine signature over the received bytes passes and anything else is
/// rejected (it used to read `payload.req`, which only exists behind HTTP In).
///
/// Runs inside `hook_and_flow_ownership_security`: that app has a 1 s hook
/// timeout, and a second test app in parallel starves it of CPU in debug builds.
async fn webhook_entry_node_verifies_signatures_of_the_received_bytes(app: &Router, alice: &str) {
    let flow = create_flow(
        app,
        alice,
        vec![
            json!({"id": "w", "data": {"type": "webhook", "label": "w",
                "config": {"method": "POST", "path": "/pay", "secret": "whsec_test"}}}),
            http_out("out", 201),
        ],
        vec![
            json!({"source": "w", "target": "out", "sourceHandle": "payload"}),
            // Routing is by port: a rejection reaches the caller only if it is wired.
            json!({"source": "w", "target": "out", "sourceHandle": "rejected"}),
        ],
    )
    .await;
    let (status, body) = deploy(app, alice, &flow).await;
    assert_eq!(status, StatusCode::OK, "deploy: {body}");

    // Spacing and key order a re-serialised body would not reproduce. The
    // flow answers 201 whichever port fired, so the body tells them apart.
    let raw = r#"{ "type": "ping",  "id": 7 }"#;
    let (status, body) = hook_signed(
        app,
        &flow,
        "/pay",
        raw,
        Some(&hmac_header("whsec_test", raw)),
        &[
            ("cookie", "q8_session=session-token-value"),
            ("authorization", "Bearer caller-token-value"),
            ("x-request-note", "kept"),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["verified"], true, "a genuine signature passes: {body}");
    assert_eq!(body["event"], "ping");
    assert_eq!(body["body"]["id"], 7);

    // The caller's credentials authenticate the request at the route; they
    // must not reach node payloads, run logs or stored executions.
    let headers = body["headers"].as_object().expect("headers in the payload");
    for name in ["cookie", "authorization"] {
        assert!(!headers.contains_key(name), "{name} leaked: {body}");
    }
    assert!(!body.to_string().contains("session-token-value"), "{body}");
    assert!(!body.to_string().contains("caller-token-value"), "{body}");
    assert_eq!(headers["x-request-note"], "kept", "other headers stay");

    let tampered = hmac_header("whsec_test", r#"{"type":"x"}"#);
    let wrong_secret = hmac_header("other-secret", raw);
    for (label, signature, error) in [
        ("no signature", None, "Missing webhook signature"),
        (
            "another secret",
            Some(wrong_secret.as_str()),
            "Invalid webhook signature",
        ),
        (
            "a different body",
            Some(tampered.as_str()),
            "Invalid webhook signature",
        ),
    ] {
        let (_, body) = hook_signed(app, &flow, "/pay", raw, signature, &[]).await;
        assert_eq!(body["error"], error, "{label}: {body}");
        assert!(
            body.get("verified").is_none(),
            "{label} must not pass: {body}"
        );
    }

    // The same check behind HTTP In: the request arrives wrapped in `req`
    // and the signature is still over the bytes as received.
    let chained = create_flow(
        app,
        alice,
        vec![
            json!({"id": "h", "data": {"type": "http-in", "label": "h",
                "config": {"method": "POST", "path": "/chain"}}}),
            // Same method and path as HTTP In: only HTTP In is the entry point.
            json!({"id": "w", "data": {"type": "webhook", "label": "w",
                "config": {"method": "POST", "path": "/chain", "secret": "whsec_test"}}}),
            http_out("out", 201),
        ],
        vec![
            json!({"source": "h", "target": "w", "sourceHandle": "output"}),
            json!({"source": "w", "target": "out", "sourceHandle": "payload"}),
            json!({"source": "w", "target": "out", "sourceHandle": "rejected"}),
        ],
    )
    .await;
    let (status, body) = deploy(app, alice, &chained).await;
    assert_eq!(status, StatusCode::OK, "deploy: {body}");
    let (_, body) = hook_signed(
        app,
        &chained,
        "/chain",
        raw,
        Some(&hmac_header("whsec_test", raw)),
        &[],
    )
    .await;
    assert_eq!(body["verified"], true, "behind HTTP In: {body}");
    let (_, body) = hook_signed(
        app,
        &chained,
        "/chain",
        raw,
        Some(&hmac_header("other-secret", raw)),
        &[],
    )
    .await;
    assert_eq!(body["error"], "Invalid webhook signature", "{body}");
}

/// A flow that fails before any node answers must not leave the caller waiting
/// for the hook timeout (a 504), and must not leak the node's error text.
async fn failing_flow_answers_the_caller_without_waiting_for_the_timeout(
    app: &Router,
    alice: &str,
) {
    let flow = create_flow(
        app,
        alice,
        vec![
            json!({"id": "h", "data": {"type": "http-in", "label": "h",
                "config": {"method": "POST", "path": "/boom"}}}),
            // Expects an array; the request object makes it fail.
            json!({"id": "a", "data": {"type": "aggregator", "label": "a", "config": {}}}),
            http_out("out", 201),
        ],
        vec![
            json!({"source": "h", "target": "a", "sourceHandle": "output"}),
            json!({"source": "a", "target": "out", "sourceHandle": "output"}),
        ],
    )
    .await;
    let (status, body) = deploy(app, alice, &flow).await;
    assert_eq!(status, StatusCode::OK, "deploy: {body}");

    let started = std::time::Instant::now();
    let (status, body) = hook_signed(app, &flow, "/boom", "{}", None, &[]).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
    assert_eq!(body["error"], "Flow execution failed");
    assert!(body["traceId"].is_string(), "{body}");
    assert!(
        !body.to_string().contains("array"),
        "the node's error text stays in the run history: {body}"
    );
    assert!(started.elapsed() < std::time::Duration::from_millis(900));
}

/// `vault:<key>` with no such key used to reach the provider as the literal
/// text `vault:<key>` in the Authorization header.
async fn missing_vault_reference_is_refused_at_deploy(app: &Router, alice: &str) {
    let flow = create_flow(
        app,
        alice,
        vec![
            json!({"id": "h", "data": {"type": "http-in", "label": "h",
                "config": {"method": "POST", "path": "/ai"}}}),
            json!({"id": "l", "data": {"type": "llm", "label": "l",
                "config": {"provider": "openai", "apiKey": "vault:no-such-key"}}}),
        ],
        vec![json!({"source": "h", "target": "l", "sourceHandle": "output"})],
    )
    .await;
    let (status, body) = deploy(app, alice, &flow).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(body.to_string().contains("no-such-key"), "{body}");
}

/// Older editors named HTTP In's only output `response`; the node emits `output`.
async fn legacy_http_in_response_handle_still_routes(app: &Router, alice: &str) {
    let flow = create_flow(
        app,
        alice,
        vec![
            json!({"id": "h", "data": {"type": "http-in", "label": "h",
                "config": {"method": "POST", "path": "/legacy"},
                "outputs": [{"id": "response", "name": "Response", "type": "object"}]}}),
            http_out("out", 201),
        ],
        vec![json!({"source": "h", "target": "out", "sourceHandle": "response"})],
    )
    .await;
    let (status, body) = deploy(app, alice, &flow).await;
    assert_eq!(status, StatusCode::OK, "deploy: {body}");
    let (status, body) = hook_signed(app, &flow, "/legacy", "{}", None, &[]).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

async fn invalid_node_configuration_is_refused_at_start(app: &Router, alice: &str) {
    let flow = create_flow(
        app,
        alice,
        vec![
            json!({"id": "h", "data": {"type": "http-in", "label": "h",
                "config": {"method": "POST", "path": "/batch"}}}),
            json!({"id": "b", "data": {"type": "batch", "label": "My batch",
                "config": {"size": 0}}}),
        ],
        vec![json!({"source": "h", "target": "b", "sourceHandle": "output"})],
    )
    .await;
    let (status, body) = deploy(app, alice, &flow).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let error = body.to_string();
    assert!(
        error.contains("My batch") && error.contains("Batch size"),
        "{error}"
    );
}

async fn cycle_is_refused_at_start(app: &Router, alice: &str) {
    let function =
        |id: &str| json!({"id": id, "data": {"type": "function", "label": id, "config": {}}});
    let flow = create_flow(
        app,
        alice,
        vec![
            json!({"id": "h", "data": {"type": "http-in", "label": "h",
                "config": {"method": "POST", "path": "/loop"}}}),
            function("a"),
            function("b"),
        ],
        vec![
            json!({"source": "h", "target": "a", "sourceHandle": "output"}),
            json!({"source": "a", "target": "b", "sourceHandle": "output"}),
            json!({"source": "b", "target": "a", "sourceHandle": "output"}),
        ],
    )
    .await;
    let (status, body) = deploy(app, alice, &flow).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(body.to_string().contains("cycle"), "{body}");
}

async fn any_method_and_immediate_response(app: &Router, alice: &str) {
    let flow = create_flow(
        app,
        alice,
        vec![
            json!({"id": "t", "data": {"type": "webhook-trigger", "label": "t",
                "config": {"method": "ANY", "path": "/any", "authType": "none"}}}),
            http_out("out", 201),
            json!({"id": "t2", "data": {"type": "webhook-trigger", "label": "t2",
                "config": {"method": "POST", "path": "/fast", "authType": "none",
                           "responseMode": "immediate"}}}),
            http_out("out2", 201),
        ],
        vec![
            json!({"source": "t", "target": "out", "sourceHandle": "output"}),
            json!({"source": "t2", "target": "out2", "sourceHandle": "output"}),
        ],
    )
    .await;
    let (status, body) = deploy(app, alice, &flow).await;
    assert_eq!(status, StatusCode::OK, "deploy: {body}");

    for method in ["GET", "POST", "PUT", "DELETE"] {
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(format!("/hook/u-alice/{flow}/any"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED, "ANY answers {method}");
    }

    // Immediate: 202 whatever the flow's http-out says.
    let (status, body) = hook_signed(app, &flow, "/fast", "{}", None, &[]).await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(body["accepted"], true);
}

async fn no_content_statuses_have_no_body(app: &Router, alice: &str) {
    for status in [204u16, 304] {
        let flow = create_flow(
            app,
            alice,
            vec![
                trigger("t", "/nc", json!({"authType": "none"})),
                http_out("out", status),
            ],
            vec![json!({"source": "t", "target": "out", "sourceHandle": "output"})],
        )
        .await;
        let (deployed, body) = deploy(app, alice, &flow).await;
        assert_eq!(deployed, StatusCode::OK, "{body}");
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/hook/u-alice/{flow}/nc"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status().as_u16(), status);
        let length = res.headers().get("content-length").cloned();
        let bytes = axum::body::to_bytes(res.into_body(), 1024).await.unwrap();
        assert!(bytes.is_empty(), "{status} carried a body: {bytes:?}");
        assert!(
            length.as_ref().is_none_or(|l| l == "0"),
            "{status} announced a body length: {length:?}"
        );
    }
}

async fn empty_token_is_refused_at_deploy(app: &Router, alice: &str) {
    for auth in ["bearer", "basic", "hmac"] {
        let flow = create_flow(
            app,
            alice,
            vec![
                trigger("t", "/empty", json!({"authType": auth, "authToken": ""})),
                http_out("out", 200),
            ],
            vec![json!({"source": "t", "target": "out", "sourceHandle": "output"})],
        )
        .await;
        let (status, body) = deploy(app, alice, &flow).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{auth}: {body}");
        assert!(body.to_string().contains("authToken"), "{auth}: {body}");
    }
}

async fn root_hook_with_trailing_slash(app: &Router, alice: &str) {
    let flow = create_flow(
        app,
        alice,
        vec![
            trigger("t", "/", json!({"authType": "none"})),
            http_out("out", 201),
        ],
        vec![json!({"source": "t", "target": "out", "sourceHandle": "output"})],
    )
    .await;
    let (status, body) = deploy(app, alice, &flow).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for uri in [
        format!("/hook/u-alice/{flow}"),
        format!("/hook/u-alice/{flow}/"),
    ] {
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(&uri)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::CREATED, "{uri}");
    }
}
