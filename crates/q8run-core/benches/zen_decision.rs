//! Latency of one `zen_decision` evaluation through `NodeExecutor::process`
//! (includes the worker-channel round trip). Run: `cargo bench -p q8run-core --bench zen_decision`.

use std::time::{Duration, Instant};

use q8run_core::engine::NodeExecutorFactory;
use q8run_core::message::FlowMessage;
use q8run_core::nodes::zen_decision::ZenDecisionNodeFactory;
use serde_json::json;
use uuid::Uuid;

const DECISION: &str = r#"{
  "nodes": [
    {"id":"115975ef-2f43-4e22-b553-0da6f4cc7f68","type":"inputNode","position":{"x":0,"y":0},"name":"request"},
    {"id":"138b3b11-ff46-450f-9704-3f3c712067b2","type":"expressionNode","position":{"x":1,"y":0},"name":"increment","content":{"expressions":[{"id":"rowsPlusOne","key":"rowsPlusOne","value":"rows + 1"}]}},
    {"id":"db8797b1-bcc1-4fbf-a5d8-e7d43a181d5e","type":"outputNode","position":{"x":2,"y":0},"name":"response"}
  ],
  "edges": [
    {"id":"05740fa7-3755-4756-b85e-bc1af2f6773b","sourceId":"115975ef-2f43-4e22-b553-0da6f4cc7f68","type":"edge","targetId":"138b3b11-ff46-450f-9704-3f3c712067b2"},
    {"id":"5d89c1d6-e894-4e8a-bd13-22368c2a6bc7","sourceId":"138b3b11-ff46-450f-9704-3f3c712067b2","type":"edge","targetId":"db8797b1-bcc1-4fbf-a5d8-e7d43a181d5e"}
  ]
}"#;

const WARMUP: u64 = 1_000;
const MEASURED: u64 = 10_000;

fn micros(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1e6
}

fn main() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let executor = ZenDecisionNodeFactory
            .create(json!({ "decision": DECISION }))
            .await
            .unwrap();
        let mut samples = Vec::with_capacity(MEASURED as usize);
        for i in 0..WARMUP + MEASURED {
            let message = FlowMessage::new(
                Uuid::new_v4(),
                "input",
                json!({ "rows": i }),
                Uuid::new_v4(),
            );
            let start = Instant::now();
            let output = executor.process(message).await.unwrap();
            let elapsed = start.elapsed();
            assert!(
                output.len() == 1 && output[0].source_port == "output",
                "unexpected output"
            );
            if i >= WARMUP {
                samples.push(elapsed);
            }
        }
        samples.sort();
        let at = |q: f64| micros(samples[((samples.len() - 1) as f64 * q) as usize]);
        println!(
            "zen_decision process: p50={:.0}µs p95={:.0}µs p99={:.0}µs max={:.0}µs (n={MEASURED})",
            at(0.50),
            at(0.95),
            at(0.99),
            micros(*samples.last().unwrap()),
        );
    });
}
