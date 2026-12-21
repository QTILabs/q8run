//! Vector Store node: in-memory vector storage with cosine similarity search.
//!
//! Provides vector storage across collections with semantic search capabilities.
//!
//! Actions:
//!   - "store": Add vectors and metadata to a collection
//!   - "search": Find similar vectors using cosine similarity
//!   - "delete": Remove a specific vector entry
//!   - "clear": Clear an entire collection
//!
//! Outputs:
//!   - "stored" port: Confirmation of stored entry
//!   - "results" port: Search results with scores
//!   - "deleted" port: Confirmation of deletion
//!   - "cleared" port: Confirmation of clear operation
//!   - "error" port: Operation errors

use crate::engine::NodeExecutor;
use crate::error::Q8Result;
use crate::message::FlowMessage;
use crate::node_factory;
use crate::utils::node_helpers::{error_output, require_one_of};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;
use tracing::info;
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct VectorEntry {
    pub id: String,
    pub embedding: Vec<f64>,
    pub text: String,
    pub metadata: serde_json::Value,
}

// Global in-memory vector store
type VectorStoreMap = std::sync::Arc<tokio::sync::RwLock<HashMap<String, Vec<VectorEntry>>>>;
static GLOBAL_STORE: OnceLock<VectorStoreMap> = OnceLock::new();

fn get_store() -> &'static VectorStoreMap {
    GLOBAL_STORE.get_or_init(|| std::sync::Arc::new(tokio::sync::RwLock::new(HashMap::new())))
}

/// Compute cosine similarity between two vectors.
fn cosine_similarity(a: &[f64], b: &[f64]) -> f64 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }

    let dot_product: f64 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
    let norm_a: f64 = a.iter().map(|x| x * x).sum::<f64>().sqrt();
    let norm_b: f64 = b.iter().map(|x| x * x).sum::<f64>().sqrt();

    if norm_a == 0.0 || norm_b == 0.0 {
        return 0.0;
    }

    dot_product / (norm_a * norm_b)
}

pub struct VectorStoreNode {
    name: String,
    /// Workspace the flow belongs to, set by the server (`__q8_workspace`).
    /// Collections are private to it: the same collection name in another
    /// workspace is a different collection.
    workspace: Option<Uuid>,
    action: String,     // "store", "search", "delete", "clear"
    collection: String, // collection name
    top_k: usize,       // for search: return top K results
    min_score: f64,     // for search: minimum similarity threshold
}

#[async_trait::async_trait]
impl NodeExecutor for VectorStoreNode {
    async fn process(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        if self.workspace.is_none() {
            return Ok(error_output(
                &msg,
                "Vector store is missing trusted workspace context",
            ));
        }
        info!(node = %self.name, action = %self.action, collection = %self.collection, "Vector store operation");

        match self.action.as_str() {
            "store" => self.store(&msg).await,
            "search" => self.search(&msg).await,
            "delete" => self.delete(&msg).await,
            "clear" => self.clear(&msg).await,
            _ => {
                let err = serde_json::json!({
                    "error": format!("Unknown action: {}", self.action)
                });
                Ok(vec![msg.derive(msg.source_node, "error", err)])
            }
        }
    }

    async fn configure(&mut self, config: serde_json::Value) -> Q8Result<()> {
        if let Some(v) = config.get("name").and_then(|v| v.as_str()) {
            self.name = v.to_string();
        }
        if let Some(v) = config.get("action").and_then(|v| v.as_str()) {
            self.action = v.to_lowercase();
        }
        self.workspace = config
            .get("__q8_workspace")
            .and_then(|v| v.as_str())
            .and_then(|v| Uuid::parse_str(v).ok());
        if let Some(v) = config.get("collection").and_then(|v| v.as_str()) {
            self.collection = v.to_string();
        }
        if let Some(v) = config.get("topK").and_then(|v| v.as_u64()) {
            self.top_k = v as usize;
        }
        if let Some(v) = config.get("minScore").and_then(|v| v.as_f64()) {
            self.min_score = v;
        }
        Ok(())
    }

    async fn validate(&self) -> Q8Result<()> {
        require_one_of(
            &self.action,
            &["store", "search", "delete", "clear"],
            "Invalid Vector Store action",
        )?;
        if self.action == "search" && self.top_k == 0 {
            return Err(crate::error::Q8Error::Internal(
                "Vector Store topK must be at least 1".to_string(),
            ));
        }
        Ok(())
    }

    fn node_type(&self) -> &str {
        "vector-store"
    }
}

/// The payload's `embedding` as numbers. Every element has to be a number: a
/// dropped element would shift the dimensions without a word.
fn parse_embedding(payload: &serde_json::Value) -> Result<Vec<f64>, String> {
    let list = payload
        .get("embedding")
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
        .ok_or_else(|| "No embedding array provided in payload".to_string())?;
    list.iter()
        .map(|x| x.as_f64())
        .collect::<Option<Vec<f64>>>()
        .ok_or_else(|| "The embedding must contain only numbers".to_string())
}

