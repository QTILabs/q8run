# 0015: Cluster plugin store

Status: proposed

## Context

Supersedes: [ADR 0003](0003-kubernetes-helm-deployment.md), the bullet "The chart manages `Z8_CLUSTER_MODE`; when enabled, runtime startup requires PostgreSQL and an empty local plugin directory." (only its plugin-directory clause).

Plugins exist only as files under `<Z8_DATA_DIR>/plugins/<name>/`. Cluster mode refuses a non-empty local plugin directory and the chart disables persistence for more than one replica, so plugins cannot be used with replicas. The blueprint (§2.1 "Database & Plugin Storage", §5.1 "Stateless Worker Scaling") expects stateless workers that share one plugin store.

## Decision

- Migration V19 adds a `plugins` table (name, manifest, wasm bytes, manifest and wasm SHA-256, install time).
- With `Z8_CLUSTER_MODE=true`, `z8run plugin install|remove|list` read and write that table in PostgreSQL (`Z8_DB_URL`). Install still validates and approves locally in a temp directory, then stores the approved artifact. No HTTP upload API is added.
- At startup each pod writes the stored artifacts, with the stored approval hashes (not recomputed), to a temp directory and loads them through the existing registry. Bytes that do not match the pinned hashes are not loaded.
- A stray non-empty local plugin directory remains a startup error in cluster mode.

## Consequences

- Plugin changes need a rollout restart of all pods; there is no hot reload.
- Approval is pinned by the stored SHA-256 values; `plugin approve` is not available in cluster mode (reinstall with `--approve`).
- SQLite gets the table for schema parity only; nothing reads it.
