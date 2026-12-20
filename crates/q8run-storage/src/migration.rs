//! Automatic schema migration system.
//! Supports both SQLite and PostgreSQL.

use crate::StorageError;

/// Migration SQL for PostgreSQL.
pub const PG_MIGRATION_V1: &str = r#"
CREATE TABLE IF NOT EXISTS flows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '0.1.0',
    data JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_flows_name ON flows(name);
CREATE INDEX IF NOT EXISTS idx_flows_status ON flows(status);

CREATE TABLE IF NOT EXISTS executions (
    id TEXT PRIMARY KEY,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    trace_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    started_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ,
    duration_ms BIGINT,
    error TEXT,
    node_logs JSONB NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_executions_flow_id ON executions(flow_id);
CREATE INDEX IF NOT EXISTS idx_executions_trace_id ON executions(trace_id);

CREATE TABLE IF NOT EXISTS credentials (
    key TEXT PRIMARY KEY,
    encrypted_value BYTEA NOT NULL,
    nonce BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL
);
"#;

/// Migration SQL for PostgreSQL V2 (users and connections).
pub const PG_MIGRATION_V2: &str = r#"
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    roles TEXT NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    conn_type TEXT NOT NULL,
    encrypted_data BYTEA NOT NULL,
    nonce BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_connections_user_id ON connections(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_connections_user_name ON connections(user_id, name);

ALTER TABLE flows ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_flows_user_id ON flows(user_id);
"#;

/// Migration SQL for PostgreSQL V3 (per-user credential vault).
///
/// The old `credentials` table keyed secrets by `key` alone, so any
/// authenticated user could read or overwrite another user's credentials.
/// This migration rebuilds the table scoped to `(user_id, key)`. Existing
/// rows had no owner and were globally accessible, so they are dropped: they
/// must be re-added by their rightful owner after upgrade.
pub const PG_MIGRATION_V3: &str = r#"
DROP TABLE IF EXISTS credentials;

CREATE TABLE credentials (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    encrypted_value BYTEA NOT NULL,
    nonce BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, key)
);
"#;

/// Migration SQL for PostgreSQL V4 (persisted hook routes).
///
/// Records the exact `(method, path)` each deployed flow exposes under
/// `/hook/{flow_id}`, together with its owner. The public hook handler matches
/// against this table so an attacker cannot trigger an arbitrary flow by
/// guessing its id, use the wrong method/path, or hit an undeployed flow.
pub const PG_MIGRATION_V4: &str = r#"
CREATE TABLE IF NOT EXISTS hook_routes (
    flow_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    node_type TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (flow_id, method, path)
);

CREATE INDEX IF NOT EXISTS idx_hook_routes_flow ON hook_routes(flow_id);
"#;

/// Migration SQL for PostgreSQL V5 (deployment snapshots, A-01/A-05).
///
/// Hook routes now record the canvas `node_id` of the trigger that declared
/// them, so a request is authorized and executed against that exact node. The
/// deployed flow is kept as an immutable snapshot in `flow_deployments`, so
/// editing the canvas never changes what a live hook runs until redeploy.
/// Existing routes carry no node id and are dropped: deployed flows must be
/// redeployed (fail closed).
pub const PG_MIGRATION_V5: &str = r#"
DROP TABLE IF EXISTS hook_routes;

CREATE TABLE hook_routes (
    flow_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    node_id TEXT NOT NULL,
    node_type TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (flow_id, method, path)
);

CREATE INDEX IF NOT EXISTS idx_hook_routes_flow ON hook_routes(flow_id);

CREATE TABLE IF NOT EXISTS flow_deployments (
    flow_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    snapshot JSONB NOT NULL,
    deployed_at TIMESTAMPTZ NOT NULL
);
"#;

/// Migration SQL for PostgreSQL V6, part 1 (workspaces and OIDC identities).
///
/// Adds the workspace tables, OIDC tables and nullable `workspace_id` columns.
/// The runner then seeds `v6_ws` (user -> personal workspace, orphan owner ->
/// quarantine workspace) from Rust, because the ids are UUIDv5 values, and
/// executes `PG_MIGRATION_V6_FINALIZE`; all of it is one transaction together
/// with the `schema_migrations` row.
pub const PG_MIGRATION_V6: &str = r#"
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE workspace_members (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
    created_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX idx_workspace_members_user ON workspace_members(user_id);

CREATE TABLE oidc_identities (
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (issuer, subject)
);

CREATE INDEX idx_oidc_identities_user ON oidc_identities(user_id);

CREATE TABLE oidc_attempts (
    state_hash TEXT PRIMARY KEY,
    nonce TEXT NOT NULL,
    pkce_verifier TEXT NOT NULL,
    link_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    return_to TEXT NOT NULL DEFAULT '/',
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_oidc_attempts_expires ON oidc_attempts(expires_at);

ALTER TABLE flows ADD COLUMN workspace_id TEXT;
ALTER TABLE credentials ADD COLUMN workspace_id TEXT;
ALTER TABLE connections ADD COLUMN workspace_id TEXT;
ALTER TABLE connections ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE hook_routes ADD COLUMN workspace_id TEXT;
ALTER TABLE hook_routes ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE flow_deployments ADD COLUMN workspace_id TEXT;
ALTER TABLE flow_deployments ALTER COLUMN user_id DROP NOT NULL;

CREATE TEMP TABLE v6_ws (
    kind TEXT NOT NULL,
    owner TEXT NOT NULL,
    ws TEXT NOT NULL,
    PRIMARY KEY (kind, owner)
) ON COMMIT DROP;
"#;

/// Migration SQL for PostgreSQL V6, part 2 (backfill and constraints).
///
/// Every flow, credential and connection moves to its owner's personal
/// workspace; rows without a resolvable owner move to an unjoined quarantine
/// workspace (no membership is ever granted). Encrypted bytes and deployment
/// snapshots are never rewritten. Hook routes are kept only when route,
/// deployment and parent flow agree on the owner; all others are removed
/// (fail closed) while their snapshots stay in `flow_deployments`.
pub const PG_MIGRATION_V6_FINALIZE: &str = r#"
UPDATE flows f SET workspace_id = COALESCE(
    (SELECT ws FROM v6_ws WHERE kind = 'p' AND owner = f.user_id),
    (SELECT ws FROM v6_ws WHERE kind = 'q' AND owner = COALESCE(f.user_id, 'null')));

UPDATE credentials c SET workspace_id = COALESCE(
    (SELECT ws FROM v6_ws WHERE kind = 'p' AND owner = c.user_id),
    (SELECT ws FROM v6_ws WHERE kind = 'q' AND owner = COALESCE(c.user_id, 'null')));

UPDATE connections c SET workspace_id = COALESCE(
    (SELECT ws FROM v6_ws WHERE kind = 'p' AND owner = c.user_id),
    (SELECT ws FROM v6_ws WHERE kind = 'q' AND owner = COALESCE(c.user_id, 'null')));

DELETE FROM hook_routes r WHERE NOT EXISTS (
    SELECT 1 FROM flows f
    JOIN flow_deployments d ON d.flow_id = f.id AND d.user_id = f.user_id
    WHERE f.id = r.flow_id AND f.user_id = r.user_id AND f.user_id IN (SELECT id FROM users));

UPDATE hook_routes r SET workspace_id = f.workspace_id FROM flows f WHERE f.id = r.flow_id;

UPDATE flow_deployments d SET workspace_id = COALESCE(
    (SELECT f.workspace_id FROM flows f WHERE f.id = d.flow_id AND f.user_id = d.user_id),
    (SELECT ws FROM v6_ws WHERE kind = 'q' AND owner = d.user_id));

ALTER TABLE flows ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE flows ADD CONSTRAINT flows_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);
CREATE INDEX idx_flows_workspace_id ON flows(workspace_id);

ALTER TABLE credentials ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE credentials ADD CONSTRAINT credentials_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);
ALTER TABLE credentials DROP CONSTRAINT credentials_pkey;
ALTER TABLE credentials ADD PRIMARY KEY (workspace_id, key);
ALTER TABLE credentials ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE credentials DROP CONSTRAINT credentials_user_id_fkey;
ALTER TABLE credentials ADD CONSTRAINT credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE connections ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE connections ADD CONSTRAINT connections_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);
DROP INDEX idx_connections_user_name;
CREATE UNIQUE INDEX idx_connections_workspace_name ON connections(workspace_id, name);
ALTER TABLE connections DROP CONSTRAINT connections_user_id_fkey;
ALTER TABLE connections ADD CONSTRAINT connections_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE hook_routes ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE hook_routes ADD CONSTRAINT hook_routes_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE flow_deployments ALTER COLUMN workspace_id SET NOT NULL;
ALTER TABLE flow_deployments ADD CONSTRAINT flow_deployments_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);
"#;

/// PostgreSQL V7: immutable deployment revisions and generic integration bindings.
pub const PG_MIGRATION_V7: &str = r#"
CREATE TABLE deployment_revisions (
    revision_id TEXT PRIMARY KEY,
    flow_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    snapshot JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (revision_id, flow_id, workspace_id)
);
CREATE INDEX idx_deployment_revisions_flow ON deployment_revisions(flow_id, workspace_id);
ALTER TABLE flow_deployments ADD COLUMN revision_id TEXT REFERENCES deployment_revisions(revision_id);
CREATE UNIQUE INDEX idx_flows_id_workspace ON flows(id, workspace_id);
CREATE TABLE integration_accounts (
    connector TEXT NOT NULL,
    external_account_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    PRIMARY KEY (connector, external_account_id),
    UNIQUE (connector, workspace_id),
    UNIQUE (connector, external_account_id, workspace_id)
);
CREATE TABLE integration_bindings (
    q8_binding_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    connector TEXT NOT NULL,
    external_account_id TEXT NOT NULL,
    source_kind TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    flow_id TEXT NOT NULL,
    deployment_revision_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (connector, external_account_id, source_kind, source_ref),
    FOREIGN KEY (connector, external_account_id, workspace_id) REFERENCES integration_accounts(connector, external_account_id, workspace_id),
    FOREIGN KEY (flow_id, workspace_id) REFERENCES flows(id, workspace_id),
    FOREIGN KEY (deployment_revision_id, flow_id, workspace_id) REFERENCES deployment_revisions(revision_id, flow_id, workspace_id)
);
CREATE INDEX idx_integration_bindings_workspace ON integration_bindings(workspace_id);
CREATE INDEX idx_integration_bindings_flow ON integration_bindings(flow_id, workspace_id);
CREATE TABLE integration_keys (
    key_id TEXT PRIMARY KEY,
    binding_id TEXT NOT NULL REFERENCES integration_bindings(q8_binding_id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('active', 'retiring', 'disabled')),
    created_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX idx_integration_keys_one_active ON integration_keys(binding_id) WHERE state = 'active';
CREATE UNIQUE INDEX idx_integration_keys_one_retiring ON integration_keys(binding_id) WHERE state = 'retiring';
"#;

/// PostgreSQL V8: integration nonces, receipts and durable integration runs.
pub const PG_MIGRATION_V8: &str = r#"
CREATE UNIQUE INDEX idx_integration_bindings_id_workspace ON integration_bindings(q8_binding_id, workspace_id);
CREATE TABLE integration_nonces (
    binding_id TEXT NOT NULL REFERENCES integration_bindings(q8_binding_id),
    nonce TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (binding_id, nonce)
);
CREATE INDEX idx_integration_nonces_expiry ON integration_nonces(binding_id, expires_at);
CREATE TABLE integration_runs (
    run_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    binding_id TEXT NOT NULL,
    revision_id TEXT NOT NULL REFERENCES deployment_revisions(revision_id),
    event_body JSONB NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'indeterminate')),
    created_at TIMESTAMPTZ NOT NULL,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    error TEXT,
    worker_id TEXT,
    lease_until TIMESTAMPTZ,
    UNIQUE (run_id, workspace_id, binding_id),
    FOREIGN KEY (binding_id, workspace_id) REFERENCES integration_bindings(q8_binding_id, workspace_id)
);
CREATE INDEX idx_integration_runs_queue ON integration_runs(created_at, run_id) WHERE status = 'queued';
CREATE INDEX idx_integration_runs_queued_workspace ON integration_runs(workspace_id) WHERE status = 'queued';
CREATE INDEX idx_integration_runs_lease ON integration_runs(lease_until) WHERE status = 'running';
CREATE INDEX idx_integration_runs_binding ON integration_runs(binding_id, workspace_id);
CREATE INDEX idx_integration_runs_revision ON integration_runs(revision_id);
CREATE TABLE integration_receipts (
    workspace_id TEXT NOT NULL,
    binding_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    raw_body_sha256 BYTEA NOT NULL,
    run_id TEXT NOT NULL UNIQUE,
    PRIMARY KEY (workspace_id, binding_id, event_id),
    FOREIGN KEY (binding_id, workspace_id) REFERENCES integration_bindings(q8_binding_id, workspace_id),
    FOREIGN KEY (run_id, workspace_id, binding_id) REFERENCES integration_runs(run_id, workspace_id, binding_id)
);
CREATE INDEX idx_integration_receipts_binding ON integration_receipts(binding_id, workspace_id);
"#;

