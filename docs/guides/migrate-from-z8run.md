---
title: Migrate from z8run
description: Move an existing z8run database, secrets, plugins and deployment to q8run 0.1.0.
---

# Migrate from z8run

q8run 0.1.0 is a renamed fork of z8run. The data model is the same, so your flows, credentials, users and workspaces can be kept. The database is not converted when q8run starts: run the migration script (or the equivalent manual steps) once, before the first q8run start.

:::warning Back up first
Copy the database and the whole data directory (`secrets/` included) before you start. q8run never deletes your data, and neither does this guide, but a wrong rename is easy to make and slow to undo without a copy.
:::

## Quick path: `q8run migrate-from-z8run`

The `q8run` CLI does step 3 and the env-file part of step 4. Stop z8run, then run it with `--dry-run` first:

```bash
# SQLite: data directory, .db file or sqlite:// URL
q8run migrate-from-z8run --db-url ./data --env-file .env --dry-run
q8run migrate-from-z8run --db-url ./data --env-file .env

# PostgreSQL: table-owner URL. Run pg_dump first; the command changes the database in place.
q8run migrate-from-z8run --db-url "$DATABASE_URL" --env-file .env --yes
```

For SQLite it writes a consistent copy as `q8run.db` next to `z8run.db` and leaves `z8run.db` untouched as your backup. The renamed env file is written as `.env.q8`. The command refuses to overwrite an existing file, and refuses a database that has no `z8_binding_id` column (not a z8run database, or already migrated). It does not touch secrets, Helm values, plugins or connector headers; the sections below cover those. The SQLite path is covered by a unit test; the PostgreSQL path was not run against a real server.

## What changes

| Area | z8run | q8run |
|---|---|---|
| Environment variables | `Z8_*` | `Q8_*` (same names after the prefix) |
| Binary, image, chart | `z8run`, `z8run-api`, `deploy/helm/z8run` | `q8run`, `ghcr.io/qtilabs/q8run-api`, `deploy/helm/q8run` |
| SQLite file | `z8run.db` | `q8run.db` (default) |
| Session and OIDC cookies | `z8_session`, `z8_oidc_state_*` | `q8_session`, `q8_oidc_state_*` (users sign in again) |
| Invite links | `z8inv_…` prefix | `q8inv_…` prefix (open invites created before the move stop working; issue new ones) |
| Connector headers | `x-z8-*` | `x-q8-*` |
| Plugin ABI | module `z8`, exports `z8_*` | module `q8`, exports `q8_*` (plugins must be rebuilt) |
| Database column | `integration_bindings.z8_binding_id` | `integration_bindings.q8_binding_id` |

What does **not** change: workspace, flow and user IDs; hook URLs (`/hook/{slug}/{flow_id}/…`); vault encryption; stored credentials, as long as you keep the same vault secret.

## 1. Stop z8run

Stop every z8run process or pod that uses the database. Do not run both products against one database.

## 2. Keep the secrets

q8run derives its keys the same way z8run did, so the **same secret values keep working**. Losing them makes stored credentials unreadable.

- Set `Q8_JWT_SECRET`, `Q8_VAULT_SECRET` and `Q8_OIDC_CLIENT_SECRET` to the values you used for `Z8_JWT_SECRET`, `Z8_VAULT_SECRET` and `Z8_OIDC_CLIENT_SECRET`.
- If z8run generated the keys itself, copy `<data dir>/secrets/` (`jwt.key`, `vault.key`) into the new data directory. q8run reads the same file names.

## 3. Rename the database column

Migrations V1–V22 are already recorded in your database and do not run again, so the column rename is the one manual step.

::::tabs
:::tab PostgreSQL
Connect as the table owner, then:

```sql
BEGIN;
ALTER TABLE integration_bindings RENAME COLUMN z8_binding_id TO q8_binding_id;
COMMIT;
```

Foreign keys and the `idx_integration_bindings_id_workspace` index follow the column automatically. On first start q8run applies migration V23, which recreates the row-level security policies under the new `q8run.*` setting names.

The database role must still be `NOSUPERUSER NOBYPASSRLS`; q8run refuses to start with a superuser role.
:::
:::tab SQLite
Needs SQLite 3.26 or newer. Rename the file, then the column:

```bash
mv data/z8run.db data/q8run.db
sqlite3 data/q8run.db "ALTER TABLE integration_bindings RENAME COLUMN z8_binding_id TO q8_binding_id;"
```

If you set the database path yourself (`Q8_DB_URL`), point it at the file you renamed. SQLite needs no further migration.
:::
::::

The statements above were tested on SQLite (foreign keys and the unique index followed the renamed column). They were not run against a real z8run PostgreSQL database.

## 4. Move configuration

1. Rename every `Z8_` variable to `Q8_` in your env files, compose files and Helm values. See [Configuration](configuration.md).
2. Helm: install the `q8run` chart. Two values changed name or meaning: `oidc.issuer` is now `oidc.issuerUrl`, and the OIDC redirect URI is derived from the public base URL (`<publicBaseUrl>/api/v1/auth/oidc/callback`). Register that exact callback URL in your Keycloak client. Data lives under `/data`.
3. Use the new image name `ghcr.io/qtilabs/q8run-api`.
4. Update any connector or service that sends `x-z8-*` headers to send `x-q8-*`.

## 5. Rebuild plugins

Plugins built for z8run do not load: the ABI module and export names changed. Rebuild each plugin against the `q8` ABI, then install and approve it again (approval is pinned to the plugin's SHA-256, so a rebuilt binary needs a new approval). See [Plugins](plugins.md).

## 6. Start q8run and check

1. Start q8run with the new configuration.
2. Sign in (everyone is signed out once because the cookie name changed).
3. Open a flow and a workspace; confirm credentials still decrypt by running a flow that uses one.
4. On PostgreSQL, confirm V23 applied: the policies are named `q8run_workspace_isolation`.

If q8run fails to start with a migration or missing-column error, stop it, restore your backup and recheck step 3. Do not edit `schema_migrations` by hand.

## Known limits

- The command and the manual steps above are the supported path; there is no automatic conversion at startup.
- Only a database last run at the final z8run schema (PostgreSQL V22, SQLite V21) was considered. Upgrade an older z8run database with z8run first; renaming the column and letting q8run finish the remaining migrations has not been tried.
- Kubernetes deployment of q8run has not been tested on a live cluster ([status](../status.md)).
