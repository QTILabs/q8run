//! Process-wide stores for nodes that remember things between runs.
//!
//! Node instances are rebuilt for every run, so state kept in a node field is
//! gone by the next one. A store is shared per (workspace, flow), both taken from
//! the server-side binding (`__q8_workspace`, `__q8_flow`) and never from the
//! message, so one workspace cannot see another's data. It lives in the memory
//! of the process: a restart clears it.

use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use tokio::sync::RwLock;
use uuid::Uuid;

/// What a node keeps: items by key.
pub type Store<T> = Arc<RwLock<HashMap<String, T>>>;

/// The (workspace, flow) a node runs for, from its trusted config keys.
pub fn scope_from_config(config: &Value) -> Option<(Uuid, Uuid)> {
    let id = |key: &str| {
        config
            .get(key)
            .and_then(Value::as_str)
            .and_then(|v| Uuid::parse_str(v).ok())
    };
    Some((id("__q8_workspace")?, id("__q8_flow")?))
}

/// (workspace, flow)
type Scope = (Uuid, Uuid);

/// One registry per kind of data; declare it as a `static`.
pub struct ScopedStores<T> {
    stores: LazyLock<Mutex<HashMap<Scope, Store<T>>>>,
}

impl<T> ScopedStores<T> {
    pub const fn new() -> Self {
        Self {
            stores: LazyLock::new(|| Mutex::new(HashMap::new())),
        }
    }

    /// The store of a (workspace, flow), created on first use.
    pub fn get(&self, scope: (Uuid, Uuid)) -> Store<T> {
        let mut stores = self.stores.lock().unwrap_or_else(|e| e.into_inner());
        Arc::clone(stores.entry(scope).or_default())
    }
}

impl<T> Default for ScopedStores<T> {
    fn default() -> Self {
        Self::new()
    }
}
