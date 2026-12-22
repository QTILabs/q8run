---
title: Configuration reference
description: Every Q8_* environment variable and CLI flag that q8run reads, with defaults and meaning.
---

# Configuration reference

q8run is configured with environment variables and a few CLI flags. Defaults below are the values in the code; the Docker Compose file and the Helm chart set some of them differently (noted where it matters).

## How values are loaded

Highest precedence first:

1. Real environment variables and CLI flags.
2. `.env` in the working directory.
3. `<data dir>/q8run.env`, written by `q8run init`.

`q8run.env` never overrides a variable that is already set. Quotes are not allowed in its values; percent-encode them (for example `'` as `%27`).

:::warning
Variables marked **secret** hold credentials. Keep them out of images, logs and version control. See [Secrets](#secrets).
:::

Boolean variables read by q8run accept `1`, `true` or `yes` (case-insensitive) unless noted. Numeric limits that must be positive fall back to their default when unset, empty, unparsable or zero, unless noted.

## CLI flags

Global flags go before the subcommand.

| Flag | Env | Default | Meaning |
|---|---|---|---|
| `--log-level` | `Q8_LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn` or `error`. |
| `--data-dir` | `Q8_DATA_DIR` | `./data`; per-user folder with no subcommand and for `init` | Data directory. |
| `serve -p, --port` | `Q8_PORT` | `7700` | HTTP/WebSocket port. |
| `serve --bind` | `Q8_BIND` | `0.0.0.0` | Bind address (`127.0.0.1` in desktop mode). |
| `serve --db-url`, `migrate --db-url` | `Q8_DB_URL` | SQLite file `<data dir>/q8run.db` | `sqlite://…` or `postgres://…`. **Secret** when it contains a password. |
| `init --db-url` | none | asks | Database URL to save instead of asking. |
| `init --port` | none | asks (7700) | Port to save instead of asking. |
| `init --force` | none | off | Replace an existing `q8run.env` without asking. |
| `plugin install --approve` | none | off | Grant the capabilities the manifest requests. See [plugins.md](plugins.md). |

## Core

| Name | Default | Meaning |
|---|---|---|
| `Q8_PORT` | `7700` | Listen port. |
| `Q8_BIND` | `0.0.0.0` | Listen address. |
| `Q8_DATA_DIR` | see above | Holds the SQLite database, `secrets/`, `plugins/` and `q8run.env`. |
| `Q8_DB_URL` | SQLite in the data dir | Database for q8run itself. `postgres://` requires `Q8_JWT_SECRET`. |
| `Q8_LOG_LEVEL` | `info` | Log level. |
| `Q8_NO_BROWSER` | unset | `1`, `true` or `yes`: desktop mode does not open the browser. |
| `Q8_PUBLIC_BASE_URL` | unset | Public origin of the deployment (no path, query or fragment). Used for invite links, OIDC callbacks and integration provisioning, and an `https` value turns on the Secure cookie. |
| `Q8_PUBLIC_PORT` | `80` in `.env.example` | Host port that Docker Compose publishes for nginx. Read by Compose only, not by q8run. |
| `POSTGRES_PASSWORD` | `q8run_secret` in `docker-compose.yml` | Password used to build `Q8_DB_URL` in Compose. **Secret.** Read by Compose only. |

## Secrets

| Name | Default | Meaning |
|---|---|---|
| `Q8_JWT_SECRET` | generated | **Secret.** Signs sessions. Required with PostgreSQL. With SQLite it is generated once into `<data dir>/secrets/jwt.key` if unset. Generate with `openssl rand -base64 32`. |
| `Q8_VAULT_SECRET` | see meaning | **Secret.** Encrypts the credential vault. If unset it falls back to `Q8_JWT_SECRET` when that is set, otherwise to a key generated into `<data dir>/secrets/vault.key`. |

Empty values count as unset. With PostgreSQL, startup refuses a secret that is `change-me-in-production` or shorter than 16 characters. With SQLite it only warns.

:::warning
Losing the vault key makes every stored credential unreadable. Back up `secrets/vault.key` (or keep `Q8_VAULT_SECRET` safe), and do not change it on a running install.
:::

## Security, CORS, rate limits and proxies

| Name | Default | Meaning |
|---|---|---|
| `Q8_COOKIE_SECURE` | off in code; `true` in Compose | Mark the session cookie `Secure`. Accepts `1`, `true`, `TRUE`, `yes`. Also turned on when `Q8_PUBLIC_BASE_URL` is `https`. Set `false` only to reach the app over plain HTTP from another machine. |
| `Q8_CORS_ORIGINS` | unset | Comma-separated allowed browser origins. Unset means permissive CORS and a startup warning. Also used by the CSRF origin check on cookie-authenticated writes. |
| `Q8_RATE_LIMIT_API` | `100` | Requests per window per IP for API routes. `0` disables the limiter. |
| `Q8_RATE_LIMIT_AUTH` | `20` | Same, for auth routes. |
| `Q8_RATE_LIMIT_HOOK` | `200` | Same, for `/hook/*` routes. |
| `Q8_RATE_LIMIT_WINDOW` | `60` | Window length in seconds. |
| `Q8_TRUST_PROXY` | `false` in code; `true` in Compose | Read `X-Forwarded-For` for the client IP. Enable only when the backend is not directly reachable. |
| `Q8_TRUSTED_PROXIES` | loopback and private ranges | Comma-separated IPs or CIDRs of your proxies. Used only when `Q8_TRUST_PROXY` is on. |
| `Q8_HOOK_MAX_BODY_BYTES` | `1048576` | Largest webhook request body. |
| `Q8_HOOK_MAX_CONCURRENCY` | `10` | Concurrent webhook executions per flow. |
| `Q8_HOOK_TIMEOUT_SECS` | `10` | How long a webhook caller waits for the flow's `http-out` response. |

## Egress policy (outbound connections from flows)

Applies to nodes that connect out (HTTP request, AI, database, MQTT and others). See [nodes.md](nodes.md).

| Name | Default | Meaning |
|---|---|---|
| `Q8_EGRESS_POLICY` | `strict` | `strict` refuses loopback, private, link-local, metadata and other non-public addresses, including DNS answers and redirect hops. `permissive` disables filtering. Any other value logs a warning and uses `strict`. |
| `Q8_EGRESS_ALLOW` | empty | Exceptions in strict mode: comma-separated IPs, CIDRs or hostnames. |
| `Q8_EGRESS_MAX_RESPONSE_BYTES` | `10485760` | Largest outbound response body (10 MiB). |

## Database node

Limits for flows that use the database node. These are separate from q8run's own `Q8_DB_URL`.

| Name | Default | Meaning |
|---|---|---|
| `Q8_DB_SQLITE_DIR` | unset | Directory flow SQLite files must live in under the strict policy. Unset allows only in-memory SQLite. Never point it at `Q8_DATA_DIR`. |
| `Q8_DB_QUERY_TIMEOUT_SECS` | `30` | Per-query time limit. |
| `Q8_DB_MAX_ROWS` | `1000` | Maximum rows returned per query. |

## Plugin limits

Per call into a WASM plugin. A manifest can ask for less memory, never more. See [plugins.md](plugins.md).

| Name | Default | Meaning |
|---|---|---|
| `Q8_PLUGIN_MAX_MEMORY_MB` | `128` | Memory limit. |
| `Q8_PLUGIN_FUEL` | `2000000000` | CPU budget in fuel units (about WASM instructions). |
| `Q8_PLUGIN_TIMEOUT_MS` | `5000` | Wall-clock limit. |
| `Q8_PLUGIN_MAX_CONCURRENCY` | CPU cores (4 if unknown) | Plugin calls running at once across the server. |

## OIDC single sign-on

OIDC turns on when the provider settings are present. `Q8_OIDC_REDIRECT_URI` must equal `<Q8_PUBLIC_BASE_URL>/api/v1/auth/oidc/callback`. See [authentication-and-workspaces.md](authentication-and-workspaces.md).

| Name | Default | Meaning |
|---|---|---|
| `Q8_OIDC_ISSUER` | unset | Issuer URL (must be secure; no query or fragment). |
| `Q8_OIDC_CLIENT_ID` | unset | Client ID. |
| `Q8_OIDC_CLIENT_SECRET` | unset | **Secret.** Client secret. |
| `Q8_OIDC_REDIRECT_URI` | unset | Callback URL registered at the provider. |
| `Q8_PUBLIC_BASE_URL` | unset | Also required for OIDC (see Core). |
| `Q8_OIDC_SCOPES` | empty | Extra space-separated scopes after `openid email`. At most 10. |
| `Q8_OIDC_GROUPS_CLAIM` | `groups` | ID-token claim holding group names (1-64 characters). |
| `Q8_OIDC_ONLY` | `false` | Disable local password login and registration. Requires OIDC to be configured. Unset it and restart to recover. |
| `Q8_OIDC_AUTO_PROVISION` | `true` | Create users on first OIDC sign-in. Accepts `true/1/yes` and `false/0/no`; anything else fails startup. |
| `Q8_OIDC_AUTO_LINK` | unset | JSON array of `{"issuer","subject","user_id"}`; issuer must equal `Q8_OIDC_ISSUER`. Links that exact verified identity to the existing user when that user's email matches. Invalid JSON, unknown fields, other issuers, blank subjects, nil or duplicate entries fail startup; setting it without OIDC fails startup. |
| `Q8_OIDC_BUTTON_LABEL` | `Continue with single sign-on` | Sign-in button text (1-64 characters). |

## Cluster mode

| Name | Default | Meaning |
|---|---|---|
| `Q8_CLUSTER_MODE` | `false` | `true` or `false` only; anything else fails startup. `true` requires PostgreSQL and an empty local `plugins/` directory. The Helm chart sets it to `true` when `replicaCount` is above 1 and rejects it in `extraEnv`. See [deployment-kubernetes.md](deployment-kubernetes.md). |

## Service URLs (set by the Helm chart)

Server defaults used when a node leaves its server URL blank. The chart also adds their hosts to `Q8_EGRESS_ALLOW`.

| Name | Default | Meaning |
|---|---|---|
| `Q8_RESONATE_URL` | unset | Default Resonate server URL. The chart sets it from `config.resonateUrl`, or to the in-chart Resonate service when `resonate.enabled`. |
| `Q8_DUCKLE_URL` | unset | Default Duckle server URL. The chart sets it from `config.duckleUrl`. |

## Script runner (set by the Helm chart)

Script jobs run in Kubernetes. The chart owns these variables and rejects them in `extraEnv`.

| Name | Default | Meaning |
|---|---|---|
| `Q8_SCRIPTS_ENABLED` | unset | Must be exactly `true` to read the image settings. The chart always sets it from `scripts.enabled`. |
| `Q8_SCRIPT_IMAGE_TS` | unset | TypeScript runner image. Must be pinned by digest; otherwise it is ignored with a warning. |
| `Q8_SCRIPT_IMAGE_PY` | unset | Python runner image, same rule. |
| `Q8_SCRIPT_IMAGE_BASH` | unset | Bash runner image, same rule. |

## Build time

| Name | Default | Meaning |
|---|---|---|
| `Q8_UI_DIST` | `frontend/dist` | Directory of the built web UI embedded by `cargo build --features embed-ui`. |

See also: [getting-started.md](getting-started.md), [../status.md](../status.md).