impl VectorStoreNode {
    /// Key of this node's collection in the process-wide map. `process` has
    /// already refused a node without a workspace.
    fn key(&self) -> String {
        format!(
            "{}/{}",
            self.workspace.map(|w| w.to_string()).unwrap_or_default(),
            self.collection
        )
    }

    async fn store(&self, msg: &FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        let store = get_store();

        // Extract embedding from payload
        let embedding = match parse_embedding(&msg.payload) {
            Ok(v) => v,
            Err(error) => {
                return Ok(vec![msg.derive(
                    msg.source_node,
                    "error",
                    serde_json::json!({ "error": error }),
                )])
            }
        };

        let text = msg
            .payload
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        let id = msg
            .payload
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        let metadata = msg
            .payload
            .get("metadata")
            .cloned()
            .unwrap_or(serde_json::json!({}));

        let entry = VectorEntry {
            id: id.clone(),
            embedding,
            text,
            metadata,
        };

        // Write to store
        let mut collections = store.write().await;
        let entries = collections.entry(self.key()).or_insert_with(Vec::new);
        if let Some(existing) = entries.first() {
            if existing.embedding.len() != entry.embedding.len() {
                let err = serde_json::json!({
                    "error": format!(
                        "Embedding has {} dimensions but collection '{}' holds {}",
                        entry.embedding.len(), self.collection, existing.embedding.len()
                    )
                });
                return Ok(vec![msg.derive(msg.source_node, "error", err)]);
            }
        }
        // The same id replaces its entry: a second store of one id is an update.
        match entries.iter_mut().find(|e| e.id == entry.id) {
            Some(existing) => *existing = entry,
            None => entries.push(entry),
        }

        let total_entries = collections.get(&self.key()).map(|c| c.len()).unwrap_or(0);

        info!(
            node = %self.name,
            id = %id,
            collection = %self.collection,
            total_entries = total_entries,
            "Vector stored"
        );

        let payload = serde_json::json!({
            "id": id,
            "collection": self.collection,
            "total_entries": total_entries,
        });

        Ok(vec![msg.derive(msg.source_node, "stored", payload)])
    }

    async fn search(&self, msg: &FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        let store = get_store();

        // Extract query embedding
        let query_embedding = match parse_embedding(&msg.payload) {
            Ok(v) => v,
            Err(error) => {
                return Ok(vec![msg.derive(
                    msg.source_node,
                    "error",
                    serde_json::json!({ "error": error }),
                )])
            }
        };

        let collections = store.read().await;
        let entries = collections.get(&self.key()).cloned().unwrap_or_default();

        if let Some(first) = entries.first() {
            if first.embedding.len() != query_embedding.len() {
                let err = serde_json::json!({
                    "error": format!(
                        "Query has {} dimensions but collection '{}' holds {}",
                        query_embedding.len(), self.collection, first.embedding.len()
                    )
                });
                return Ok(vec![msg.derive(msg.source_node, "error", err)]);
            }
        }

        if entries.is_empty() {
            let payload = serde_json::json!({
                "results": [],
                "query_dimensions": query_embedding.len(),
                "collection": self.collection,
            });
            return Ok(vec![msg.derive(msg.source_node, "results", payload)]);
        }

        // Compute similarities
        let mut scored_results: Vec<(String, String, f64, serde_json::Value)> = entries
            .iter()
            .map(|entry| {
                let score = cosine_similarity(&query_embedding, &entry.embedding);
                (
                    entry.id.clone(),
                    entry.text.clone(),
                    score,
                    entry.metadata.clone(),
                )
            })
            .filter(|(_, _, score, _)| *score >= self.min_score)
            .collect();

        // Sort by score descending
        scored_results.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));

        // Take top K
        let top_results: Vec<serde_json::Value> = scored_results
            .iter()
            .take(self.top_k)
            .map(|(id, text, score, metadata)| {
                serde_json::json!({
                    "id": id,
                    "text": text,
                    "score": score,
                    "metadata": metadata,
                })
            })
            .collect();

        info!(
            node = %self.name,
            collection = %self.collection,
            results = top_results.len(),
            "Search completed"
        );

        let payload = serde_json::json!({
            "results": top_results,
            "query_dimensions": query_embedding.len(),
            "collection": self.collection,
        });

        Ok(vec![msg.derive(msg.source_node, "results", payload)])
    }

    async fn delete(&self, msg: &FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        let store = get_store();

        let id = msg.payload.get("id").and_then(|v| v.as_str()).unwrap_or("");

        if id.is_empty() {
            let err = serde_json::json!({
                "error": "No id provided for deletion"
            });
            return Ok(vec![msg.derive(msg.source_node, "error", err)]);
        }

        let mut collections = store.write().await;
        let mut deleted = false;

        if let Some(entries) = collections.get_mut(&self.key()) {
            let initial_len = entries.len();
            entries.retain(|e| e.id != id);
            deleted = entries.len() < initial_len;
        }

        info!(
            node = %self.name,
            id = %id,
            collection = %self.collection,
            deleted = deleted,
            "Vector deleted"
        );

        let payload = serde_json::json!({
            "id": id,
            "collection": self.collection,
            "deleted": deleted,
        });

        Ok(vec![msg.derive(msg.source_node, "deleted", payload)])
    }

    async fn clear(&self, msg: &FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        let store = get_store();
        let mut collections = store.write().await;

        let count = collections
            .remove(&self.key())
            .map(|c| c.len())
            .unwrap_or(0);

        info!(
            node = %self.name,
            collection = %self.collection,
            entries_cleared = count,
            "Collection cleared"
        );

        let payload = serde_json::json!({
            "collection": self.collection,
            "entries_cleared": count,
        });

        Ok(vec![msg.derive(msg.source_node, "cleared", payload)])
    }
}

