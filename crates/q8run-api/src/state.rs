//! Application shared state.

use q8run_core::engine::FlowEngine;
use q8run_core::nodes::http_out::{self, WebhookResponders};
use q8run_storage::credential_vault::CredentialVault;
use q8run_storage::repository::{
    ExecutionRepository, FlowRepository, UserRepository, WorkspaceRepository,
};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};

/// Global application state, shared between handlers.
pub struct AppState {
    /// Flow engine.
    pub engine: FlowEngine,
    /// Storage backend (SQLite or PostgreSQL).
    pub storage: Arc<dyn FlowRepository>,
    /// User storage backend for authentication.
    pub user_storage: Arc<dyn UserRepository>,
    /// Workspace membership storage (tenant boundary).
    pub workspaces: Arc<dyn WorkspaceRepository>,
    /// Execution-history storage (records flow runs).
    pub executions: Arc<dyn ExecutionRepository>,
    /// Credential vault for storing encrypted secrets.
    pub vault: Arc<dyn CredentialVault>,
    /// Workspace-scoped Resonate HTTP and promise-binding gateway.
    pub(crate) resonate_gateway: Arc<crate::resonate::ApiResonateGateway>,
    /// API-owned durable Flyte 2 run gateway.
    pub(crate) flyte2_gateway: Arc<crate::flyte2::ApiFlyte2Gateway>,
    /// Encryption key for durable execution checkpoints, derived from the persistent JWT secret.
    pub(crate) checkpoint_crypto: q8run_storage::credential_vault::VaultCrypto,
    /// Workspace vault and Kubernetes gateway for isolated script Jobs.
    pub(crate) script_gateway: Arc<crate::script_jobs::ApiScriptGateway>,
    /// Secret for signing JWT tokens.
    pub jwt_secret: String,
    /// Server port.
    pub port: u16,
    /// Optional OIDC provider, fully validated and discovered before startup.
    pub oidc: Option<Arc<crate::oidc::OidcProvider>>,
    /// Per-process, advisory editor presence. It is never an authorization source.
    pub(crate) presence: crate::presence::PresenceHub,
    /// Shared PostgreSQL coordination, absent for single-process SQLite.
    pub(crate) cluster: Option<Arc<crate::cluster::PgClusterCoordinator>>,
    /// Local plus cross-pod engine events delivered to WebSocket connections.
    pub(crate) events: broadcast::Sender<serde_json::Value>,
    /// Hook response channels keyed by trace_id.
    pub webhook_responders: WebhookResponders,
    /// Body, concurrency and time limits for public hooks (A-06).
    pub hook_limits: crate::hook_limits::HookLimits,
    /// WASM plugins registered with the engine, listed in the editor.
    plugin_nodes: std::sync::RwLock<Vec<q8run_runtime::PluginManifest>>,
    /// Built-in and approved plugin connectors available to ingress and binding routes.
    connectors: std::sync::RwLock<Vec<crate::integrations::ConnectorSpec>>,
}

pub struct AppStateConfig {
    pub jwt_secret: String,
    pub port: u16,
    pub cluster: Option<Arc<crate::cluster::PgClusterCoordinator>>,
}