/// PostgreSQL V9: case-insensitive unique emails and workspace lookup indexes.
pub const PG_MIGRATION_V9: &str = r#"
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_flow_deployments_workspace ON flow_deployments(workspace_id);
CREATE INDEX IF NOT EXISTS idx_hook_routes_workspace ON hook_routes(workspace_id);
"#;

/// Migration SQL for SQLite.
pub const SQLITE_MIGRATION_V1: &str = r#"
CREATE TABLE IF NOT EXISTS flows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '0.1.0',
    data JSON NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_flows_name ON flows(name);
CREATE INDEX IF NOT EXISTS idx_flows_status ON flows(status);

CREATE TABLE IF NOT EXISTS executions (
    id TEXT PRIMARY KEY,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    trace_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    started_at TEXT NOT NULL,
    completed_at TEXT,
    duration_ms INTEGER,
    error TEXT,
    node_logs JSON NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_executions_flow_id ON executions(flow_id);
CREATE INDEX IF NOT EXISTS idx_executions_trace_id ON executions(trace_id);

CREATE TABLE IF NOT EXISTS credentials (
    key TEXT PRIMARY KEY,
    encrypted_value BLOB NOT NULL,
    nonce BLOB NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);
"#;

/// Migration SQL for SQLite V2 (users and connections).
pub const SQLITE_MIGRATION_V2: &str = r#"
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    roles TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    conn_type TEXT NOT NULL,
    encrypted_data BLOB NOT NULL,
    nonce BLOB NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_connections_user_id ON connections(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_connections_user_name ON connections(user_id, name);

ALTER TABLE flows ADD COLUMN user_id TEXT REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_flows_user_id ON flows(user_id);
"#;

/// Migration SQL for SQLite V3 (per-user credential vault).
///
/// See `PG_MIGRATION_V3`. The `credentials` table is rebuilt with a composite
/// `(user_id, key)` primary key so secrets are isolated per user. Pre-existing
/// rows had no owner and are dropped.
pub const SQLITE_MIGRATION_V3: &str = r#"
DROP TABLE IF EXISTS credentials;

CREATE TABLE credentials (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    encrypted_value BLOB NOT NULL,
    nonce BLOB NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
);
"#;

/// Migration SQL for SQLite V4 (persisted hook routes). See `PG_MIGRATION_V4`.
pub const SQLITE_MIGRATION_V4: &str = r#"
CREATE TABLE IF NOT EXISTS hook_routes (
    flow_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    node_type TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (flow_id, method, path)
);

CREATE INDEX IF NOT EXISTS idx_hook_routes_flow ON hook_routes(flow_id);
"#;

/// Migration SQL for SQLite V5 (deployment snapshots). See `PG_MIGRATION_V5`.
pub const SQLITE_MIGRATION_V5: &str = r#"
DROP TABLE IF EXISTS hook_routes;

CREATE TABLE hook_routes (
    flow_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    node_id TEXT NOT NULL,
    node_type TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (flow_id, method, path)
);

CREATE INDEX IF NOT EXISTS idx_hook_routes_flow ON hook_routes(flow_id);

CREATE TABLE IF NOT EXISTS flow_deployments (
    flow_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    deployed_at TEXT NOT NULL
);
"#;

/// Migration SQL for SQLite V6, part 1 (see `PG_MIGRATION_V6`).
///
/// Rebuilds `users` with a nullable `password_hash` and creates the workspace
/// and OIDC tables. Runs with foreign-key enforcement off, inside one
/// transaction, together with `SQLITE_MIGRATION_V6_REBUILD`.
pub const SQLITE_MIGRATION_V6: &str = r#"
CREATE TABLE users_v6 (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    roles TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT INTO users_v6 (id, email, username, password_hash, roles, created_at, updated_at)
    SELECT id, email, username, password_hash, roles, created_at, updated_at FROM users;

DROP TABLE users;
ALTER TABLE users_v6 RENAME TO users;
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_username ON users(username);

CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE workspace_members (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX idx_workspace_members_user ON workspace_members(user_id);

CREATE TABLE oidc_identities (
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (issuer, subject)
);

CREATE INDEX idx_oidc_identities_user ON oidc_identities(user_id);

CREATE TABLE oidc_attempts (
    state_hash TEXT PRIMARY KEY,
    nonce TEXT NOT NULL,
    pkce_verifier TEXT NOT NULL,
    link_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    return_to TEXT NOT NULL DEFAULT '/',
    expires_at TEXT NOT NULL
);

CREATE INDEX idx_oidc_attempts_expires ON oidc_attempts(expires_at);

CREATE TEMP TABLE v6_ws (
    kind TEXT NOT NULL,
    owner TEXT NOT NULL,
    ws TEXT NOT NULL,
    PRIMARY KEY (kind, owner)
);
"#;

/// Migration SQL for SQLite V6, part 2: rebuilds every owner-scoped table with
/// a `NOT NULL` workspace foreign key. See `PG_MIGRATION_V6_FINALIZE`.
///
/// - `flows.user_id` keeps its user FK; a dangling owner becomes `NULL`.
/// - `credentials.user_id` and `connections.user_id` become attribution only,
///   with no user FK, so a legacy owner id that is not a user is preserved.
/// - `executions` is not touched; it keeps referencing `flows(id)`.
pub const SQLITE_MIGRATION_V6_REBUILD: &str = r#"
CREATE TABLE flows_v6 (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '0.1.0',
    data JSON NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    user_id TEXT REFERENCES users(id),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id)
);

INSERT INTO flows_v6 (id, name, description, version, data, status, created_at, updated_at, user_id, workspace_id)
    SELECT f.id, f.name, f.description, f.version, f.data, f.status, f.created_at, f.updated_at,
        CASE WHEN u.id IS NULL THEN NULL ELSE f.user_id END,
        COALESCE(
            (SELECT ws FROM v6_ws WHERE kind = 'p' AND owner = f.user_id),
            (SELECT ws FROM v6_ws WHERE kind = 'q' AND owner = COALESCE(f.user_id, 'null')))
    FROM flows f LEFT JOIN users u ON u.id = f.user_id;

DROP TABLE flows;
ALTER TABLE flows_v6 RENAME TO flows;
CREATE INDEX idx_flows_name ON flows(name);
CREATE INDEX idx_flows_status ON flows(status);
CREATE INDEX idx_flows_user_id ON flows(user_id);
CREATE INDEX idx_flows_workspace_id ON flows(workspace_id);

CREATE TABLE credentials_v6 (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    user_id TEXT,
    key TEXT NOT NULL,
    encrypted_value BLOB NOT NULL,
    nonce BLOB NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, key)
);

INSERT INTO credentials_v6 (workspace_id, user_id, key, encrypted_value, nonce, created_at, updated_at)
    SELECT COALESCE(
            (SELECT ws FROM v6_ws WHERE kind = 'p' AND owner = c.user_id),
            (SELECT ws FROM v6_ws WHERE kind = 'q' AND owner = COALESCE(c.user_id, 'null'))),
        c.user_id, c.key, c.encrypted_value, c.nonce, c.created_at, c.updated_at
    FROM credentials c;

DROP TABLE credentials;
ALTER TABLE credentials_v6 RENAME TO credentials;

CREATE TABLE connections_v6 (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    user_id TEXT,
    name TEXT NOT NULL,
    conn_type TEXT NOT NULL,
    encrypted_data BLOB NOT NULL,
    nonce BLOB NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT INTO connections_v6 (id, workspace_id, user_id, name, conn_type, encrypted_data, nonce, created_at, updated_at)
    SELECT c.id,
        COALESCE(
            (SELECT ws FROM v6_ws WHERE kind = 'p' AND owner = c.user_id),
            (SELECT ws FROM v6_ws WHERE kind = 'q' AND owner = COALESCE(c.user_id, 'null'))),
        c.user_id, c.name, c.conn_type, c.encrypted_data, c.nonce, c.created_at, c.updated_at
    FROM connections c;

DROP TABLE connections;
ALTER TABLE connections_v6 RENAME TO connections;
CREATE INDEX idx_connections_user_id ON connections(user_id);
CREATE UNIQUE INDEX idx_connections_workspace_name ON connections(workspace_id, name);

CREATE TABLE hook_routes_v6 (
    flow_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    user_id TEXT,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    node_id TEXT NOT NULL,
    node_type TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (flow_id, method, path)
);

INSERT INTO hook_routes_v6 (flow_id, workspace_id, user_id, method, path, node_id, node_type, created_at)
    SELECT r.flow_id, f.workspace_id, r.user_id, r.method, r.path, r.node_id, r.node_type, r.created_at
    FROM hook_routes r
    JOIN flows f ON f.id = r.flow_id AND f.user_id = r.user_id
    JOIN flow_deployments d ON d.flow_id = f.id AND d.user_id = f.user_id;

DROP TABLE hook_routes;
ALTER TABLE hook_routes_v6 RENAME TO hook_routes;
CREATE INDEX idx_hook_routes_flow ON hook_routes(flow_id);

CREATE TABLE flow_deployments_v6 (
    flow_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    user_id TEXT,
    snapshot TEXT NOT NULL,
    deployed_at TEXT NOT NULL
);

INSERT INTO flow_deployments_v6 (flow_id, workspace_id, user_id, snapshot, deployed_at)
    SELECT d.flow_id,
        COALESCE(
            (SELECT f.workspace_id FROM flows f WHERE f.id = d.flow_id AND f.user_id = d.user_id),
            (SELECT ws FROM v6_ws WHERE kind = 'q' AND owner = d.user_id)),
        d.user_id, d.snapshot, d.deployed_at
    FROM flow_deployments d;

DROP TABLE flow_deployments;
ALTER TABLE flow_deployments_v6 RENAME TO flow_deployments;
CREATE INDEX idx_flow_deployments_workspace ON flow_deployments(workspace_id);

DROP TABLE v6_ws;
"#;

/// SQLite V7: immutable deployment revisions and generic integration bindings.
pub const SQLITE_MIGRATION_V7: &str = r#"
CREATE TABLE deployment_revisions (
    revision_id TEXT PRIMARY KEY,
    flow_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (revision_id, flow_id, workspace_id)
);
CREATE INDEX idx_deployment_revisions_flow ON deployment_revisions(flow_id, workspace_id);
ALTER TABLE flow_deployments ADD COLUMN revision_id TEXT REFERENCES deployment_revisions(revision_id);
CREATE UNIQUE INDEX idx_flows_id_workspace ON flows(id, workspace_id);
CREATE TABLE integration_accounts (
    connector TEXT NOT NULL,
    external_account_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    PRIMARY KEY (connector, external_account_id),
    UNIQUE (connector, workspace_id),
    UNIQUE (connector, external_account_id, workspace_id)
);
CREATE TABLE integration_bindings (
    q8_binding_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    connector TEXT NOT NULL,
    external_account_id TEXT NOT NULL,
    source_kind TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    flow_id TEXT NOT NULL,
    deployment_revision_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
    created_at TEXT NOT NULL,
    UNIQUE (connector, external_account_id, source_kind, source_ref),
    FOREIGN KEY (connector, external_account_id, workspace_id) REFERENCES integration_accounts(connector, external_account_id, workspace_id),
    FOREIGN KEY (flow_id, workspace_id) REFERENCES flows(id, workspace_id),
    FOREIGN KEY (deployment_revision_id, flow_id, workspace_id) REFERENCES deployment_revisions(revision_id, flow_id, workspace_id)
);
CREATE INDEX idx_integration_bindings_workspace ON integration_bindings(workspace_id);
CREATE INDEX idx_integration_bindings_flow ON integration_bindings(flow_id, workspace_id);
CREATE TABLE integration_keys (
    key_id TEXT PRIMARY KEY,
    binding_id TEXT NOT NULL REFERENCES integration_bindings(q8_binding_id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('active', 'retiring', 'disabled')),
    created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_integration_keys_one_active ON integration_keys(binding_id) WHERE state = 'active';
CREATE UNIQUE INDEX idx_integration_keys_one_retiring ON integration_keys(binding_id) WHERE state = 'retiring';
"#;

/// SQLite V8: integration nonces, receipts and durable integration runs.
pub const SQLITE_MIGRATION_V8: &str = r#"
CREATE UNIQUE INDEX idx_integration_bindings_id_workspace ON integration_bindings(q8_binding_id, workspace_id);
CREATE TABLE integration_nonces (
    binding_id TEXT NOT NULL REFERENCES integration_bindings(q8_binding_id),
    nonce TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    PRIMARY KEY (binding_id, nonce)
);
CREATE INDEX idx_integration_nonces_expiry ON integration_nonces(binding_id, expires_at);
CREATE TABLE integration_runs (
    run_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    binding_id TEXT NOT NULL,
    revision_id TEXT NOT NULL REFERENCES deployment_revisions(revision_id),
    event_body TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'indeterminate')),
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    error TEXT,
    worker_id TEXT,
    lease_until TEXT,
    UNIQUE (run_id, workspace_id, binding_id),
    FOREIGN KEY (binding_id, workspace_id) REFERENCES integration_bindings(q8_binding_id, workspace_id)
);
CREATE INDEX idx_integration_runs_queue ON integration_runs(created_at, run_id) WHERE status = 'queued';
CREATE INDEX idx_integration_runs_queued_workspace ON integration_runs(workspace_id) WHERE status = 'queued';
CREATE INDEX idx_integration_runs_lease ON integration_runs(lease_until) WHERE status = 'running';
CREATE INDEX idx_integration_runs_binding ON integration_runs(binding_id, workspace_id);
CREATE INDEX idx_integration_runs_revision ON integration_runs(revision_id);
CREATE TABLE integration_receipts (
    workspace_id TEXT NOT NULL,
    binding_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    raw_body_sha256 BLOB NOT NULL,
    run_id TEXT NOT NULL UNIQUE,
    PRIMARY KEY (workspace_id, binding_id, event_id),
    FOREIGN KEY (binding_id, workspace_id) REFERENCES integration_bindings(q8_binding_id, workspace_id),
    FOREIGN KEY (run_id, workspace_id, binding_id) REFERENCES integration_runs(run_id, workspace_id, binding_id)
);
CREATE INDEX idx_integration_receipts_binding ON integration_receipts(binding_id, workspace_id);
"#;
/// SQLite V9: case-insensitive unique emails and workspace lookup indexes.
pub const SQLITE_MIGRATION_V9: &str = r#"
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_flow_deployments_workspace ON flow_deployments(workspace_id);
CREATE INDEX IF NOT EXISTS idx_hook_routes_workspace ON hook_routes(workspace_id);
"#;

/// Owners of legacy rows that do not resolve to a user (`'null'` stands for a
/// missing owner), plus owners of deployments that disagree with their flow.
/// Each gets an unjoined quarantine workspace. Valid for both dialects.
const V6_QUARANTINE_OWNERS: &str = r#"
SELECT COALESCE(user_id, 'null') FROM flows
    WHERE user_id IS NULL OR user_id NOT IN (SELECT id FROM users)
UNION SELECT user_id FROM credentials
    WHERE user_id NOT IN (SELECT id FROM users)
UNION SELECT user_id FROM connections
    WHERE user_id NOT IN (SELECT id FROM users)
UNION SELECT d.user_id FROM flow_deployments d
    LEFT JOIN flows f ON f.id = d.flow_id
    WHERE f.id IS NULL OR f.user_id IS NULL OR f.user_id <> d.user_id
        OR f.user_id NOT IN (SELECT id FROM users)
"#;

/// Stable id of a user's personal workspace (`user_id` as stored: hyphenated UUID).
pub(crate) fn personal_workspace_for(user_id: &str) -> uuid::Uuid {
    uuid::Uuid::new_v5(
        &uuid::Uuid::NAMESPACE_OID,
        format!("z8run:personal:{user_id}").as_bytes(),
    )
}

/// Stable id of the unjoined quarantine workspace for a legacy owner string
/// (`"null"` when the row had no owner).
pub(crate) fn quarantine_workspace_id(owner: &str) -> uuid::Uuid {
    uuid::Uuid::new_v5(
        &uuid::Uuid::NAMESPACE_OID,
        format!("z8run:orphan:{owner}").as_bytes(),
    )
}

/// Advisory lock key serializing concurrent PostgreSQL V6 runs.
const PG_V6_LOCK: i64 = 0x7a38_7275_6e36;

/// Applies PostgreSQL V6 atomically: schema, backfill and the
/// `schema_migrations` row commit together or not at all.
async fn apply_pg_v6(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V6_LOCK)
        .execute(&mut *tx)
        .await?;

    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 6")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tracing::debug!("PostgreSQL migration V6 already applied");
        return Ok(());
    }
    tracing::info!("Applying PostgreSQL migration V6...");

    for stmt in &split_statements(PG_MIGRATION_V6) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V6 failed: {e}")))?;
    }

    let now = chrono::Utc::now();
    let users: Vec<(String,)> = sqlx::query_as("SELECT id FROM users")
        .fetch_all(&mut *tx)
        .await?;
    for (id,) in users {
        let ws = personal_workspace_for(&id).to_string();
        sqlx::query("INSERT INTO workspaces (id, name, created_at) VALUES ($1, 'Personal', $2)")
            .bind(&ws)
            .bind(now)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES ($1, $2, 'owner', $3)",
        )
        .bind(&ws)
        .bind(&id)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO v6_ws (kind, owner, ws) VALUES ('p', $1, $2)")
            .bind(&id)
            .bind(&ws)
            .execute(&mut *tx)
            .await?;
    }
    let orphans: Vec<(String,)> = sqlx::query_as(V6_QUARANTINE_OWNERS)
        .fetch_all(&mut *tx)
        .await?;
    for (owner,) in orphans {
        let ws = quarantine_workspace_id(&owner).to_string();
        sqlx::query(
            "INSERT INTO workspaces (id, name, created_at) VALUES ($1, 'Quarantine', $2) ON CONFLICT DO NOTHING",
        )
        .bind(&ws)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO v6_ws (kind, owner, ws) VALUES ('q', $1, $2)")
            .bind(&owner)
            .bind(&ws)
            .execute(&mut *tx)
            .await?;
    }

    for stmt in &split_statements(PG_MIGRATION_V6_FINALIZE) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V6 failed: {e}")))?;
    }

    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (6, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    tracing::info!("PostgreSQL migration V6 applied successfully");
    Ok(())
}

