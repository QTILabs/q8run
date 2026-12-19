use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use serde_json::{json, Value};
use uuid::Uuid;
use q8run_api::flyte2::ApiFlyte2Gateway;
use q8run_core::egress::{EgressClient, EgressPolicy};
use q8run_core::flow::Flow;
use q8run_core::flyte2::{Flyte2CreateRequest, Flyte2Gateway, FlyteRunOutcome};
use q8run_storage::credential_vault::{CredentialVault, SqliteCredentialVault};
use q8run_storage::repository::{
    personal_workspace_id, FlowRepository, FlyteRunState, FlyteRunUpdate, NewFlyteRun, UserRecord,
    UserRepository,
};
use q8run_storage::sqlite::SqliteStorage;

#[derive(Clone)]
struct FakeFlyte {
    create_status: StatusCode,
    abort_status: StatusCode,
    create_calls: Arc<AtomicUsize>,
    detail_calls: Arc<AtomicUsize>,
    requests: Arc<Mutex<Vec<(String, Value, String)>>>,
}

impl FakeFlyte {
    fn new(create_status: StatusCode) -> Self {
        Self {
            create_status,
            abort_status: StatusCode::OK,
            create_calls: Arc::new(AtomicUsize::new(0)),
            detail_calls: Arc::new(AtomicUsize::new(0)),
            requests: Arc::new(Mutex::new(Vec::new())),
        }
    }

    fn record(&self, path: &str, headers: &HeaderMap, body: Value) {
        let authorization = headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_string();
        self.requests
            .lock()
            .unwrap()
            .push((path.to_string(), body, authorization));
    }
}

async fn create_run(
    State(fake): State<FakeFlyte>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
    fake.create_calls.fetch_add(1, Ordering::Relaxed);
    fake.record("CreateRun", &headers, body);
    let response = if fake.create_status.is_success() {
        json!({"run":{"action":{"status":{"phase":"ACTION_PHASE_QUEUED"}}}})
    } else {
        json!({"error":"unknown CreateRun outcome"})
    };
    (fake.create_status, Json(response))
}

async fn get_run_details(
    State(fake): State<FakeFlyte>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Json<Value> {
    fake.detail_calls.fetch_add(1, Ordering::Relaxed);
    fake.record("GetRunDetails", &headers, body);
    Json(json!({
        "details": {
            "action": {
                "status": {"phase":"ACTION_PHASE_RUNNING"},
                "attempts": [{"outputs":{"outputUri":"s3://flyte-output/result"}}]
            }
        }
    }))
}

async fn abort_run(
    State(fake): State<FakeFlyte>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
    fake.record("AbortRun", &headers, body);
    (fake.abort_status, Json(json!({})))
}

async fn setup() -> (
    Arc<SqliteStorage>,
    Arc<SqliteCredentialVault>,
    Uuid,
    Flow,
    Uuid,
) {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    let storage = Arc::new(SqliteStorage::from_pool(pool.clone()));
    storage.migrate().await.unwrap();
    let vault = Arc::new(SqliteCredentialVault::new(pool, "flyte-test-vault-key"));
    let owner_id = create_user(&storage).await;
    let workspace_id = personal_workspace_id(owner_id);
    let flow = Flow::new("Flyte gateway test");
    storage
        .save_flow_in_workspace(workspace_id, &flow, Some(owner_id))
        .await
        .unwrap();
    vault
        .store_in_workspace(
            workspace_id,
            "flyte-token",
            "test-flyte-token",
            Some(owner_id),
        )
        .await
        .unwrap();
    let other_workspace_id = personal_workspace_id(create_user(&storage).await);
    (storage, vault, workspace_id, flow, other_workspace_id)
}

async fn create_user(storage: &SqliteStorage) -> Uuid {
    let id = Uuid::now_v7();
    storage
        .create_user(&UserRecord {
            id,
            email: format!("{id}@example.test"),
            username: format!("user-{}", id.simple()),
            password_hash: "unused".into(),
            roles: vec!["user".into()],
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
        })
        .await
        .unwrap();
    id
}

async fn start_fake_flyte(fake: FakeFlyte) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let app = Router::new()
        .route("/flyteidl2.workflow.RunService/CreateRun", post(create_run))
        .route(
            "/flyteidl2.workflow.RunService/GetRunDetails",
            post(get_run_details),
        )
        .route("/flyteidl2.workflow.RunService/AbortRun", post(abort_run))
        .with_state(fake);
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (format!("http://{address}"), server)
}

fn request(server_url: String, inputs: Value) -> Flyte2CreateRequest {
    Flyte2CreateRequest {
        server_url,
        bearer_token_ref: "vault:flyte-token".into(),
        org: "acme".into(),
        project: "analytics".into(),
        domain: "development".into(),
        task_name: "summarize".into(),
        task_version: "v3".into(),
        inputs,
        poll_seconds: 5,
        max_wait_hours: 24,
    }
}

