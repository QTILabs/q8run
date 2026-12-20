//! `/api/v1/ready` answers from the database; `/api/v1/health` stays static.

use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use serde_json::{json, Value};
use tower::ServiceExt;

use q8run_api::{build_router, state::AppState};
use q8run_storage::credential_vault::SqliteCredentialVault;
use q8run_storage::sqlite::SqliteStorage;

async fn get(pool: &sqlx::SqlitePool, uri: &str) -> (StatusCode, Value) {
    let storage = Arc::new(SqliteStorage::from_pool(pool.clone()));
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
            jwt_secret: "readiness-test-jwt-secret".to_string(),
            port: 0,
            cluster: None,
        },
    ));
    let res = build_router(state)
        .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let bytes = to_bytes(res.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn ready_follows_database_availability() {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    q8run_storage::migration::run_sqlite_migrations(&pool)
        .await
        .unwrap();

    let (status, body) = get(&pool, "/api/v1/ready").await;
    assert_eq!((status, body), (StatusCode::OK, json!({"status": "ready"})));

    pool.close().await;
    let (status, body) = get(&pool, "/api/v1/ready").await;
    assert_eq!(
        (status, body),
        (
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"status": "unavailable"})
        )
    );
    // Liveness does not depend on the database.
    assert_eq!(get(&pool, "/api/v1/health").await.0, StatusCode::OK);
}

/// Probes sit outside the per-IP API limiter: kubelet probes got 429 and the
/// pod was restarted when real traffic from the same address used the bucket up.
#[tokio::test]
async fn probes_are_not_rate_limited() {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    q8run_storage::migration::run_sqlite_migrations(&pool)
        .await
        .unwrap();
    let storage = Arc::new(SqliteStorage::from_pool(pool.clone()));
    let vault = Arc::new(SqliteCredentialVault::new(pool, "test-vault-secret"));
    let state = Arc::new(AppState::new(
        storage.clone(),
        storage.clone(),
        storage.clone(),
        storage,
        vault,
        q8run_api::state::AppStateConfig {
            jwt_secret: "readiness-test-jwt-secret".to_string(),
            port: 0,
            cluster: None,
        },
    ));
    let app = build_router(state);
    let status = |uri: &'static str| {
        let app = app.clone();
        async move {
            app.oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
                .await
                .unwrap()
                .status()
        }
    };

    // Use the API bucket up (default 100 per minute per address).
    let mut limited = false;
    for _ in 0..150 {
        limited |= status("/api/v1/info").await == StatusCode::TOO_MANY_REQUESTS;
    }
    assert!(
        limited,
        "the API limiter never answered 429; the test proves nothing"
    );

    for _ in 0..20 {
        assert_eq!(status("/api/v1/health").await, StatusCode::OK);
        assert_eq!(status("/api/v1/ready").await, StatusCode::OK);
    }
}