/// Applies SQLite V6. Foreign keys are switched off before the transaction
/// (a no-op inside one) so tables can be rebuilt, checked with
/// `PRAGMA foreign_key_check` before commit, and restored to their previous
/// setting on the same connection whatever the outcome.
async fn apply_sqlite_v6(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 6")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        tracing::debug!("SQLite migration V6 already applied");
        return Ok(());
    }
    tracing::info!("Applying SQLite migration V6...");

    let (fk_was_on,): (i64,) = sqlx::query_as("PRAGMA foreign_keys")
        .fetch_one(&mut *conn)
        .await?;
    sqlx::query("PRAGMA foreign_keys = OFF")
        .execute(&mut *conn)
        .await?;

    let outcome = sqlite_v6_in_tx(&mut conn).await;
    if outcome.is_err() {
        // A failed ROLLBACK must not hand a half-open transaction back to the pool.
        if sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
            conn.close_on_drop();
        }
    }
    let restored = sqlx::query(if fk_was_on == 1 {
        "PRAGMA foreign_keys = ON"
    } else {
        "PRAGMA foreign_keys = OFF"
    })
    .execute(&mut *conn)
    .await;
    outcome?;
    restored?;
    tracing::info!("SQLite migration V6 applied successfully");
    Ok(())
}

async fn sqlite_v6_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    let fail = |e: sqlx::Error| StorageError::Migration(format!("V6 failed: {e}"));
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;

    // Another process may have finished V6 while this one waited for the lock.
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 6")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }

    for stmt in &split_statements(SQLITE_MIGRATION_V6) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(fail)?;
    }

    let now = chrono::Utc::now().to_rfc3339();
    let users: Vec<(String,)> = sqlx::query_as("SELECT id FROM users")
        .fetch_all(&mut *conn)
        .await?;
    for (id,) in users {
        let ws = personal_workspace_for(&id).to_string();
        sqlx::query("INSERT INTO workspaces (id, name, created_at) VALUES (?1, 'Personal', ?2)")
            .bind(&ws)
            .bind(&now)
            .execute(&mut *conn)
            .await?;
        sqlx::query(
            "INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?1, ?2, 'owner', ?3)",
        )
        .bind(&ws)
        .bind(&id)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
        sqlx::query("INSERT INTO v6_ws (kind, owner, ws) VALUES ('p', ?1, ?2)")
            .bind(&id)
            .bind(&ws)
            .execute(&mut *conn)
            .await?;
    }
    let orphans: Vec<(String,)> = sqlx::query_as(V6_QUARANTINE_OWNERS)
        .fetch_all(&mut *conn)
        .await?;
    for (owner,) in orphans {
        let ws = quarantine_workspace_id(&owner).to_string();
        sqlx::query(
            "INSERT OR IGNORE INTO workspaces (id, name, created_at) VALUES (?1, 'Quarantine', ?2)",
        )
        .bind(&ws)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
        sqlx::query("INSERT INTO v6_ws (kind, owner, ws) VALUES ('q', ?1, ?2)")
            .bind(&owner)
            .bind(&ws)
            .execute(&mut *conn)
            .await?;
    }

    for stmt in &split_statements(SQLITE_MIGRATION_V6_REBUILD) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(fail)?;
    }

    let violations: Vec<sqlx::sqlite::SqliteRow> = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&mut *conn)
        .await?;
    if !violations.is_empty() {
        use sqlx::Row;
        let mut tables: Vec<String> = violations
            .iter()
            .filter_map(|r| r.try_get::<String, _>(0).ok())
            .collect();
        tables.sort();
        tables.dedup();
        return Err(StorageError::Migration(format!(
            "V6 aborted: {} foreign-key violation(s) in {}",
            violations.len(),
            tables.join(", ")
        )));
    }

    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (6, ?1)")
        .bind(&now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}

/// Advisory lock key serializing concurrent PostgreSQL V7 runs.
const PG_V7_LOCK: i64 = 0x7a38_7275_6e37;

