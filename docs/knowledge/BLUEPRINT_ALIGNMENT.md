# Blueprint alignment

Source: "z8run Fork Master Architecture & Implementation Guide" (internal PDF blueprint). Status is the state after the blueprint-alignment stack. ADR 0020-0023 are the roles, workspace URL, auth-route and Swagger 2.0 decisions of that stack; they are proposed until accepted.

| Blueprint item | Status | Reason / anchor |
|---|---|---|
| §2.1 single replica, Recreate | implemented | ADR 0003, `deploy/helm/z8run/values.yaml` |
| §2.1 external Secret for JWT/vault/OIDC secrets | implemented | ADR 0003, `deploy/helm/z8run/templates/deployment.yaml` |
| §2.1 PVC at `/data` | implemented (ADR 0024) | `deploy/helm/z8run/templates/deployment.yaml` |
| §2.1 `oidc.issuerUrl` value | implemented (ADR 0024) | `deploy/helm/z8run/values.yaml` |
| §2.1 `config.dbUrl` plain value | kept different | the DB URL carries a password, so it lives in the Secret (ADR 0003, ADR 0016) |
| §2.1 `oidc.redirectUri` value | kept different | redirect URI is derived as `<publicBaseUrl>/auth/oidc/callback`, so it cannot drift (ADR 0003) |
| §2.2 `/api/v1/auth/config`, `/api/v1/auth/oidc/*` | implemented (ADR 0020-0023) | auth routes stack, `crates/z8run-api/src/auth.rs` |
| §2.2 OIDC state with 10-minute TTL | implemented | `start_oidc` in `crates/z8run-api/src/auth.rs` |
| §2.2 `oidc_states` table | kept different | attempts are stored in `oidc_attempts` (global table) |
| §3 workspace roles owner/admin/developer/viewer | implemented (ADR 0020-0023) | roles stack, `crates/z8run-storage` |
| §3.1 group mappings, invites, optimistic `version` | implemented | `workspace_group_mappings`, `workspace_invites`, flow `version` in migrations |
| §3.2 `u-<username>` personal workspace | implemented | created with the account in `insert_user_with_workspace`; slug rules in ADR 0006 |
| §3.2 `/hook/{workspace_slug}/{flow_id}/{path}` and `/api/v1/w/{slug}/…` | implemented (ADR 0020-0023) | workspace slug routes stack |
| §3.2 scoped vault lookup | implemented | `crates/z8run-storage/src/credential_vault.rs` |
| Workspace isolation in the database (not in the blueprint) | added | PostgreSQL row-level security, ADR 0019 |
| §3 integration bindings | kept different | owner-only management, ADR 0002 |
| §3 WASM `z8_http_request` capabilities | kept different | plugins need approval before any host I/O; host is `z8.http_fetch` (ADR 0002, `docs/knowledge/PLUGIN_RUNTIME.md`) |
| §3 MCP client node, typed inputs from `inputSchema` | implemented | `frontend/src/lib/mcpSchemaForm.ts` |
| §3 OpenAPI node | implemented (ADR 0020-0023) | Swagger 2.0 import added in the stack |
| §3/§4 Resonate `POST /promises`, `PATCH /promises/{id}` | kept different | the blueprint REST shape is obsolete; ADR 0010 follows the current API |
| §5.1 `flow_jobs` with `SKIP LOCKED`, advisory-locked cron | implemented | `crates/z8run-storage/src/postgres.rs` |
| §5.1 inline script nodes | implemented | `crates/z8run-core` built-in nodes |
| §5.2 ZEN Engine node | implemented | ADR 0012 |
| §5.2 Duckle node | kept different | no merged workspace secrets in the context, and no `/api/v1/runs` call; ADR 0018, ADR 0013 |
| §5.2 Flyte 2 node | implemented | ADR 0014, ADR 0017 |
