# Plugin runtime

Verified: 2026-12-11. This page records current source behavior, not the proposed connector design.

## Verified current behavior

- `bins/q8run-cli/src/main.rs::cmd_plugin` installs a plugin from a local source path. Manifests requesting capabilities require `--approve`; approval pins the raw manifest and WASM bytes by SHA-256. `plugin approve` re-pins an installed update. `cmd_serve` registers built-in nodes, approved WASM plugins and their declared connector events, then starts the generic integration worker.
- With `Q8_CLUSTER_MODE=true`, `plugin install|remove|list` use the PostgreSQL `plugins` table (V19) and `cmd_serve` materializes stored artifacts, with their stored approval hashes, into a per-pod temp directory before `scan()`; changes need a pod restart ([ADR 0015](../decisions/0015-cluster-plugin-store.md), proposed).
- `PluginCapabilities.http_hosts` declares allowed HTTP hosts. `WasmSandbox::instantiate_module` creates a fresh linker and provides only `q8.http_fetch` when an approved `HostContext` is supplied; the host import applies the declared host and credential rules through strict egress. Plugin credentials are resolved from declared vault references at flow compile, removed from the config passed to `q8_configure`, and retained only in host context. Plugins receive no raw WASI networking or secret values.
- `crates/q8run-api/src/routes.rs::hook_handler` authorizes a configured hook, loads its deployed snapshot, executes it in the server process, then waits for an HTTP response. `await_flow_response` cancels the execution when its response wait times out. This is synchronous request/response behavior, not durable event ingress.
- `crates/q8run-api/src/auth.rs` implements local password/JWT authentication and optional single-provider OIDC. Identities map by `(issuer, sub)`; a verified-email collision with a local account requires an authenticated explicit link, never email-only linking. Workspace membership remains q8run's authorization source.
- `crates/q8run-storage/src/repository.rs::FlowRepository` and `WorkspaceRepository` scope flow and vault access to workspaces; API authorization checks live membership and role.

## Implemented q8run connector boundary

q8run implements connector-agnostic signed envelope-v2 event ingress, receipt/run persistence, pinned-revision execution, workspace-scoped run status, and a connector registry populated by generic connector specs and plugin manifest event declarations. Event declarations define accepted types, source kinds, and subject fields; server-side bindings determine the workspace and pinned deployment revision.

No product-specific connector or local-environment integration is currently shipped. Future local-environment integrations remain roadmap-only. See the [generic connector contract](../integration/CONNECTOR_CONTRACT.md) for the wire boundary and ingress behavior.

## Source anchors

- `bins/q8run-cli/src/main.rs::cmd_plugin`, `cmd_serve`
- `crates/q8run-api/src/integrations.rs::public_routes`, `validate_event`, `spawn_worker`, `ConnectorSpec`
- `crates/q8run-api/src/routes.rs::list_plugins`, `canvas_to_flow`, `plugin_node_config`, `import_flow`, `hook_handler`, `await_flow_response`
- `crates/q8run-core/src/egress.rs::EgressClient::new_no_redirects`
- `crates/q8run-runtime/src/registry.rs::write_approval`, `PluginRegistry::approve_installed`
- `crates/q8run-runtime/src/executor.rs::split_host_credentials`
- `crates/q8run-runtime/src/host.rs::http_fetch`, `HostContext`
- `crates/q8run-runtime/src/sandbox.rs::WasmSandbox::instantiate_module`
- `crates/q8run-runtime/src/manifest.rs::PluginCapabilities`, `ManifestCredential`, `ManifestEvent`
- `crates/q8run-api/src/auth.rs::Claims`, OIDC callback/link handlers; `crates/q8run-api/src/oidc.rs::OidcProvider::discover`, `exchange`
- `crates/q8run-storage/src/repository.rs::FlowRepository`, `WorkspaceRepository`