/// Applies PostgreSQL V7 schema and immutable revision backfill atomically.
async fn apply_pg_v7(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V7_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 7")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V7) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V7 failed: {e}")))?;
    }
    let deployments: Vec<(
        String,
        String,
        serde_json::Value,
        chrono::DateTime<chrono::Utc>,
    )> =
        sqlx::query_as("SELECT flow_id, workspace_id, snapshot, deployed_at FROM flow_deployments")
            .fetch_all(&mut *tx)
            .await?;
    for (flow_id, workspace_id, snapshot, created_at) in deployments {
        let revision_id = uuid::Uuid::now_v7().to_string();
        sqlx::query(
            "INSERT INTO deployment_revisions (revision_id, flow_id, workspace_id, snapshot, created_at) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(&revision_id)
        .bind(&flow_id)
        .bind(&workspace_id)
        .bind(snapshot)
        .bind(created_at)
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE flow_deployments SET revision_id = $1 WHERE flow_id = $2")
            .bind(revision_id)
            .bind(flow_id)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (7, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Applies SQLite V7 on one connection so schema, backfill and version commit together.
async fn apply_sqlite_v7(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 7")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    let outcome = sqlite_v7_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

async fn sqlite_v7_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    let fail = |e: sqlx::Error| StorageError::Migration(format!("V7 failed: {e}"));
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 7")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V7) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(fail)?;
    }
    let deployments: Vec<(String, String, String, String)> =
        sqlx::query_as("SELECT flow_id, workspace_id, snapshot, deployed_at FROM flow_deployments")
            .fetch_all(&mut *conn)
            .await?;
    for (flow_id, workspace_id, snapshot, created_at) in deployments {
        let revision_id = uuid::Uuid::now_v7().to_string();
        sqlx::query(
            "INSERT INTO deployment_revisions (revision_id, flow_id, workspace_id, snapshot, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        )
        .bind(&revision_id)
        .bind(&flow_id)
        .bind(&workspace_id)
        .bind(snapshot)
        .bind(created_at)
        .execute(&mut *conn)
        .await?;
        sqlx::query("UPDATE flow_deployments SET revision_id = ?1 WHERE flow_id = ?2")
            .bind(revision_id)
            .bind(flow_id)
            .execute(&mut *conn)
            .await?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (7, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}
/// Advisory lock key serializing concurrent PostgreSQL V8 runs.
const PG_V8_LOCK: i64 = 0x7a38_7275_6e38;

/// Applies PostgreSQL V8 schema and its version row atomically.
async fn apply_pg_v8(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V8_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 8")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V8) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V8 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (8, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Applies SQLite V8 on one connection so schema and version commit together.
async fn apply_sqlite_v8(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 8")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    let outcome = sqlite_v8_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

async fn sqlite_v8_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 8")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V8) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(|e| StorageError::Migration(format!("V8 failed: {e}")))?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (8, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}

/// PostgreSQL V10: last-seen OIDC groups per identity.
pub const PG_MIGRATION_V10: &str = r#"
ALTER TABLE oidc_identities ADD COLUMN groups_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE oidc_identities ADD COLUMN groups_updated_at TIMESTAMPTZ NULL;
"#;

/// SQLite V10: last-seen OIDC groups per identity.
pub const SQLITE_MIGRATION_V10: &str = r#"
ALTER TABLE oidc_identities ADD COLUMN groups_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE oidc_identities ADD COLUMN groups_updated_at TEXT NULL;
"#;

/// Advisory lock key serializing concurrent PostgreSQL V10 runs.
const PG_V10_LOCK: i64 = 0x7a38_7275_6e3a;

/// Applies PostgreSQL V10 schema and its version row atomically.
async fn apply_pg_v10(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V10_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 10")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V10) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V10 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (10, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Applies SQLite V10 on one connection so schema and version commit together.
async fn apply_sqlite_v10(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 10")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    let outcome = sqlite_v10_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

async fn sqlite_v10_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 10")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V10) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(|e| StorageError::Migration(format!("V10 failed: {e}")))?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (10, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}

/// PostgreSQL V11: membership source and OIDC group to role mappings.
pub const PG_MIGRATION_V11: &str = r#"
ALTER TABLE workspace_members ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'oidc_group'));

CREATE TABLE workspace_group_mappings (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    oidc_group TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (workspace_id, oidc_group)
);

CREATE INDEX idx_workspace_group_mappings_group ON workspace_group_mappings(oidc_group);
"#;

/// SQLite V11: membership source and OIDC group to role mappings.
pub const SQLITE_MIGRATION_V11: &str = r#"
ALTER TABLE workspace_members ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'oidc_group'));

CREATE TABLE workspace_group_mappings (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    oidc_group TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    UNIQUE (workspace_id, oidc_group)
);

CREATE INDEX idx_workspace_group_mappings_group ON workspace_group_mappings(oidc_group);
"#;

/// Advisory lock key serializing concurrent PostgreSQL V11 runs.
const PG_V11_LOCK: i64 = 0x7a38_7275_6e3b;

/// Applies PostgreSQL V11 schema and its version row atomically.
async fn apply_pg_v11(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V11_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 11")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V11) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V11 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (11, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Applies SQLite V11 on one connection so schema and version commit together.
async fn apply_sqlite_v11(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 11")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    let outcome = sqlite_v11_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

async fn sqlite_v11_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 11")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V11) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(|e| StorageError::Migration(format!("V11 failed: {e}")))?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (11, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}

/// PostgreSQL V12: workspace invite links.
pub const PG_MIGRATION_V12: &str = r#"
CREATE TABLE workspace_invites (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    invited_email TEXT,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    max_uses INTEGER,
    uses_count INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_workspace_invites_workspace ON workspace_invites(workspace_id);
"#;

/// SQLite V12: workspace invite links.
pub const SQLITE_MIGRATION_V12: &str = r#"
CREATE TABLE workspace_invites (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    invited_email TEXT,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    max_uses INTEGER,
    uses_count INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX idx_workspace_invites_workspace ON workspace_invites(workspace_id);
"#;

/// Advisory lock key serializing concurrent PostgreSQL V12 runs.
const PG_V12_LOCK: i64 = 0x7a38_7275_6e3c;

/// Applies PostgreSQL V12 schema and its version row atomically.
async fn apply_pg_v12(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V12_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 12")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V12) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V12 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (12, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Applies SQLite V12 on one connection so schema and version commit together.
async fn apply_sqlite_v12(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 12")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    let outcome = sqlite_v12_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

async fn sqlite_v12_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 12")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V12) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(|e| StorageError::Migration(format!("V12 failed: {e}")))?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (12, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}

/// PostgreSQL V13: optimistic flow revisions and editor attribution.
pub const PG_MIGRATION_V13: &str = r#"
ALTER TABLE flows ADD COLUMN revision BIGINT NOT NULL DEFAULT 1;
ALTER TABLE flows ADD COLUMN updated_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX idx_flows_updated_by ON flows(updated_by);
"#;

/// SQLite V13: optimistic flow revisions and editor attribution.
pub const SQLITE_MIGRATION_V13: &str = r#"
ALTER TABLE flows ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE flows ADD COLUMN updated_by TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX idx_flows_updated_by ON flows(updated_by);
"#;

/// Advisory lock key serializing concurrent PostgreSQL V13 runs.
const PG_V13_LOCK: i64 = 0x7a38_7275_6e3d;

/// Applies PostgreSQL V13 schema and its version row atomically.
async fn apply_pg_v13(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V13_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 13")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V13) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V13 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (13, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Applies SQLite V13 on one connection so schema and version commit together.
async fn apply_sqlite_v13(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 13")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    let outcome = sqlite_v13_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

async fn sqlite_v13_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 13")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V13) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(|e| StorageError::Migration(format!("V13 failed: {e}")))?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (13, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}
/// PostgreSQL V14: workspace-scoped OpenAPI specs.
pub const PG_MIGRATION_V14: &str = r#"
CREATE TABLE workspace_openapi_specs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    title TEXT NOT NULL,
    spec_version TEXT NOT NULL,
    spec JSONB NOT NULL,
    sha256 TEXT NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL,
    UNIQUE (workspace_id, name)
);

CREATE INDEX idx_workspace_openapi_specs_created_by ON workspace_openapi_specs(created_by);
"#;

/// SQLite V14: workspace-scoped OpenAPI specs.
pub const SQLITE_MIGRATION_V14: &str = r#"
CREATE TABLE workspace_openapi_specs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    title TEXT NOT NULL,
    spec_version TEXT NOT NULL,
    spec TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    UNIQUE (workspace_id, name)
);

CREATE INDEX idx_workspace_openapi_specs_created_by ON workspace_openapi_specs(created_by);
"#;

/// Advisory lock key serializing concurrent PostgreSQL V14 runs.
const PG_V14_LOCK: i64 = 0x7a38_7275_6e3e;

/// Applies PostgreSQL V14 schema and its version row atomically.
async fn apply_pg_v14(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V14_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 14")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V14) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V14 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (14, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Applies SQLite V14 on one connection so schema and version commit together.
async fn apply_sqlite_v14(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 14")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    let outcome = sqlite_v14_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

async fn sqlite_v14_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 14")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V14) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(|e| StorageError::Migration(format!("V14 failed: {e}")))?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (14, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}

/// PostgreSQL V15: durable flow jobs and scheduler bindings.
pub const PG_MIGRATION_V15: &str = r#"
CREATE TABLE flow_jobs (
    job_id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    flow_snapshot JSONB NOT NULL,
    trigger_node_id TEXT,
    trigger_payload JSONB,
    scheduled_at TIMESTAMPTZ,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'stopped', 'indeterminate')),
    worker_id TEXT,
    lease_until TIMESTAMPTZ,
    cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    error TEXT,
    UNIQUE (flow_id, trigger_node_id, scheduled_at)
);

CREATE INDEX idx_flow_jobs_queue ON flow_jobs(created_at, job_id) WHERE status = 'queued';
CREATE INDEX idx_flow_jobs_flow ON flow_jobs(workspace_id, flow_id, status);

CREATE TABLE flow_schedules (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    trigger_node_id TEXT NOT NULL,
    trigger_type TEXT NOT NULL,
    flow_snapshot JSONB NOT NULL,
    config JSONB NOT NULL,
    next_fire_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (workspace_id, flow_id, trigger_node_id)
);

CREATE INDEX idx_flow_schedules_due ON flow_schedules(next_fire_at);
"#;

/// SQLite V15: durable flow jobs and scheduler bindings.
pub const SQLITE_MIGRATION_V15: &str = r#"
CREATE TABLE flow_jobs (
    job_id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    flow_snapshot TEXT NOT NULL,
    trigger_node_id TEXT,
    trigger_payload TEXT,
    scheduled_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'stopped', 'indeterminate')),
    worker_id TEXT,
    lease_until TEXT,
    cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    started_at TEXT,
    finished_at TEXT,
    error TEXT,
    UNIQUE (flow_id, trigger_node_id, scheduled_at)
);

CREATE INDEX idx_flow_jobs_queue ON flow_jobs(created_at, job_id) WHERE status = 'queued';
CREATE INDEX idx_flow_jobs_flow ON flow_jobs(workspace_id, flow_id, status);

CREATE TABLE flow_schedules (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    trigger_node_id TEXT NOT NULL,
    trigger_type TEXT NOT NULL,
    flow_snapshot TEXT NOT NULL,
    config TEXT NOT NULL,
    next_fire_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, flow_id, trigger_node_id)
);

CREATE INDEX idx_flow_schedules_due ON flow_schedules(next_fire_at);
"#;

/// PostgreSQL V16: execution ownership and cluster coordination leases.
pub const PG_MIGRATION_V16: &str = r#"
ALTER TABLE executions ADD COLUMN owner_id TEXT;
ALTER TABLE executions ADD COLUMN owner_heartbeat_at TIMESTAMPTZ;
CREATE INDEX idx_executions_owner_live ON executions(owner_id, owner_heartbeat_at) WHERE status = 'running';

CREATE TABLE hook_slots (
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    trace_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    lease_until TIMESTAMPTZ NOT NULL,
    cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (flow_id, trace_id)
);
CREATE INDEX idx_hook_slots_active ON hook_slots(flow_id, lease_until);

CREATE TABLE workspace_presence (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    connection_id TEXT NOT NULL,
    heartbeat_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (workspace_id, flow_id, connection_id)
);
CREATE INDEX idx_workspace_presence_live ON workspace_presence(workspace_id, flow_id, heartbeat_at);
CREATE INDEX idx_workspace_presence_expiry ON workspace_presence(heartbeat_at);
"#;

/// SQLite V16: execution ownership and cluster coordination leases.
pub const SQLITE_MIGRATION_V16: &str = r#"
ALTER TABLE executions ADD COLUMN owner_id TEXT;
ALTER TABLE executions ADD COLUMN owner_heartbeat_at TEXT;
CREATE INDEX idx_executions_owner_live ON executions(owner_id, owner_heartbeat_at) WHERE status = 'running';

CREATE TABLE hook_slots (
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    trace_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    lease_until TEXT NOT NULL,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (flow_id, trace_id)
);
CREATE INDEX idx_hook_slots_active ON hook_slots(flow_id, lease_until);

CREATE TABLE workspace_presence (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    connection_id TEXT NOT NULL,
    heartbeat_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, flow_id, connection_id)
);
CREATE INDEX idx_workspace_presence_live ON workspace_presence(workspace_id, flow_id, heartbeat_at);
CREATE INDEX idx_workspace_presence_expiry ON workspace_presence(heartbeat_at);
"#;

const PG_V16_LOCK: i64 = 0x7a38_7275_6e10;

async fn apply_pg_v16(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V16_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 16")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V16) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V16 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (16, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v16(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 16")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let outcome: Result<(), StorageError> = async {
        let applied: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 16")
                .fetch_optional(&mut *conn)
                .await?;
        if applied.is_some() {
            sqlx::query("ROLLBACK").execute(&mut *conn).await?;
            return Ok(());
        }
        for stmt in &split_statements(SQLITE_MIGRATION_V16) {
            sqlx::query(migration_statement(stmt))
                .execute(&mut *conn)
                .await
                .map_err(|e| StorageError::Migration(format!("V16 failed: {e}")))?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (16, ?1)")
            .bind(now)
            .execute(&mut *conn)
            .await?;
        sqlx::query("COMMIT").execute(&mut *conn).await?;
        Ok(())
    }
    .await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

/// PostgreSQL V17: durable Resonate promise bindings and callback replay protection.
pub const PG_MIGRATION_V17: &str = r#"
CREATE TABLE resonate_promises (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    promise_id TEXT NOT NULL,
    server_url TEXT NOT NULL,
    vault_key TEXT NOT NULL,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    parent_promise_id TEXT,
    function_name TEXT,
    target_group TEXT,
    request_hash TEXT,
    settlement_state TEXT CHECK (settlement_state IN ('resolved', 'rejected')),
    settlement_hash TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workspace_id, promise_id),
    FOREIGN KEY (workspace_id, parent_promise_id)
        REFERENCES resonate_promises(workspace_id, promise_id) ON DELETE CASCADE,
    CHECK (
        (parent_promise_id IS NULL AND function_name IS NOT NULL AND target_group IS NOT NULL AND request_hash IS NOT NULL)
        OR (parent_promise_id IS NOT NULL AND function_name IS NULL AND target_group IS NULL AND request_hash IS NULL)
    ),
    CHECK ((settlement_state IS NULL AND settlement_hash IS NULL) OR (settlement_state IS NOT NULL AND settlement_hash IS NOT NULL))
);

CREATE INDEX idx_resonate_promises_parent ON resonate_promises(workspace_id, parent_promise_id);

CREATE TABLE resonate_callback_nonces (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    nonce TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workspace_id, nonce)
);

CREATE INDEX idx_resonate_callback_nonces_expiry ON resonate_callback_nonces(expires_at);
"#;

/// SQLite V17: durable Resonate promise bindings and callback replay protection.
pub const SQLITE_MIGRATION_V17: &str = r#"
CREATE TABLE resonate_promises (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    promise_id TEXT NOT NULL,
    server_url TEXT NOT NULL,
    vault_key TEXT NOT NULL,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    parent_promise_id TEXT,
    function_name TEXT,
    target_group TEXT,
    request_hash TEXT,
    settlement_state TEXT CHECK (settlement_state IN ('resolved', 'rejected')),
    settlement_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (workspace_id, promise_id),
    FOREIGN KEY (workspace_id, parent_promise_id)
        REFERENCES resonate_promises(workspace_id, promise_id) ON DELETE CASCADE,
    CHECK (
        (parent_promise_id IS NULL AND function_name IS NOT NULL AND target_group IS NOT NULL AND request_hash IS NOT NULL)
        OR (parent_promise_id IS NOT NULL AND function_name IS NULL AND target_group IS NULL AND request_hash IS NULL)
    ),
    CHECK ((settlement_state IS NULL AND settlement_hash IS NULL) OR (settlement_state IS NOT NULL AND settlement_hash IS NOT NULL))
);

CREATE INDEX idx_resonate_promises_parent ON resonate_promises(workspace_id, parent_promise_id);

CREATE TABLE resonate_callback_nonces (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    nonce TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, nonce)
);

CREATE INDEX idx_resonate_callback_nonces_expiry ON resonate_callback_nonces(expires_at);
"#;

/// PostgreSQL V18: durable external-flow continuations and Flyte run identity.
pub const PG_MIGRATION_V18: &str = r#"
ALTER TABLE flow_jobs DROP CONSTRAINT IF EXISTS flow_jobs_status_check;
ALTER TABLE flow_jobs ADD CONSTRAINT flow_jobs_status_check
    CHECK (status IN ('queued', 'running', 'waiting_external', 'completed', 'failed', 'stopped', 'indeterminate'));
ALTER TABLE flow_jobs ADD COLUMN checkpoint_ciphertext BYTEA;
ALTER TABLE flow_jobs ADD COLUMN checkpoint_nonce BYTEA;
ALTER TABLE flow_jobs ADD COLUMN next_poll_at TIMESTAMPTZ;
ALTER TABLE flow_jobs ADD COLUMN external_worker_id TEXT;
ALTER TABLE flow_jobs ADD COLUMN external_lease_until TIMESTAMPTZ;
ALTER TABLE flow_jobs ADD COLUMN integration_run_id TEXT;
ALTER TABLE flow_jobs ADD CONSTRAINT flow_jobs_checkpoint_pair
    CHECK ((checkpoint_ciphertext IS NULL) = (checkpoint_nonce IS NULL));
ALTER TABLE flow_jobs ADD CONSTRAINT flow_jobs_external_lease_pair
    CHECK ((external_worker_id IS NULL) = (external_lease_until IS NULL));
CREATE INDEX idx_flow_jobs_external_due
    ON flow_jobs(next_poll_at, external_lease_until, job_id) WHERE status = 'waiting_external';

CREATE TABLE flyte_runs (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    trace_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    server_url TEXT NOT NULL,
    vault_key TEXT NOT NULL,
    org TEXT NOT NULL,
    project TEXT NOT NULL,
    domain TEXT NOT NULL,
    task_name TEXT NOT NULL,
    task_version TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('creating', 'running', 'succeeded', 'failed', 'aborted', 'timed_out', 'indeterminate')),
    phase TEXT,
    output_uri TEXT,
    poll_seconds INTEGER NOT NULL CHECK (poll_seconds BETWEEN 1 AND 300),
    max_wait_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (workspace_id, run_id),
    UNIQUE (workspace_id, flow_id, trace_id, node_id)
);
CREATE INDEX idx_flyte_runs_flow ON flyte_runs(workspace_id, flow_id, created_at DESC);
"#;

/// SQLite V18: durable external-flow continuations and Flyte run identity.
pub const SQLITE_MIGRATION_V18: &str = r#"
CREATE TABLE flow_jobs_v18 (
    job_id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    flow_snapshot TEXT NOT NULL,
    trigger_node_id TEXT,
    trigger_payload TEXT,
    scheduled_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting_external', 'completed', 'failed', 'stopped', 'indeterminate')),
    worker_id TEXT,
    lease_until TEXT,
    cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    started_at TEXT,
    finished_at TEXT,
    error TEXT,
    checkpoint_ciphertext BLOB,
    checkpoint_nonce BLOB,
    next_poll_at TEXT,
    external_worker_id TEXT,
    external_lease_until TEXT,
    integration_run_id TEXT,
    UNIQUE (flow_id, trigger_node_id, scheduled_at),
    CHECK ((checkpoint_ciphertext IS NULL) = (checkpoint_nonce IS NULL)),
    CHECK ((external_worker_id IS NULL) = (external_lease_until IS NULL))
);
INSERT INTO flow_jobs_v18 (
    job_id, trace_id, workspace_id, flow_id, flow_snapshot, trigger_node_id,
    trigger_payload, scheduled_at, status, worker_id, lease_until,
    cancel_requested, created_at, started_at, finished_at, error
)
SELECT job_id, trace_id, workspace_id, flow_id, flow_snapshot, trigger_node_id,
       trigger_payload, scheduled_at, status, worker_id, lease_until,
       cancel_requested, created_at, started_at, finished_at, error
FROM flow_jobs;
DROP TABLE flow_jobs;
ALTER TABLE flow_jobs_v18 RENAME TO flow_jobs;
CREATE INDEX idx_flow_jobs_queue ON flow_jobs(created_at, job_id) WHERE status = 'queued';
CREATE INDEX idx_flow_jobs_flow ON flow_jobs(workspace_id, flow_id, status);
CREATE INDEX idx_flow_jobs_external_due
    ON flow_jobs(next_poll_at, external_lease_until, job_id) WHERE status = 'waiting_external';

CREATE TABLE flyte_runs (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
    trace_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    server_url TEXT NOT NULL,
    vault_key TEXT NOT NULL,
    org TEXT NOT NULL,
    project TEXT NOT NULL,
    domain TEXT NOT NULL,
    task_name TEXT NOT NULL,
    task_version TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('creating', 'running', 'succeeded', 'failed', 'aborted', 'timed_out', 'indeterminate')),
    phase TEXT,
    output_uri TEXT,
    poll_seconds INTEGER NOT NULL CHECK (poll_seconds BETWEEN 1 AND 300),
    max_wait_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, run_id),
    UNIQUE (workspace_id, flow_id, trace_id, node_id)
);
CREATE INDEX idx_flyte_runs_flow ON flyte_runs(workspace_id, flow_id, created_at DESC);
"#;

const PG_V17_LOCK: i64 = 0x7a38_7275_6e11;

async fn apply_pg_v17(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V17_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 17")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V17) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|error| StorageError::Migration(format!("V17 failed: {error}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (17, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v17(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 17")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let outcome: Result<(), StorageError> = async {
        let applied: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 17")
                .fetch_optional(&mut *conn)
                .await?;
        if applied.is_some() {
            sqlx::query("ROLLBACK").execute(&mut *conn).await?;
            return Ok(());
        }
        for stmt in &split_statements(SQLITE_MIGRATION_V17) {
            sqlx::query(migration_statement(stmt))
                .execute(&mut *conn)
                .await
                .map_err(|error| StorageError::Migration(format!("V17 failed: {error}")))?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (17, ?1)")
            .bind(now)
            .execute(&mut *conn)
            .await?;
        sqlx::query("COMMIT").execute(&mut *conn).await?;
        Ok(())
    }
    .await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

/// PostgreSQL V19: approved WASM plugin store for cluster mode.
pub const PG_MIGRATION_V19: &str = r#"
CREATE TABLE plugins (
    name TEXT PRIMARY KEY,
    manifest_toml TEXT NOT NULL,
    wasm_file TEXT NOT NULL,
    wasm BYTEA NOT NULL,
    manifest_sha256 TEXT NOT NULL,
    wasm_sha256 TEXT NOT NULL,
    installed_at TIMESTAMPTZ NOT NULL
);
"#;

/// SQLite V19: schema parity only; cluster mode requires PostgreSQL.
pub const SQLITE_MIGRATION_V19: &str = r#"
CREATE TABLE plugins (
    name TEXT PRIMARY KEY,
    manifest_toml TEXT NOT NULL,
    wasm_file TEXT NOT NULL,
    wasm BLOB NOT NULL,
    manifest_sha256 TEXT NOT NULL,
    wasm_sha256 TEXT NOT NULL,
    installed_at TEXT NOT NULL
);
"#;

const PG_V18_LOCK: i64 = 0x7a38_7275_6e12;

async fn apply_pg_v18(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V18_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 18")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V18) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|error| StorageError::Migration(format!("V18 failed: {error}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (18, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v18(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 18")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let outcome: Result<(), StorageError> = async {
        let applied: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 18")
                .fetch_optional(&mut *conn)
                .await?;
        if applied.is_some() {
            sqlx::query("ROLLBACK").execute(&mut *conn).await?;
            return Ok(());
        }
        for stmt in &split_statements(SQLITE_MIGRATION_V18) {
            sqlx::query(migration_statement(stmt))
                .execute(&mut *conn)
                .await
                .map_err(|error| StorageError::Migration(format!("V18 failed: {error}")))?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (18, ?1)")
            .bind(now)
            .execute(&mut *conn)
            .await?;
        sqlx::query("COMMIT").execute(&mut *conn).await?;
        Ok(())
    }
    .await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

const PG_V19_LOCK: i64 = 0x7a38_7275_6e13;

async fn apply_pg_v19(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V19_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 19")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V19) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|error| StorageError::Migration(format!("V19 failed: {error}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (19, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v19(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 19")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let outcome: Result<(), StorageError> = async {
        let applied: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 19")
                .fetch_optional(&mut *conn)
                .await?;
        if applied.is_some() {
            sqlx::query("ROLLBACK").execute(&mut *conn).await?;
            return Ok(());
        }
        for stmt in &split_statements(SQLITE_MIGRATION_V19) {
            sqlx::query(migration_statement(stmt))
                .execute(&mut *conn)
                .await
                .map_err(|error| StorageError::Migration(format!("V19 failed: {error}")))?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (19, ?1)")
            .bind(now)
            .execute(&mut *conn)
            .await?;
        sqlx::query("COMMIT").execute(&mut *conn).await?;
        Ok(())
    }
    .await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

/// Advisory lock serializing PostgreSQL V15 migration application.
const PG_V15_LOCK: i64 = 0x7a38_7275_6e3f;

async fn apply_pg_v15(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V15_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 15")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V15) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V15 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (15, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v15(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 15")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let outcome: Result<(), StorageError> = async {
        let applied: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 15")
                .fetch_optional(&mut *conn)
                .await?;
        if applied.is_some() {
            sqlx::query("ROLLBACK").execute(&mut *conn).await?;
            return Ok(());
        }
        for stmt in &split_statements(SQLITE_MIGRATION_V15) {
            sqlx::query(migration_statement(stmt))
                .execute(&mut *conn)
                .await
                .map_err(|e| StorageError::Migration(format!("V15 failed: {e}")))?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (15, ?1)")
            .bind(now)
            .execute(&mut *conn)
            .await?;
        sqlx::query("COMMIT").execute(&mut *conn).await?;
        Ok(())
    }
    .await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

/// Advisory lock key serializing concurrent PostgreSQL V9 runs.
const PG_V9_LOCK: i64 = 0x7a38_7275_6e39;

/// Applies PostgreSQL V9 schema and its version row atomically.
async fn apply_pg_v9(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V9_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 9")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    let duplicate_emails: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM (SELECT LOWER(email) FROM users GROUP BY LOWER(email) HAVING COUNT(*) > 1) d",
    )
    .fetch_one(&mut *tx)
    .await?;
    if duplicate_emails > 0 {
        return Err(StorageError::Migration(format!(
            "V9 failed: {duplicate_emails} email address(es) belong to several accounts that differ only in letter case; rename or merge those users, then restart"
        )));
    }
    for stmt in &split_statements(PG_MIGRATION_V9) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|e| StorageError::Migration(format!("V9 failed: {e}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (9, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Applies SQLite V9 on one connection so schema and version commit together.
async fn apply_sqlite_v9(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 9")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    let outcome = sqlite_v9_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

async fn sqlite_v9_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 9")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    let duplicate_emails: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM (SELECT LOWER(email) FROM users GROUP BY LOWER(email) HAVING COUNT(*) > 1) d",
    )
    .fetch_one(&mut *conn)
    .await?;
    if duplicate_emails > 0 {
        return Err(StorageError::Migration(format!(
            "V9 failed: {duplicate_emails} email address(es) belong to several accounts that differ only in letter case; rename or merge those users, then restart"
        )));
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V9) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(|e| StorageError::Migration(format!("V9 failed: {e}")))?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (9, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}

pub const PG_MIGRATION_V20: &str = r#"
-- Row-level security: workspace isolation enforced by the database (ADR 0019).
-- z8run.rls_bypass = 'on' (system_tx) or z8run.workspace_id = <id> (tenant_tx) is set per transaction.

ALTER TABLE flows ENABLE ROW LEVEL SECURITY;
ALTER TABLE flows FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON flows FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON credentials FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE connections FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON connections FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE hook_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE hook_routes FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON hook_routes FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE flow_deployments ENABLE ROW LEVEL SECURITY;
ALTER TABLE flow_deployments FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON flow_deployments FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_members FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON workspace_members FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE deployment_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE deployment_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON deployment_revisions FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE integration_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON integration_accounts FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE integration_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_bindings FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON integration_bindings FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE integration_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON integration_runs FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE integration_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON integration_receipts FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE workspace_group_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_group_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON workspace_group_mappings FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE workspace_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_invites FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON workspace_invites FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE workspace_openapi_specs ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_openapi_specs FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON workspace_openapi_specs FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE flow_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE flow_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON flow_jobs FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE flow_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE flow_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON flow_schedules FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE workspace_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_presence FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON workspace_presence FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE resonate_promises ENABLE ROW LEVEL SECURITY;
ALTER TABLE resonate_promises FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON resonate_promises FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE resonate_callback_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE resonate_callback_nonces FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON resonate_callback_nonces FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE flyte_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE flyte_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON flyte_runs FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON workspaces FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR id = (SELECT current_setting('z8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR id = (SELECT current_setting('z8run.workspace_id', true)));

ALTER TABLE executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE executions FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON executions FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM flows f WHERE f.id = executions.flow_id))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM flows f WHERE f.id = executions.flow_id));

ALTER TABLE hook_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE hook_slots FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON hook_slots FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM flows f WHERE f.id = hook_slots.flow_id))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM flows f WHERE f.id = hook_slots.flow_id));

ALTER TABLE integration_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON integration_keys FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM integration_bindings b WHERE b.q8_binding_id = integration_keys.binding_id))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM integration_bindings b WHERE b.q8_binding_id = integration_keys.binding_id));

ALTER TABLE integration_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_nonces FORCE ROW LEVEL SECURITY;
CREATE POLICY z8run_workspace_isolation ON integration_nonces FOR ALL
  USING ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM integration_bindings b WHERE b.q8_binding_id = integration_nonces.binding_id))
  WITH CHECK ((SELECT current_setting('z8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM integration_bindings b WHERE b.q8_binding_id = integration_nonces.binding_id));

"#;

const PG_V20_LOCK: i64 = 0x7a38_7275_6e14;

async fn apply_pg_v20(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V20_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 20")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V20) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|error| StorageError::Migration(format!("V20 failed: {error}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (20, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// PostgreSQL V21: workspace roles `owner|admin|developer|viewer` (ADR 0020).
/// The RLS bypass is set by `apply_pg_v21`, so the UPDATEs see every row.
pub const PG_MIGRATION_V21: &str = r#"
ALTER TABLE workspace_members DROP CONSTRAINT IF EXISTS workspace_members_role_check;
UPDATE workspace_members SET role = 'developer' WHERE role = 'editor';
ALTER TABLE workspace_members ADD CONSTRAINT workspace_members_role_check
    CHECK (role IN ('owner', 'admin', 'developer', 'viewer'));

ALTER TABLE workspace_group_mappings DROP CONSTRAINT IF EXISTS workspace_group_mappings_role_check;
UPDATE workspace_group_mappings SET role = 'developer' WHERE role = 'editor';
ALTER TABLE workspace_group_mappings ADD CONSTRAINT workspace_group_mappings_role_check
    CHECK (role IN ('admin', 'developer', 'viewer'));

ALTER TABLE workspace_invites DROP CONSTRAINT IF EXISTS workspace_invites_role_check;
UPDATE workspace_invites SET role = 'developer' WHERE role = 'editor';
ALTER TABLE workspace_invites ADD CONSTRAINT workspace_invites_role_check
    CHECK (role IN ('admin', 'developer', 'viewer'));
"#;

/// SQLite V20: workspace roles `owner|admin|developer|viewer` (ADR 0020).
/// SQLite cannot alter a CHECK, so the three tables are rebuilt.
pub const SQLITE_MIGRATION_V20: &str = r#"
CREATE TABLE workspace_members_v20 (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'developer', 'viewer')),
    created_at TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'oidc_group')),
    PRIMARY KEY (workspace_id, user_id)
);
INSERT INTO workspace_members_v20 (workspace_id, user_id, role, created_at, source)
SELECT workspace_id, user_id, CASE role WHEN 'editor' THEN 'developer' ELSE role END, created_at, source
FROM workspace_members;
DROP TABLE workspace_members;
ALTER TABLE workspace_members_v20 RENAME TO workspace_members;
CREATE INDEX idx_workspace_members_user ON workspace_members(user_id);

CREATE TABLE workspace_group_mappings_v20 (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    oidc_group TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'developer', 'viewer')),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    UNIQUE (workspace_id, oidc_group)
);
INSERT INTO workspace_group_mappings_v20 (id, workspace_id, oidc_group, role, created_by, created_at)
SELECT id, workspace_id, oidc_group, CASE role WHEN 'editor' THEN 'developer' ELSE role END, created_by, created_at
FROM workspace_group_mappings;
DROP TABLE workspace_group_mappings;
ALTER TABLE workspace_group_mappings_v20 RENAME TO workspace_group_mappings;
CREATE INDEX idx_workspace_group_mappings_group ON workspace_group_mappings(oidc_group);

CREATE TABLE workspace_invites_v20 (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    invited_email TEXT,
    role TEXT NOT NULL CHECK (role IN ('admin', 'developer', 'viewer')),
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    max_uses INTEGER,
    uses_count INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
);
INSERT INTO workspace_invites_v20 (
    id, workspace_id, token_hash, invited_email, role, created_by,
    max_uses, uses_count, expires_at, revoked_at, created_at
)
SELECT id, workspace_id, token_hash, invited_email,
       CASE role WHEN 'editor' THEN 'developer' ELSE role END, created_by,
       max_uses, uses_count, expires_at, revoked_at, created_at
FROM workspace_invites;
DROP TABLE workspace_invites;
ALTER TABLE workspace_invites_v20 RENAME TO workspace_invites;
CREATE INDEX idx_workspace_invites_workspace ON workspace_invites(workspace_id);
"#;

const PG_V21_LOCK: i64 = 0x7a38_7275_6e15;

async fn apply_pg_v21(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V21_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 21")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    // Row-level security is forced since V20; without the bypass the UPDATEs see no rows.
    sqlx::query("SELECT set_config('z8run.rls_bypass', 'on', true)")
        .execute(&mut *tx)
        .await?;
    for stmt in &split_statements(PG_MIGRATION_V21) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|error| StorageError::Migration(format!("V21 failed: {error}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (21, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v20(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 20")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let outcome: Result<(), StorageError> = async {
        let applied: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 20")
                .fetch_optional(&mut *conn)
                .await?;
        if applied.is_some() {
            sqlx::query("ROLLBACK").execute(&mut *conn).await?;
            return Ok(());
        }
        for stmt in &split_statements(SQLITE_MIGRATION_V20) {
            sqlx::query(migration_statement(stmt))
                .execute(&mut *conn)
                .await
                .map_err(|error| StorageError::Migration(format!("V20 failed: {error}")))?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (20, ?1)")
            .bind(now)
            .execute(&mut *conn)
            .await?;
        sqlx::query("COMMIT").execute(&mut *conn).await?;
        Ok(())
    }
    .await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

/// PostgreSQL V22 part 1: nullable slug column (ADR 0021). The runner then
/// backfills slugs from Rust with the shared `slug` helper, so SQLite and
/// PostgreSQL derive identical slugs, and applies `PG_MIGRATION_V22_FINALIZE`.
pub const PG_MIGRATION_V22: &str = r#"
ALTER TABLE workspaces ADD COLUMN slug TEXT;
"#;

/// PostgreSQL V22 part 2: every workspace has a unique, valid slug.
pub const PG_MIGRATION_V22_FINALIZE: &str = r#"
ALTER TABLE workspaces ALTER COLUMN slug SET NOT NULL;
ALTER TABLE workspaces ADD CONSTRAINT workspaces_slug_check CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$');
CREATE UNIQUE INDEX idx_workspaces_slug ON workspaces(slug);
"#;

/// SQLite V21: `workspaces.slug TEXT NOT NULL UNIQUE` (ADR 0021). SQLite cannot
/// add `NOT NULL` to a column, so the table is rebuilt with foreign keys off,
/// like V6. The runner inserts the slugged rows between the two parts.
pub const SQLITE_MIGRATION_V21: &str = r#"
CREATE TABLE workspaces_v21 (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    slug TEXT NOT NULL
);
"#;

pub const SQLITE_MIGRATION_V21_FINALIZE: &str = r#"
DROP TABLE workspaces;
ALTER TABLE workspaces_v21 RENAME TO workspaces;
CREATE UNIQUE INDEX idx_workspaces_slug ON workspaces(slug);
"#;

/// Workspaces without a slug yet, personal ones tagged with their owner's username.
fn slug_inputs(
    workspaces: &[(String, String)],
    users: Vec<(String, String)>,
) -> Result<Vec<crate::slug::SlugInput>, StorageError> {
    let mut personal = std::collections::HashMap::new();
    for (user_id, username) in users {
        personal.insert(personal_workspace_for(&user_id), username);
    }
    workspaces
        .iter()
        .map(|(id, name)| {
            let id = uuid::Uuid::parse_str(id)
                .map_err(|e| StorageError::Migration(format!("workspace id {id}: {e}")))?;
            Ok(crate::slug::SlugInput {
                id,
                name: name.clone(),
                username: personal.remove(&id),
            })
        })
        .collect()
}

const PG_V22_LOCK: i64 = 0x7a38_7275_6e16;

async fn apply_pg_v22(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V22_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 22")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    // Row-level security is forced since V20; without the bypass the backfill sees no rows.
    sqlx::query("SELECT set_config('z8run.rls_bypass', 'on', true)")
        .execute(&mut *tx)
        .await?;
    let fail = |error: sqlx::Error| StorageError::Migration(format!("V22 failed: {error}"));
    for stmt in &split_statements(PG_MIGRATION_V22) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(fail)?;
    }
    let workspaces: Vec<(String, String)> =
        sqlx::query_as("SELECT id, name FROM workspaces ORDER BY created_at, id")
            .fetch_all(&mut *tx)
            .await?;
    let users: Vec<(String, String)> = sqlx::query_as("SELECT id, username FROM users")
        .fetch_all(&mut *tx)
        .await?;
    for (id, slug) in crate::slug::backfill_slugs(slug_inputs(&workspaces, users)?) {
        sqlx::query("UPDATE workspaces SET slug = $1 WHERE id = $2")
            .bind(slug)
            .bind(id.to_string())
            .execute(&mut *tx)
            .await?;
    }
    for stmt in &split_statements(PG_MIGRATION_V22_FINALIZE) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(fail)?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (22, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// PostgreSQL V23: row-level security policies read the `q8run.*` session settings
/// (rename from z8run, ADR 0025). Tables keep ENABLE/FORCE from V20.
pub const PG_MIGRATION_V23: &str = r#"
DROP POLICY IF EXISTS z8run_workspace_isolation ON flows;
CREATE POLICY q8run_workspace_isolation ON flows FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON credentials;
CREATE POLICY q8run_workspace_isolation ON credentials FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON connections;
CREATE POLICY q8run_workspace_isolation ON connections FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON hook_routes;
CREATE POLICY q8run_workspace_isolation ON hook_routes FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON flow_deployments;
CREATE POLICY q8run_workspace_isolation ON flow_deployments FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON workspace_members;
CREATE POLICY q8run_workspace_isolation ON workspace_members FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON deployment_revisions;
CREATE POLICY q8run_workspace_isolation ON deployment_revisions FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON integration_accounts;
CREATE POLICY q8run_workspace_isolation ON integration_accounts FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON integration_bindings;
CREATE POLICY q8run_workspace_isolation ON integration_bindings FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON integration_runs;
CREATE POLICY q8run_workspace_isolation ON integration_runs FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON integration_receipts;
CREATE POLICY q8run_workspace_isolation ON integration_receipts FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON workspace_group_mappings;
CREATE POLICY q8run_workspace_isolation ON workspace_group_mappings FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON workspace_invites;
CREATE POLICY q8run_workspace_isolation ON workspace_invites FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON workspace_openapi_specs;
CREATE POLICY q8run_workspace_isolation ON workspace_openapi_specs FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON flow_jobs;
CREATE POLICY q8run_workspace_isolation ON flow_jobs FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON flow_schedules;
CREATE POLICY q8run_workspace_isolation ON flow_schedules FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON workspace_presence;
CREATE POLICY q8run_workspace_isolation ON workspace_presence FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON resonate_promises;
CREATE POLICY q8run_workspace_isolation ON resonate_promises FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON resonate_callback_nonces;
CREATE POLICY q8run_workspace_isolation ON resonate_callback_nonces FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON flyte_runs;
CREATE POLICY q8run_workspace_isolation ON flyte_runs FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON workspaces;
CREATE POLICY q8run_workspace_isolation ON workspaces FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR id = (SELECT current_setting('q8run.workspace_id', true)));

DROP POLICY IF EXISTS z8run_workspace_isolation ON executions;
CREATE POLICY q8run_workspace_isolation ON executions FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM flows f WHERE f.id = executions.flow_id))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM flows f WHERE f.id = executions.flow_id));