#[tokio::test]
async fn create_run_is_idempotent_and_workspace_scoped() {
    let (storage, vault, workspace_id, flow, other_workspace_id) = setup().await;
    let fake = FakeFlyte::new(StatusCode::OK);
    let (server_url, server) = start_fake_flyte(fake.clone()).await;
    let gateway = ApiFlyte2Gateway::with_client(
        storage.clone(),
        vault,
        Arc::new(EgressClient::new_no_redirects(EgressPolicy::permissive())),
    );
    let trace_id = Uuid::now_v7();
    let node_id = Uuid::now_v7();
    let create_request = request(server_url, json!({"count": 7, "name": "daily"}));

    let first = gateway
        .create_run(
            workspace_id,
            flow.id,
            trace_id,
            node_id,
            create_request.clone(),
        )
        .await
        .unwrap();
    let repeat = gateway
        .create_run(
            workspace_id,
            flow.id,
            trace_id,
            node_id,
            create_request.clone(),
        )
        .await
        .unwrap();
    assert_eq!(first.outcome, FlyteRunOutcome::Pending);
    assert_eq!(first.run_id, repeat.run_id);
    assert_eq!(fake.create_calls.load(Ordering::Relaxed), 1);
    assert_eq!(fake.detail_calls.load(Ordering::Relaxed), 2);

    let changed = request(
        create_request.server_url.clone(),
        json!({"count": 8, "name": "daily"}),
    );
    assert!(gateway
        .create_run(workspace_id, flow.id, trace_id, node_id, changed)
        .await
        .is_err());
    assert!(gateway
        .get_run_details(other_workspace_id, &first.run_id)
        .await
        .is_err());
    assert_eq!(fake.create_calls.load(Ordering::Relaxed), 1);
    assert_eq!(fake.detail_calls.load(Ordering::Relaxed), 2);

    let recorded = fake.requests.lock().unwrap();
    assert_eq!(recorded.len(), 3);
    assert!(recorded
        .iter()
        .all(|(_, _, authorization)| authorization == "Bearer test-flyte-token"));
    let create = recorded
        .iter()
        .find(|(path, _, _)| path == "CreateRun")
        .unwrap();
    assert_eq!(create.1["runId"]["name"], first.run_id);
    assert_eq!(create.1["taskId"]["name"], "summarize");
    assert!(create.1["inputs"]["literals"]
        .as_array()
        .unwrap()
        .iter()
        .any(|literal| literal["name"] == "count"
            && literal["value"]["scalar"]["primitive"]["integerValue"] == "7"));
    drop(recorded);
    server.abort();
}

#[tokio::test]
async fn ambiguous_create_run_is_reconciled_without_resubmission() {
    let (storage, vault, workspace_id, flow, _) = setup().await;
    let fake = FakeFlyte::new(StatusCode::INTERNAL_SERVER_ERROR);
    let (server_url, server) = start_fake_flyte(fake.clone()).await;
    let gateway = ApiFlyte2Gateway::with_client(
        storage,
        vault,
        Arc::new(EgressClient::new_no_redirects(EgressPolicy::permissive())),
    );
    let trace_id = Uuid::now_v7();
    let node_id = Uuid::now_v7();
    let create_request = request(server_url, json!({"count": 7}));

    let unknown = gateway
        .create_run(
            workspace_id,
            flow.id,
            trace_id,
            node_id,
            create_request.clone(),
        )
        .await
        .unwrap();
    assert_eq!(unknown.outcome, FlyteRunOutcome::Indeterminate);
    let reconciled = gateway
        .create_run(workspace_id, flow.id, trace_id, node_id, create_request)
        .await
        .unwrap();
    assert_eq!(reconciled.outcome, FlyteRunOutcome::Pending);
    assert_eq!(fake.create_calls.load(Ordering::Relaxed), 1);
    assert_eq!(fake.detail_calls.load(Ordering::Relaxed), 1);
    server.abort();
}

fn new_run(workspace_id: Uuid, flow_id: Uuid, run_id: &str, server_url: &str) -> NewFlyteRun {
    NewFlyteRun {
        workspace_id,
        flow_id,
        trace_id: Uuid::now_v7(),
        node_id: Uuid::now_v7(),
        run_id: run_id.into(),
        server_url: server_url.into(),
        vault_key: "flyte-token".into(),
        org: "acme".into(),
        project: "analytics".into(),
        domain: "development".into(),
        task_name: "summarize".into(),
        task_version: "v3".into(),
        input_hash: "hash".into(),
        poll_seconds: 5,
        max_wait_at: chrono::Utc::now() + chrono::Duration::hours(1),
        created_at: chrono::Utc::now(),
    }
}

