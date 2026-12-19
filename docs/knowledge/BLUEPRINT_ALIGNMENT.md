# Blueprint alignment

Source: "q8run Fork Master Architecture & Implementation Guide" (internal PDF blueprint, phases 1–4). The table shows the state after ADR 0020–0024. Every ADR named here is proposed until accepted. "Kept different" means the blueprint text is obsolete or the current design is safer; the reason column says which.

| Blueprint item | Status | Reason / anchor |
|---|---|---|
| §2.1 single replica, `Recreate` | implemented | ADR 0003; more replicas only with PostgreSQL cluster mode (§5.1 queue) |
| §2.1 external Secret for JWT/vault/OIDC secrets | implemented | ADR 0003, `deploy/helm/q8run/templates/deployment.yaml` |
| §2.1 PVC at `/data` | implemented | ADR 0024 |
| §2.1 `oidc.issuerUrl` value | implemented | ADR 0024 |
| §2.1 `config.dbUrl` plain value | kept different (safer) | the URL carries the database password, so it stays in the existing Secret (ADR 0003) |
| §2.1 `oidc.redirectUri` value | kept different (safer) | derived as `<publicBaseUrl>/api/v1/auth/oidc/callback`, so it cannot drift from the served route (ADR 0022) |
| §2.2 `GET /api/v1/auth/config`, `/api/v1/auth/oidc/login`, `/api/v1/auth/oidc/callback` | implemented | ADR 0022 |
| §2.2 OIDC state with 10-minute TTL, single-use, PKCE | implemented | `crates/q8run-api/src/auth.rs` |
| §2.2 `users` columns and `oidc_states` table | kept different (safer) | identities live in `oidc_identities` (several per user, explicit linking) and attempts in `oidc_attempts` with hashed state (ADR 0001) |
| §3 roles `owner`/`admin`/`developer`/`viewer` | implemented | ADR 0020 |
| §3.1 group mappings, invites, optimistic locking (`expected_version`) | implemented | ADR 0005, ADR 0006, ADR 0020, ADR 0021 |
| §3.2 personal workspace `u-<username>` | implemented | slug from the username, ADR 0021 |
| §3.2 `/api/v1/w/{slug}/…`, `/hook/{workspace_slug}/{flow_id}/{path}`, `/ws/engine?workspace={slug}` | implemented | ADR 0021 |
| §3.2 workspace-scoped vault lookup | implemented | `crates/q8run-storage/src/credential_vault.rs` |
| Workspace isolation in the database (not in the blueprint) | added | PostgreSQL row-level security, ADR 0019 |
| §4 WASM `q8_http_request`, `{{secret:KEY}}` | kept different (safer) | operator approval pinned by SHA-256 before any host I/O; host import `q8.http_fetch` injects named credentials host-side (ADR 0002, `docs/knowledge/PLUGIN_RUNTIME.md`) |
| §4 MCP client node, typed inputs from `inputSchema` | implemented | ADR 0008, `frontend/src/lib/mcpSchemaForm.ts` |
| §4 OpenAPI/Swagger node | implemented | ADR 0009, Swagger 2.0 in ADR 0023 |
| §4 Resonate `POST /promises`, `PATCH /promises/{id}` | kept different (obsolete) | Resonate v0.9.8 uses the versioned `POST /` envelope protocol (ADR 0010) |
| §5.1 `flow_jobs` with `SKIP LOCKED`, advisory-locked cron | implemented | `crates/q8run-storage/src/postgres.rs` |
| §5.1 inline script nodes | implemented | ADR 0011 |
| §5.2 ZEN decision node | implemented | ADR 0012 |
| §5.2 Duckle `POST /api/v1/runs` with `merged_workspace_secrets` | kept different (obsolete and safer) | Duckle has no such endpoint or field; q8run uses `POST /api/run` or MCP `run_pipeline` and sends only explicit `vault:` params (ADR 0013, ADR 0018) |
| §5.2 Flyte 2 node | implemented | ADR 0014, ADR 0017 |
| Integration bindings (not in the blueprint) | owner-only | ADR 0002 |