DROP POLICY IF EXISTS z8run_workspace_isolation ON hook_slots;
CREATE POLICY q8run_workspace_isolation ON hook_slots FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM flows f WHERE f.id = hook_slots.flow_id))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM flows f WHERE f.id = hook_slots.flow_id));

DROP POLICY IF EXISTS z8run_workspace_isolation ON integration_keys;
CREATE POLICY q8run_workspace_isolation ON integration_keys FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM integration_bindings b WHERE b.q8_binding_id = integration_keys.binding_id))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM integration_bindings b WHERE b.q8_binding_id = integration_keys.binding_id));

DROP POLICY IF EXISTS z8run_workspace_isolation ON integration_nonces;
CREATE POLICY q8run_workspace_isolation ON integration_nonces FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM integration_bindings b WHERE b.q8_binding_id = integration_nonces.binding_id))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR EXISTS (SELECT 1 FROM integration_bindings b WHERE b.q8_binding_id = integration_nonces.binding_id));
"#;

const PG_V23_LOCK: i64 = 0x7a38_7275_6e17;

async fn apply_pg_v23(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V23_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 23")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V23) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|error| StorageError::Migration(format!("V23 failed: {error}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (23, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v21(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 21")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    // Dropping `workspaces` with foreign keys on would cascade-delete its children.
    let (fk_was_on,): (i64,) = sqlx::query_as("PRAGMA foreign_keys")
        .fetch_one(&mut *conn)
        .await?;
    sqlx::query("PRAGMA foreign_keys = OFF")
        .execute(&mut *conn)
        .await?;
    let outcome = sqlite_v21_in_tx(&mut conn).await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    let restored = sqlx::query(if fk_was_on == 1 {
        "PRAGMA foreign_keys = ON"
    } else {
        "PRAGMA foreign_keys = OFF"
    })
    .execute(&mut *conn)
    .await;
    outcome?;
    restored?;
    Ok(())
}

async fn sqlite_v21_in_tx(conn: &mut sqlx::SqliteConnection) -> Result<(), StorageError> {
    let fail = |error: sqlx::Error| StorageError::Migration(format!("V21 failed: {error}"));
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 21")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        sqlx::query("ROLLBACK").execute(&mut *conn).await?;
        return Ok(());
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V21) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(fail)?;
    }
    let workspaces: Vec<(String, String, String)> =
        sqlx::query_as("SELECT id, name, created_at FROM workspaces ORDER BY created_at, id")
            .fetch_all(&mut *conn)
            .await?;
    let users: Vec<(String, String)> = sqlx::query_as("SELECT id, username FROM users")
        .fetch_all(&mut *conn)
        .await?;
    let names: Vec<(String, String)> = workspaces
        .iter()
        .map(|(id, name, _)| (id.clone(), name.clone()))
        .collect();
    let slugs: std::collections::HashMap<uuid::Uuid, String> =
        crate::slug::backfill_slugs(slug_inputs(&names, users)?)
            .into_iter()
            .collect();
    for (id, name, created_at) in workspaces {
        let slug = &slugs[&uuid::Uuid::parse_str(&id).expect("id was parsed by slug_inputs")];
        sqlx::query(
            "INSERT INTO workspaces_v21 (id, name, created_at, slug) VALUES (?1, ?2, ?3, ?4)",
        )
        .bind(id)
        .bind(name)
        .bind(created_at)
        .bind(slug)
        .execute(&mut *conn)
        .await
        .map_err(fail)?;
    }
    for stmt in &split_statements(SQLITE_MIGRATION_V21_FINALIZE) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *conn)
            .await
            .map_err(fail)?;
    }
    let violations: Vec<sqlx::sqlite::SqliteRow> = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&mut *conn)
        .await?;
    if !violations.is_empty() {
        return Err(StorageError::Migration(format!(
            "V21 aborted: {} foreign-key violation(s)",
            violations.len()
        )));
    }
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (21, ?1)")
        .bind(now)
        .execute(&mut *conn)
        .await?;
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    Ok(())
}