impl AppState {
    pub fn new(
        storage: Arc<dyn FlowRepository>,
        user_storage: Arc<dyn UserRepository>,
        workspaces: Arc<dyn WorkspaceRepository>,
        executions: Arc<dyn ExecutionRepository>,
        vault: Arc<dyn CredentialVault>,
        config: AppStateConfig,
    ) -> Self {
        let AppStateConfig {
            jwt_secret,
            port,
            cluster,
        } = config;
        let resonate_gateway = Arc::new(crate::resonate::ApiResonateGateway::new(
            Arc::clone(&storage),
            Arc::clone(&vault),
        ));
        let script_gateway = Arc::new(crate::script_jobs::ApiScriptGateway::from_env(Arc::clone(
            &vault,
        )));
        let flyte2_gateway = Arc::new(crate::flyte2::ApiFlyte2Gateway::new(
            Arc::clone(&storage),
            Arc::clone(&vault),
        ));
        let checkpoint_crypto =
            q8run_storage::credential_vault::VaultCrypto::from_secret(&jwt_secret);
        let responders: WebhookResponders = Arc::new(RwLock::new(HashMap::new()));
        http_out::init_webhook_responders(Arc::clone(&responders));

        let engine = FlowEngine::new();
        let instance_id = cluster
            .as_ref()
            .map(|cluster| cluster.instance_id())
            .unwrap_or_else(uuid::Uuid::now_v7);
        let presence = crate::presence::PresenceHub::new();
        let (events, _) = broadcast::channel(1024);

        crate::execution_recorder::spawn(
            engine.subscribe_events(),
            Arc::clone(&executions),
            instance_id,
            events.clone(),
            cluster.clone(),
        );

        if cluster.is_some() {
            crate::execution_recorder::spawn_stale_reaper(Arc::clone(&executions));
        }
        crate::event_fanout::spawn(
            engine.subscribe_events(),
            events.clone(),
            presence.publisher(),
            cluster.clone(),
            instance_id,
        );

        Self {
            engine,
            storage,
            workspaces,
            user_storage,
            executions,
            vault,
            resonate_gateway,
            flyte2_gateway,
            checkpoint_crypto,
            script_gateway,
            jwt_secret,
            port,
            oidc: None,
            presence,
            cluster,
            events,
            webhook_responders: responders,
            hook_limits: crate::hook_limits::HookLimits::from_env(),
            connectors: std::sync::RwLock::new(Vec::new()),
            plugin_nodes: std::sync::RwLock::new(Vec::new()),
        }
    }

    /// Registers the stateful Resonate executor after built-in nodes.
    pub async fn register_resonate_node(&self) {
        let gateway: Arc<dyn q8run_core::resonate::ResonateGateway> =
            Arc::clone(&self.resonate_gateway) as Arc<dyn q8run_core::resonate::ResonateGateway>;
        self.engine
            .register_node_type(Arc::new(
                q8run_core::nodes::resonate::ResonateNodeFactory::new(gateway),
            ))
            .await;
    }

    /// Registers the stateful Flyte 2 executor after built-in nodes.
    pub async fn register_flyte2_node(&self) {
        let gateway: Arc<dyn q8run_core::flyte2::Flyte2Gateway> =
            Arc::clone(&self.flyte2_gateway) as Arc<dyn q8run_core::flyte2::Flyte2Gateway>;
        self.engine
            .register_node_type(Arc::new(q8run_core::nodes::flyte2::Flyte2NodeFactory::new(
                gateway,
            )))
            .await;
    }

    /// Registers the stateful isolated script executor after built-in nodes.
    pub async fn register_script_node(&self) {
        let gateway: Arc<dyn q8run_core::script::ScriptGateway> =
            Arc::clone(&self.script_gateway) as Arc<dyn q8run_core::script::ScriptGateway>;
        self.engine
            .register_node_type(Arc::new(q8run_core::nodes::script::ScriptNodeFactory::new(
                gateway,
            )))
            .await;
    }

    /// Enables the configured OIDC provider.
    pub fn with_oidc(mut self, provider: Arc<crate::oidc::OidcProvider>) -> Self {
        self.oidc = Some(provider);
        self
    }

    /// Records the plugins registered with the engine at startup.
    pub fn set_plugin_nodes(&self, plugins: Vec<q8run_runtime::PluginManifest>) {
        *self.plugin_nodes.write().unwrap_or_else(|e| e.into_inner()) = plugins;
    }

