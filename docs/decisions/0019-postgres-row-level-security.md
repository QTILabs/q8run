# 0019: PostgreSQL row-level security for workspace isolation

Status: accepted

## Context

Workspace isolation in PostgreSQL relied only on `workspace_id` filters in application queries; one missed filter would leak data across workspaces. The blueprint (section 3.2) asks for workspace-scoped vault lookups and isolation. PostgreSQL's [row security policies](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) do not apply to superusers or `BYPASSRLS` roles, and apply to a table owner only with `FORCE ROW LEVEL SECURITY`.

## Decision

- Migration V20 (PostgreSQL only) enables and forces RLS on 25 tenant tables with a `z8run_workspace_isolation` policy. Tables without `workspace_id` (`executions`, `hook_slots`, `integration_keys`, `integration_nonces`) are checked through their parent row; `workspaces` matches its own `id`. Users, OIDC tables, plugins and `schema_migrations` stay global.
- A policy admits a row when `z8run.workspace_id` equals its workspace, or when `z8run.rls_bypass` is `on`. With neither set, no rows are visible (fail-closed).
- `tenant_tx`/`tenant_conn` set the workspace context; `system_tx`/`system_conn` set the bypass for cross-workspace work (workers, scheduler, ingress lookup, sign-in, invites). Transactions use transaction-local settings; connections use session settings that the pool clears in `after_release`, closing the connection if clearing fails. A repository method uses the tenant context when it receives a workspace id, else the system context.
- `PgStorage::migrate` refuses to start when the connected role is a superuser or has `BYPASSRLS`. There is no override.
- Existing `workspace_id` filters stay as defense in depth.

## Consequences

- One or two extra round trips per storage call.
- System paths remain trusted application code; RLS guards against missed filters, not against arbitrary SQL from the application role. The `database` node uses its own user-configured pool and is unaffected.
- Deployments that connect as a superuser must switch to a non-superuser role before upgrading. The CI and test databases use an owning non-superuser role.
- Pools not created by `PgStorage::new` lack the `after_release` reset; raw pools in tests must not be shared with production paths.
- SQLite has no row-level security and keeps application-level filtering only.