/// Each statement is split from a compile-time migration constant, not user input.
fn migration_statement(statement: &str) -> sqlx::AssertSqlSafe<&str> {
    sqlx::AssertSqlSafe(statement)
}

/// Helper: split SQL into individual statements, strip comments.
fn split_statements(sql: &str) -> Vec<String> {
    sql.split(';')
        .map(|chunk| {
            chunk
                .lines()
                .filter(|line| !line.trim().starts_with("--"))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

/// PostgreSQL V24: workspace audit log (ADR 0027). Append-only by repository
/// contract; row-level security scopes it like the other tenant tables.
pub const PG_MIGRATION_V24: &str = r#"
CREATE TABLE audit_events (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    actor_user_id TEXT,
    actor_name TEXT,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    target_name TEXT,
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_audit_events_workspace_time ON audit_events(workspace_id, created_at DESC, id DESC);

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY q8run_workspace_isolation ON audit_events FOR ALL
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)))
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));
"#;

/// SQLite V22: workspace audit log (ADR 0027).
pub const SQLITE_MIGRATION_V22: &str = r#"
CREATE TABLE audit_events (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    actor_user_id TEXT,
    actor_name TEXT,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    target_name TEXT,
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE INDEX idx_audit_events_workspace_time ON audit_events(workspace_id, created_at DESC, id DESC);
"#;

const PG_V24_LOCK: i64 = 0x7a38_7275_6e18;

async fn apply_pg_v24(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V24_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 24")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V24) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|error| StorageError::Migration(format!("V24 failed: {error}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (24, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v22(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 22")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let outcome: Result<(), StorageError> = async {
        let applied: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 22")
                .fetch_optional(&mut *conn)
                .await?;
        if applied.is_some() {
            sqlx::query("ROLLBACK").execute(&mut *conn).await?;
            return Ok(());
        }
        for stmt in &split_statements(SQLITE_MIGRATION_V22) {
            sqlx::query(migration_statement(stmt))
                .execute(&mut *conn)
                .await
                .map_err(|error| StorageError::Migration(format!("V22 failed: {error}")))?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (22, ?1)")
            .bind(now)
            .execute(&mut *conn)
            .await?;
        sqlx::query("COMMIT").execute(&mut *conn).await?;
        Ok(())
    }
    .await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

/// PostgreSQL V25: the audit log gets separate SELECT and INSERT policies, so
/// the application role can neither update nor delete events (ADR 0027). The
/// `ON DELETE CASCADE` from `workspaces` is a referential action and is not
/// subject to row security.
pub const PG_MIGRATION_V25: &str = r#"
DROP POLICY IF EXISTS q8run_workspace_isolation ON audit_events;
CREATE POLICY q8run_audit_select ON audit_events FOR SELECT
  USING ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));
CREATE POLICY q8run_audit_insert ON audit_events FOR INSERT
  WITH CHECK ((SELECT current_setting('q8run.rls_bypass', true)) = 'on' OR workspace_id = (SELECT current_setting('q8run.workspace_id', true)));
"#;

/// SQLite V23: triggers make `audit_events` append-only. Rows can only go
/// away with their workspace (the cascade runs after the workspace row is gone).
pub const SQLITE_MIGRATION_V23: &str = r#"
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
BEGIN
    SELECT RAISE(ABORT, 'audit_events is append-only');
END;

CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
WHEN EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id)
BEGIN
    SELECT RAISE(ABORT, 'audit_events is append-only');
END;
"#;

const PG_V25_LOCK: i64 = 0x7a38_7275_6e19;

async fn apply_pg_v25(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(PG_V25_LOCK)
        .execute(&mut *tx)
        .await?;
    let applied: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 25")
            .fetch_optional(&mut *tx)
            .await?;
    if applied.is_some() {
        tx.rollback().await?;
        return Ok(());
    }
    for stmt in &split_statements(PG_MIGRATION_V25) {
        sqlx::query(migration_statement(stmt))
            .execute(&mut *tx)
            .await
            .map_err(|error| StorageError::Migration(format!("V25 failed: {error}")))?;
    }
    sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (25, NOW())")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn apply_sqlite_v23(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    let mut conn = pool.acquire().await?;
    let applied: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 23")
            .fetch_optional(&mut *conn)
            .await?;
    if applied.is_some() {
        return Ok(());
    }
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;
    let outcome: Result<(), StorageError> = async {
        let applied: Option<(i64,)> =
            sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 23")
                .fetch_optional(&mut *conn)
                .await?;
        if applied.is_some() {
            sqlx::query("ROLLBACK").execute(&mut *conn).await?;
            return Ok(());
        }
        // Trigger bodies contain `;`, so they are executed as whole statements.
        for stmt in SQLITE_MIGRATION_V23
            .split("\n\n")
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            sqlx::query(sqlx::AssertSqlSafe(stmt.to_owned()))
                .execute(&mut *conn)
                .await
                .map_err(|error| StorageError::Migration(format!("V23 failed: {error}")))?;
        }
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (23, ?1)")
            .bind(now)
            .execute(&mut *conn)
            .await?;
        sqlx::query("COMMIT").execute(&mut *conn).await?;
        Ok(())
    }
    .await;
    if outcome.is_err() && sqlx::query("ROLLBACK").execute(&mut *conn).await.is_err() {
        conn.close_on_drop();
    }
    outcome
}

