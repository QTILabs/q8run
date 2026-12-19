# 0025: Rename z8run to q8run

Status: accepted

## Context

This fork is published under its own name. Keeping the z8run identifiers would mix the two products in crate names, environment variables, cookies, images and the plugin ABI.

## Decision

Every product identity is renamed from z8run to q8run: crates (`q8run-*`), the binary, `Q8_*` environment variables, the Helm chart, the `ghcr.io/qtilabs/q8run-api` image, the repository `QTILabs/q8run`, cookies, token prefixes and the UI. The first release is `0.1.0`.

- ADRs 0001-0024 keep the old name and paths as history.
- Wire names change: headers `x-q8-*`, field and column `q8_binding_id`, cookies `q8_session` and `q8_oidc_state_*`, invite prefix `q8inv_`.
- The plugin ABI import module is `q8` and exports are `q8_alloc`, `q8_dealloc`, `q8_process`, `q8_configure`, `q8_validate`, `q8_node_type`.
- PostgreSQL migration V23 recreates the 25 row-level security policies as `q8run_workspace_isolation`, reading the `q8run.workspace_id` and `q8run.rls_bypass` settings. Migrations V1-V22 are unchanged in behaviour for the names that existing databases hold (`z8run.*` settings, policy name), and the UUIDv5 seeds (`z8run:personal:`, `z8run:orphan:`) stay unchanged so derived IDs do not move.

## Consequences

- Breaking for z8run deployments: environment variables, cookies (users sign in again), plugin binaries (rebuild against the `q8` ABI), connector headers and the image name all change.
- Migrations are not an upgrade path from a z8run database: V1-V22 now create the `q8_binding_id` column, so a database created by z8run needs a manual column rename.
- Crates are not yet published to crates.io.
