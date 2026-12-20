//! The database node returns every value it can read, and fails with a clear
//! message instead of returning null for one it cannot.

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::database::DatabaseNodeFactory;
use serde_json::{json, Value};
use uuid::Uuid;

async fn run(config: Value) -> (String, Value) {
    let node = DatabaseNodeFactory.create(config).await.unwrap();
    let msg = FlowMessage::new(Uuid::nil(), "input", json!({}), Uuid::now_v7());
    let out = node.process(msg).await.unwrap().remove(0);
    (out.source_port, out.payload)
}

#[tokio::test]
async fn sqlite_returns_computed_values_and_blobs() {
    let (port, out) = run(json!({
        "dbType": "sqlite",
        "query": "SELECT (SELECT count(*) FROM (SELECT 1 UNION ALL SELECT 2)) AS n, \
                  1 + 2 AS sum, 'lit' AS word, 1 = 1 AS yes, \
                  2.5 AS ratio, x'0102' AS bytes"
    }))
    .await;
    assert_eq!(port, "results", "{out}");
    let row = &out["rows"][0];
    assert_eq!(row["n"], 2, "{row}");
    assert_eq!(row["sum"], 3, "{row}");
    assert_eq!(row["word"], "lit", "{row}");
    assert_eq!(row["yes"], 1, "{row}");
    assert_eq!(row["ratio"], 2.5, "{row}");
    assert_eq!(row["bytes"], "AQI=", "BLOBs are base64: {row}");
}

/// Needs a disposable PostgreSQL: set Q8_TEST_POSTGRES_URL to run it.
#[tokio::test]
async fn postgres_returns_numeric_date_time_bytes_and_arrays() {
    let Ok(url) = std::env::var("Q8_TEST_POSTGRES_URL") else {
        eprintln!("Q8_TEST_POSTGRES_URL is not set; skipping");
        return;
    };
    std::env::set_var("Q8_EGRESS_ALLOW", "127.0.0.1");
    let query = "SELECT 7::int2 AS small, 1.5::float4 AS f4, 0.1::float4 AS f4b, \
                 12.50::numeric(10,2) AS price, DATE '2024-03-05' AS day, \
                 TIME '10:20:30' AS at, INTERVAL '1 day 2 hours' AS span, \
                 '\\x0102'::bytea AS bytes, ARRAY[1,2,3]::int4[] AS nums, \
                 ARRAY['a','b']::text[] AS words, NULL::int4 AS nothing";
    let (port, out) =
        run(json!({"dbType": "postgres", "connectionString": url, "query": query})).await;
    assert_eq!(port, "results", "{out}");
    let row = &out["rows"][0];
    assert_eq!(row["small"], 7, "{row}");
    assert_eq!(row["f4"], 1.5, "{row}");
    assert_eq!(row["f4b"], 0.1, "{row}");
    assert_eq!(row["price"], "12.50", "{row}");
    assert_eq!(row["day"], "2024-03-05", "{row}");
    assert_eq!(row["at"], "10:20:30", "{row}");
    assert_eq!(row["span"]["days"], 1, "{row}");
    assert_eq!(row["bytes"], "AQI=", "{row}");
    assert_eq!(row["nums"], json!([1, 2, 3]), "{row}");
    assert_eq!(row["words"], json!(["a", "b"]), "{row}");
    assert_eq!(row["nothing"], Value::Null, "{row}");

    // A type the node cannot read is an error that says what to do.
    let (port, out) = run(json!({"dbType": "postgres", "connectionString": url,
                                 "query": "SELECT point(1,2) AS p"}))
    .await;
    assert_eq!(port, "error", "{out}");
    assert!(
        out["error"].as_str().unwrap().contains("cast it to text"),
        "{out}"
    );
}