/// Run migrations on a PostgreSQL pool.
pub async fn run_pg_migrations(pool: &sqlx::PgPool) -> Result<(), StorageError> {
    tracing::info!("Checking PostgreSQL migrations...");

    sqlx::query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL
        )",
    )
    .execute(pool)
    .await?;

    let applied_v1: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 1")
            .fetch_optional(pool)
            .await?;

    if applied_v1.is_none() {
        tracing::info!("Applying PostgreSQL migration V1...");

        for stmt in &split_statements(PG_MIGRATION_V1) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (1, NOW())")
            .execute(pool)
            .await?;

        tracing::info!("PostgreSQL migration V1 applied successfully");
    } else {
        tracing::debug!("PostgreSQL migration V1 already applied");
    }

    let applied_v2: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 2")
            .fetch_optional(pool)
            .await?;

    if applied_v2.is_none() {
        tracing::info!("Applying PostgreSQL migration V2...");

        for stmt in &split_statements(PG_MIGRATION_V2) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (2, NOW())")
            .execute(pool)
            .await?;

        tracing::info!("PostgreSQL migration V2 applied successfully");
    } else {
        tracing::debug!("PostgreSQL migration V2 already applied");
    }

    let applied_v3: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 3")
            .fetch_optional(pool)
            .await?;

    if applied_v3.is_none() {
        tracing::info!("Applying PostgreSQL migration V3...");

        for stmt in &split_statements(PG_MIGRATION_V3) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (3, NOW())")
            .execute(pool)
            .await?;

        tracing::info!("PostgreSQL migration V3 applied successfully");
    } else {
        tracing::debug!("PostgreSQL migration V3 already applied");
    }

    let applied_v4: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 4")
            .fetch_optional(pool)
            .await?;

    if applied_v4.is_none() {
        tracing::info!("Applying PostgreSQL migration V4...");

        for stmt in &split_statements(PG_MIGRATION_V4) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (4, NOW())")
            .execute(pool)
            .await?;

        tracing::info!("PostgreSQL migration V4 applied successfully");
    } else {
        tracing::debug!("PostgreSQL migration V4 already applied");
    }

    let applied_v5: Option<(i32,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 5")
            .fetch_optional(pool)
            .await?;

    if applied_v5.is_none() {
        tracing::info!("Applying PostgreSQL migration V5...");

        for stmt in &split_statements(PG_MIGRATION_V5) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (5, NOW())")
            .execute(pool)
            .await?;

        tracing::info!("PostgreSQL migration V5 applied successfully");
    } else {
        tracing::debug!("PostgreSQL migration V5 already applied");
    }

    apply_pg_v6(pool).await?;
    apply_pg_v7(pool).await?;
    apply_pg_v8(pool).await?;
    apply_pg_v9(pool).await?;
    apply_pg_v10(pool).await?;
    apply_pg_v11(pool).await?;
    apply_pg_v12(pool).await?;
    apply_pg_v13(pool).await?;
    apply_pg_v14(pool).await?;
    apply_pg_v15(pool).await?;
    apply_pg_v16(pool).await?;
    apply_pg_v17(pool).await?;
    apply_pg_v18(pool).await?;
    apply_pg_v19(pool).await?;
    apply_pg_v20(pool).await?;
    apply_pg_v21(pool).await?;
    apply_pg_v22(pool).await?;
    apply_pg_v23(pool).await?;
    apply_pg_v24(pool).await?;
    apply_pg_v25(pool).await?;

    Ok(())
}