#[tokio::test]
async fn abort_run_posts_the_run_identity_and_stays_workspace_scoped() {
    let (storage, vault, workspace_id, flow, other_workspace_id) = setup().await;
    let fake = FakeFlyte::new(StatusCode::OK);
    let (server_url, server) = start_fake_flyte(fake.clone()).await;
    let gateway = ApiFlyte2Gateway::with_client(
        storage.clone(),
        vault,
        Arc::new(EgressClient::new_no_redirects(EgressPolicy::permissive())),
    );
    storage
        .begin_flyte_run(new_run(workspace_id, flow.id, "q8-abort", &server_url))
        .await
        .unwrap();

    gateway
        .abort_run(workspace_id, "q8-abort", "because")
        .await
        .unwrap();
    let requests = fake.requests.lock().unwrap().clone();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].0, "AbortRun");
    assert_eq!(requests[0].2, "Bearer test-flyte-token");
    assert_eq!(
        requests[0].1,
        json!({"runId":{"org":"acme","project":"analytics","domain":"development","name":"q8-abort"},"reason":"because"})
    );

    assert!(gateway
        .abort_run(other_workspace_id, "q8-abort", "because")
        .await
        .is_err());
    assert_eq!(
        fake.requests.lock().unwrap().len(),
        1,
        "no request for another workspace"
    );
    server.abort();
}

#[tokio::test]
async fn stopping_a_flow_aborts_its_active_flyte_runs_best_effort() {
    for (name, value) in [
        ("Q8_EGRESS_ALLOW", "127.0.0.1"),
        ("Q8_RATE_LIMIT_API", "0"),
        ("Q8_RATE_LIMIT_AUTH", "0"),
        ("Q8_RATE_LIMIT_HOOK", "0"),
    ] {
        std::env::set_var(name, value);
    }
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    let storage = Arc::new(SqliteStorage::from_pool(pool.clone()));
    storage.migrate().await.unwrap();
    let vault = Arc::new(SqliteCredentialVault::new(pool, "test-vault-secret"));
    let state = Arc::new(q8run_api::state::AppState::new(
        storage.clone(),
        storage.clone(),
        storage.clone(),
        storage.clone(),
        vault.clone(),
        q8run_api::state::AppStateConfig {
            jwt_secret: "flyte-stop-test-jwt-secret".into(),
            port: 0,
            cluster: None,
        },
    ));
    let app = q8run_api::build_router(state);

    let register = tower::ServiceExt::oneshot(
        app.clone(),
        axum::http::Request::builder()
            .method("POST")
            .uri("/api/v1/auth/register")
            .header("content-type", "application/json")
            .body(axum::body::Body::from(
                json!({"email":"stop@example.com","username":"stopper","password":"password123"})
                    .to_string(),
            ))
            .unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(register.status(), StatusCode::OK);
    let token = register
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .and_then(|c| c.split(';').next())
        .and_then(|kv| kv.strip_prefix("q8_session="))
        .unwrap()
        .to_string();
    let body: Value = serde_json::from_slice(
        &axum::body::to_bytes(register.into_body(), 1 << 20)
            .await
            .unwrap(),
    )
    .unwrap();
    let user_id: Uuid = body["user"]["id"].as_str().unwrap().parse().unwrap();
    let workspace_id = personal_workspace_id(user_id);
    vault
        .store_in_workspace(
            workspace_id,
            "flyte-token",
            "test-flyte-token",
            Some(user_id),
        )
        .await
        .unwrap();

    for (abort_status, expected) in [
        (StatusCode::OK, FlyteRunState::Aborted),
        (StatusCode::INTERNAL_SERVER_ERROR, FlyteRunState::Running),
    ] {
        let mut fake = FakeFlyte::new(StatusCode::OK);
        fake.abort_status = abort_status;
        let (server_url, server) = start_fake_flyte(fake.clone()).await;
        let flow = Flow::new("stop aborts flyte");
        storage
            .save_flow_in_workspace(workspace_id, &flow, Some(user_id))
            .await
            .unwrap();
        let run_id = format!("q8-stop-{}", abort_status.as_u16());
        let run = new_run(workspace_id, flow.id, &run_id, &server_url);
        let (trace_id, node_id) = (run.trace_id, run.node_id);
        storage.begin_flyte_run(run).await.unwrap();
        storage
            .update_flyte_run(FlyteRunUpdate {
                workspace_id,
                flow_id: flow.id,
                trace_id,
                node_id,
                status: FlyteRunState::Running,
                phase: "ACTION_PHASE_RUNNING",
                output_uri: None,
            })
            .await
            .unwrap();
        assert_eq!(
            storage
                .active_flyte_runs_in_flow(workspace_id, flow.id)
                .await
                .unwrap()
                .len(),
            1
        );

        let stop = tower::ServiceExt::oneshot(
            app.clone(),
            axum::http::Request::builder()
                .method("POST")
                .uri(format!("/api/v1/w/u-stopper/flows/{}/stop", flow.id))
                .header("authorization", format!("Bearer {token}"))
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
        assert_eq!(stop.status(), StatusCode::OK);
        let aborts: Vec<_> = fake
            .requests
            .lock()
            .unwrap()
            .iter()
            .filter(|request| request.0 == "AbortRun")
            .cloned()
            .collect();
        assert_eq!(aborts.len(), 1);
        assert_eq!(aborts[0].1["runId"]["name"], run_id.as_str());
        let record = storage
            .flyte_run_in_workspace(workspace_id, &run_id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(record.status, expected);
        server.abort();
    }
}