    /// Plugins registered with the engine.
    pub fn plugin_nodes(&self) -> Vec<q8run_runtime::PluginManifest> {
        self.plugin_nodes
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
    /// Returns a registered connector spec by ID.
    pub fn connector(&self, id: &str) -> Option<crate::integrations::ConnectorSpec> {
        self.connectors
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .iter()
            .find(|connector| connector.id == id)
            .cloned()
    }

    /// Adds connector specs declared by successfully registered plugins.
    pub fn add_plugin_connectors(&self, plugins: &[q8run_runtime::PluginManifest]) {
        let mut connectors = self
            .connectors
            .write()
            .unwrap_or_else(|error| error.into_inner());
        for manifest in plugins
            .iter()
            .filter(|manifest| !manifest.events.is_empty())
        {
            if connectors
                .iter()
                .any(|connector| connector.id == manifest.name)
            {
                tracing::warn!(
                    connector = %manifest.name,
                    "Plugin connector conflicts with an existing connector; skipped"
                );
                continue;
            }
            connectors.push(crate::integrations::ConnectorSpec {
                id: manifest.name.clone(),
                event_types: manifest.events.clone(),
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use q8run_core::flow::Flow;
    use q8run_core::node::{Node, PortType};
    use q8run_storage::credential_vault::SqliteCredentialVault;
    use q8run_storage::repository::{
        personal_workspace_id, FlowRepository, UserRecord, UserRepository,
    };
    use q8run_storage::sqlite::SqliteStorage;
    use std::time::Duration;
    use tokio::time::timeout;
    use uuid::Uuid;

    async fn next_execution_changed(
        events: &mut broadcast::Receiver<serde_json::Value>,
    ) -> serde_json::Value {
        timeout(Duration::from_secs(5), async {
            loop {
                let event = events
                    .recv()
                    .await
                    .expect("application event stream remains open");
                if event["type"] == "execution_changed" {
                    return event;
                }
            }
        })
        .await
        .expect("execution history change is published")
    }

    #[tokio::test]
    async fn execution_changed_notifications_follow_history_writes() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        let storage = Arc::new(SqliteStorage::from_pool(pool.clone()));
        storage.migrate().await.unwrap();
        let key = Uuid::now_v7().to_string();
        let vault = Arc::new(SqliteCredentialVault::new(pool, &key));
        let owner_id = Uuid::now_v7();
        storage
            .create_user(&UserRecord {
                id: owner_id,
                email: format!("{owner_id}@example.test"),
                username: format!("user-{}", owner_id.simple()),
                password_hash: "unused".into(),
                roles: vec!["user".into()],
                created_at: Utc::now(),
                updated_at: Utc::now(),
            })
            .await
            .unwrap();

        let workspace_id = personal_workspace_id(owner_id);
        let mut flow = Flow::new("history notification timing");
        flow.nodes.push(
            Node::new("Delay", "delay")
                .with_input("input", PortType::Any)
                .with_output("output", PortType::Any)
                .with_config(serde_json::json!({ "delayMs": 500 })),
        );
        storage
            .save_flow_in_workspace(workspace_id, &flow, Some(owner_id))
            .await
            .unwrap();

        let state = AppState::new(
            storage.clone(),
            storage.clone(),
            storage.clone(),
            storage,
            vault,
            AppStateConfig {
                jwt_secret: key,
                port: 0,
                cluster: None,
            },
        );
        q8run_core::nodes::register_builtin_nodes(&state.engine).await;
        let mut notifications = state.events.subscribe();
        let trace_id = state.engine.execute(flow.clone()).await.unwrap();

        let started = next_execution_changed(&mut notifications).await;
        assert_eq!(started["flow_id"], flow.id.to_string());
        assert_eq!(started["trace_id"], trace_id.to_string());
        let history = state
            .executions
            .get_history_in_workspace(workspace_id, flow.id, 10)
            .await
            .unwrap();
        assert_eq!(history[0].trace_id, trace_id);
        assert_eq!(history[0].status, "running");

        let completed = next_execution_changed(&mut notifications).await;
        assert_eq!(completed["flow_id"], flow.id.to_string());
        assert_eq!(completed["trace_id"], trace_id.to_string());
        let history = state
            .executions
            .get_history_in_workspace(workspace_id, flow.id, 10)
            .await
            .unwrap();
        assert_eq!(history[0].trace_id, trace_id);
        assert_eq!(history[0].status, "completed");
        assert!(history[0].completed_at.is_some());
    }
}