/// Run migrations on a SQLite pool.
pub async fn run_sqlite_migrations(pool: &sqlx::SqlitePool) -> Result<(), StorageError> {
    tracing::info!("Checking SQLite migrations...");

    sqlx::query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at TEXT NOT NULL
        )",
    )
    .execute(pool)
    .await?;

    let applied_v1: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 1")
            .fetch_optional(pool)
            .await?;

    if applied_v1.is_none() {
        tracing::info!("Applying SQLite migration V1...");

        for stmt in &split_statements(SQLITE_MIGRATION_V1) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?1)")
            .bind(&now)
            .execute(pool)
            .await?;

        tracing::info!("SQLite migration V1 applied successfully");
    } else {
        tracing::debug!("SQLite migration V1 already applied");
    }

    let applied_v2: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 2")
            .fetch_optional(pool)
            .await?;

    if applied_v2.is_none() {
        tracing::info!("Applying SQLite migration V2...");

        for stmt in &split_statements(SQLITE_MIGRATION_V2) {
            match sqlx::query(migration_statement(stmt)).execute(pool).await {
                Ok(_) => {}
                Err(e) => {
                    // For SQLite, some statements like ALTER TABLE ADD COLUMN may fail
                    // if the column already exists. Log and continue.
                    tracing::debug!("Migration statement possibly already applied: {}", e);
                }
            }
        }

        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)")
            .bind(&now)
            .execute(pool)
            .await?;

        tracing::info!("SQLite migration V2 applied successfully");
    } else {
        tracing::debug!("SQLite migration V2 already applied");
    }

    let applied_v3: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 3")
            .fetch_optional(pool)
            .await?;

    if applied_v3.is_none() {
        tracing::info!("Applying SQLite migration V3...");

        for stmt in &split_statements(SQLITE_MIGRATION_V3) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?1)")
            .bind(&now)
            .execute(pool)
            .await?;

        tracing::info!("SQLite migration V3 applied successfully");
    } else {
        tracing::debug!("SQLite migration V3 already applied");
    }

    let applied_v4: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 4")
            .fetch_optional(pool)
            .await?;

    if applied_v4.is_none() {
        tracing::info!("Applying SQLite migration V4...");

        for stmt in &split_statements(SQLITE_MIGRATION_V4) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?1)")
            .bind(&now)
            .execute(pool)
            .await?;

        tracing::info!("SQLite migration V4 applied successfully");
    } else {
        tracing::debug!("SQLite migration V4 already applied");
    }

    let applied_v5: Option<(i64,)> =
        sqlx::query_as("SELECT version FROM schema_migrations WHERE version = 5")
            .fetch_optional(pool)
            .await?;

    if applied_v5.is_none() {
        tracing::info!("Applying SQLite migration V5...");

        for stmt in &split_statements(SQLITE_MIGRATION_V5) {
            sqlx::query(migration_statement(stmt))
                .execute(pool)
                .await
                .map_err(|e| StorageError::Migration(format!("Failed to execute: {}", e)))?;
        }

        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("INSERT INTO schema_migrations (version, applied_at) VALUES (5, ?1)")
            .bind(&now)
            .execute(pool)
            .await?;

        tracing::info!("SQLite migration V5 applied successfully");
    } else {
        tracing::debug!("SQLite migration V5 already applied");
    }

    apply_sqlite_v6(pool).await?;
    apply_sqlite_v7(pool).await?;
    apply_sqlite_v8(pool).await?;
    apply_sqlite_v9(pool).await?;
    apply_sqlite_v10(pool).await?;
    apply_sqlite_v11(pool).await?;
    apply_sqlite_v12(pool).await?;
    apply_sqlite_v13(pool).await?;
    apply_sqlite_v14(pool).await?;
    apply_sqlite_v15(pool).await?;
    apply_sqlite_v16(pool).await?;
    apply_sqlite_v17(pool).await?;
    apply_sqlite_v18(pool).await?;
    apply_sqlite_v19(pool).await?;
    apply_sqlite_v20(pool).await?;
    apply_sqlite_v21(pool).await?;
    apply_sqlite_v22(pool).await?;
    apply_sqlite_v23(pool).await?;

    Ok(())
}

#[cfg(test)]
mod integration_schema_tests {
    use super::*;

    #[tokio::test]
    async fn sqlite_fresh_migrations_create_generic_integration_tables() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        run_sqlite_migrations(&pool).await.unwrap();

        let version: i64 = sqlx::query_scalar("SELECT MAX(version) FROM schema_migrations")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(version, 23);

        for table in [
            "integration_accounts",
            "integration_bindings",
            "integration_keys",
            "integration_nonces",
            "integration_receipts",
            "integration_runs",
            "workspace_openapi_specs",
            "flow_jobs",
            "flow_schedules",
            "hook_slots",
            "workspace_presence",
            "resonate_promises",
            "resonate_callback_nonces",
            "audit_events",
        ] {
            let exists: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            )
            .bind(table)
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(exists, 1, "missing {table}");
        }
    }

    /// V21 on a V20 database: usernames with spaces or upper case, names that
    /// collide, and a name with no usable characters all get valid, unique slugs.
    #[tokio::test]
    async fn sqlite_v21_backfills_valid_unique_workspace_slugs() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        run_sqlite_migrations(&pool).await.unwrap();
        // Rewind to the V20 shape (the audit log came after it; dropping its
        // table drops its triggers, which refer to `workspaces`).
        for sql in [
            "DROP TABLE audit_events",
            "DELETE FROM schema_migrations WHERE version IN (22, 23)",
            "DROP INDEX idx_workspaces_slug",
            "ALTER TABLE workspaces DROP COLUMN slug",
            "DELETE FROM schema_migrations WHERE version = 21",
        ] {
            sqlx::query(sql).execute(&pool).await.unwrap();
        }
        let now = chrono::Utc::now().to_rfc3339();
        let mut personal = Vec::new();
        // Distinct creation times: the earliest workspace keeps the unsuffixed slug.
        for (i, username) in ["Alice Smith", "bob-smith", "Bob  SMITH"]
            .into_iter()
            .enumerate()
        {
            let now = (chrono::Utc::now() + chrono::Duration::seconds(i as i64)).to_rfc3339();
            let id = uuid::Uuid::now_v7().to_string();
            sqlx::query(
                "INSERT INTO users (id, email, username, roles, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, 'user', ?4, ?4)",
            )
            .bind(&id)
            .bind(format!("{id}@example.test"))
            .bind(username)
            .bind(&now)
            .execute(&pool)
            .await
            .unwrap();
            let ws = personal_workspace_for(&id).to_string();
            sqlx::query(
                "INSERT INTO workspaces (id, name, created_at) VALUES (?1, 'Personal', ?2)",
            )
            .bind(&ws)
            .bind(&now)
            .execute(&pool)
            .await
            .unwrap();
            sqlx::query(
                "INSERT INTO workspace_members (workspace_id, user_id, role, created_at) \
                 VALUES (?1, ?2, 'owner', ?3)",
            )
            .bind(&ws)
            .bind(&id)
            .bind(&now)
            .execute(&pool)
            .await
            .unwrap();
            personal.push(ws);
        }
        let mut named = Vec::new();
        for name in ["Team", "team", "日本語"] {
            let ws = uuid::Uuid::now_v7().to_string();
            sqlx::query("INSERT INTO workspaces (id, name, created_at) VALUES (?1, ?2, ?3)")
                .bind(&ws)
                .bind(name)
                .bind(&now)
                .execute(&pool)
                .await
                .unwrap();
            named.push(ws);
        }

        run_sqlite_migrations(&pool).await.unwrap();

        let slug = |id: String| {
            let pool = pool.clone();
            async move {
                sqlx::query_scalar::<_, String>("SELECT slug FROM workspaces WHERE id = ?1")
                    .bind(id)
                    .fetch_one(&pool)
                    .await
                    .unwrap()
            }
        };
        assert_eq!(slug(personal[0].clone()).await, "u-alice-smith");
        assert_eq!(slug(personal[1].clone()).await, "u-bob-smith");
        let collided = slug(personal[2].clone()).await;
        assert!(collided.starts_with("u-bob-smith-"), "{collided}");
        assert_eq!(slug(named[0].clone()).await, "team");
        assert!(slug(named[1].clone()).await.starts_with("team-"));
        assert!(slug(named[2].clone()).await.starts_with("w-"));

        let all: Vec<String> = sqlx::query_scalar("SELECT slug FROM workspaces")
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(all.len(), 6);
        assert!(all.iter().all(|s| crate::slug::is_valid_slug(s)), "{all:?}");
        let unique: std::collections::HashSet<_> = all.iter().collect();
        assert_eq!(unique.len(), all.len());
        // Members survived the table rebuild (foreign keys were off during the swap).
        let members: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workspace_members")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(members, 3);
        let version: i64 = sqlx::query_scalar("SELECT MAX(version) FROM schema_migrations")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(version, 23);
        assert!(sqlx::query(
            "INSERT INTO workspaces (id, name, created_at, slug) VALUES ('x', 'x', 'x', NULL)"
        )
        .execute(&pool)
        .await
        .is_err());
    }
}