node_factory!(VectorStoreNodeFactory, VectorStoreNode, "vector-store", {
    name: "VectorStore".to_string(),
    workspace: None,
    action: "search".to_string(),
    collection: "default".to_string(),
    top_k: 5,
    min_score: 0.0
});

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::NodeExecutorFactory;
    use serde_json::json;

    async fn node(workspace: Option<Uuid>, action: &str) -> Box<dyn NodeExecutor> {
        let mut config = json!({"action": action, "collection": "shared-name", "minScore": -1.0});
        if let Some(w) = workspace {
            config["__q8_workspace"] = json!(w.to_string());
        }
        VectorStoreNodeFactory.create(config).await.unwrap()
    }

    async fn run(
        node: &dyn NodeExecutor,
        payload: serde_json::Value,
    ) -> (String, serde_json::Value) {
        let msg = FlowMessage::new(Uuid::nil(), "input", payload, Uuid::now_v7());
        let out = node.process(msg).await.unwrap().remove(0);
        (out.source_port, out.payload)
    }

    #[tokio::test]
    async fn ids_are_updated_dimensions_checked_and_top_k_validated() {
        let ws = Some(Uuid::now_v7());
        let store = node(ws, "store").await;
        let (_, first) = run(
            store.as_ref(),
            json!({"embedding": [1.0, 0.0], "text": "one", "id": "dup"}),
        )
        .await;
        assert_eq!(first["total_entries"], 1);
        // The same id replaces its entry instead of adding a second one.
        let (port, again) = run(
            store.as_ref(),
            json!({"embedding": [0.0, 1.0], "text": "two", "id": "dup"}),
        )
        .await;
        assert_eq!(port, "stored");
        assert_eq!(again["total_entries"], 1, "{again}");

        // Another length cannot join the collection, nor be searched against it.
        let (port, error) = run(
            store.as_ref(),
            json!({"embedding": [1.0, 0.0, 0.0], "id": "x"}),
        )
        .await;
        assert_eq!(port, "error", "{error}");
        assert!(error["error"].as_str().unwrap().contains("dimensions"));
        let (port, _) = run(
            node(ws, "search").await.as_ref(),
            json!({"embedding": [1.0]}),
        )
        .await;
        assert_eq!(port, "error");

        // An element that is not a number is refused, not dropped.
        let (port, error) = run(store.as_ref(), json!({"embedding": [1.0, "x"], "id": "y"})).await;
        assert_eq!(port, "error", "{error}");

        let zero = VectorStoreNodeFactory
            .create(json!({"action": "search", "topK": 0}))
            .await
            .unwrap();
        assert!(zero.validate().await.is_err());
    }

    #[tokio::test]
    async fn a_collection_is_private_to_its_workspace() {
        let (a, b) = (Uuid::now_v7(), Uuid::now_v7());
        let (_, stored) = run(
            node(Some(a), "store").await.as_ref(),
            json!({"embedding": [1.0, 0.0], "text": "workspace A secret", "id": "s1"}),
        )
        .await;
        assert_eq!(stored["total_entries"], 1);

        // Same collection name, other workspace: nothing to see, nothing to delete.
        let (port, found) = run(
            node(Some(b), "search").await.as_ref(),
            json!({"embedding": [1.0, 0.0]}),
        )
        .await;
        assert_eq!(port, "results");
        assert_eq!(found["results"], json!([]), "{found}");
        let (_, deleted) = run(node(Some(b), "delete").await.as_ref(), json!({"id": "s1"})).await;
        assert_eq!(deleted["deleted"], false);
        let (_, cleared) = run(node(Some(b), "clear").await.as_ref(), json!({})).await;
        assert_eq!(cleared["entries_cleared"], 0);

        // The owner still has it.
        let (_, own) = run(
            node(Some(a), "search").await.as_ref(),
            json!({"embedding": [1.0, 0.0]}),
        )
        .await;
        assert_eq!(own["results"][0]["text"], "workspace A secret");
    }

    #[tokio::test]
    async fn without_a_trusted_workspace_the_node_answers_on_its_error_port() {
        let (port, payload) = run(
            node(None, "search").await.as_ref(),
            json!({"embedding": [1.0]}),
        )
        .await;
        assert_eq!(port, "error");
        assert!(payload["error"].as_str().unwrap().contains("workspace"));
    }
}
