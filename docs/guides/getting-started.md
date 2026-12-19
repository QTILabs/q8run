---
title: Getting started
description: Install and run q8run, sign in, build a first flow with a webhook trigger, and find where data and secrets live.
---

# Getting started

q8run serves the flow editor and its API on one port (default `7700`). Pick one way to run it, then follow [First sign-in](#first-sign-in).

| Option | Database | Good for |
|---|---|---|
| [Standalone binary](#standalone-binary-desktop-mode) | SQLite (or PostgreSQL via `q8run init`) | Trying it out, single user |
| [Docker Compose](#docker-compose) | PostgreSQL you provide | A server install |
| [From source](#from-source) | SQLite or PostgreSQL | Development |
| Kubernetes | PostgreSQL | See [deployment-kubernetes.md](deployment-kubernetes.md) |

## Standalone binary (desktop mode)

Download the file for your platform from [Releases](https://github.com/QTILabs/q8run/releases) (`q8run-windows-x86_64.zip`, `q8run-macos-arm64`, `q8run-linux-x86_64`; each has a `.sha256`). Then run it:

```bash
chmod +x q8run-linux-x86_64   # macOS and Linux only
./q8run-linux-x86_64
```

With no subcommand q8run runs in desktop mode: it listens on `127.0.0.1` only, keeps all data in a per-user folder, and opens the editor in your browser. If it is already running, it only opens the browser. Set `Q8_NO_BROWSER=1` to skip opening it.

| OS | Data folder |
|---|---|
| Windows | `%APPDATA%\q8run` |
| macOS | `~/Library/Application Support/q8run` |
| Linux | `$XDG_DATA_HOME/q8run`, else `~/.local/share/q8run` |

:::note
The binaries are not code-signed, so the first start shows an OS warning. Compare the `.sha256` before bypassing it. The README lists the steps per OS.
:::

## Docker Compose

```bash
git clone https://github.com/QTILabs/q8run.git
cd q8run
cp .env.example .env
# edit .env: set Q8_JWT_SECRET, Q8_VAULT_SECRET and POSTGRES_PASSWORD
docker compose up -d
```

`make docker-up`, `make docker-down` and `make docker-logs` wrap the same commands.

What the Compose file starts:

- `q8run` (image `ghcr.io/qtilabs/q8run-api`): the server, with the data directory on the `q8run_data` volume mounted at `/data`.
- `nginx` (image `ghcr.io/qtilabs/q8run-nginx`): the only published port, `${Q8_PUBLIC_PORT:-80}` on the host. It speaks plain HTTP and expects TLS to end upstream (see `deploy/nginx.conf`).

:::warning
The Compose file does not start a database. It points `Q8_DB_URL` at `postgres://q8run:<POSTGRES_PASSWORD>@host.docker.internal:5432/q8run`, so you need a PostgreSQL server reachable from the container on the host's port 5432, with a `q8run` user and database. With PostgreSQL, `Q8_JWT_SECRET` is required and secrets shorter than 16 characters or equal to `change-me-in-production` are refused at startup.
:::

Compose sets `Q8_COOKIE_SECURE=true`. Browsers still send Secure cookies to `http://localhost`, but to reach the app over plain HTTP from another machine you must set `Q8_COOKIE_SECURE=false`. All variables are listed in [configuration.md](configuration.md).

## From source

You need Rust 1.94+ and [Bun](https://bun.sh) 1.4+.

```bash
git clone https://github.com/QTILabs/q8run.git
cd q8run
bun install --cwd frontend --frozen-lockfile && bun run --cwd frontend build
cargo build --release --features embed-ui
./target/release/q8run
```

Without `--features embed-ui` the binary serves only the API. For editor development run `make serve` (API on 7700) and `bun run --cwd frontend dev` (editor on port 5173, proxying to the API).

## CLI commands

| Command | What it does |
|---|---|
| `q8run` | Desktop mode (see above). |
| `q8run init` | Ask for the database (SQLite file or PostgreSQL URL) and port, check that the database works, and save the answers to `<data dir>/q8run.env`. Flags: `--db-url`, `--port`, `--force`. |
| `q8run serve` | Server mode: binds `0.0.0.0`, data in `./data`. Flags: `-p/--port`, `--bind`, `--db-url`. |
| `q8run migrate` | Run database migrations. |
| `q8run plugin list\|install\|approve\|remove\|scan` | Manage WASM plugins. See [plugins.md](plugins.md). |
| `q8run validate flow.json` | Validate a flow file. |
| `q8run info` | Show system information. |

Flags and their environment variables are in [configuration.md](configuration.md#cli-flags).

## SQLite or PostgreSQL

| | SQLite | PostgreSQL |
|---|---|---|
| Selected by | default when `Q8_DB_URL` is unset (`<data dir>/q8run.db`) | `Q8_DB_URL=postgres://…` |
| Secrets | generated into `<data dir>/secrets/` if not set | `Q8_JWT_SECRET` required; set `Q8_VAULT_SECRET` too |
| Multiple replicas | no | yes, with `Q8_CLUSTER_MODE` (see [deployment-kubernetes.md](deployment-kubernetes.md)) |

To switch a desktop install, run `q8run init --db-url postgres://user:pass@host:5432/q8run`; for PostgreSQL it generates secrets into `q8run.env` if none are saved. Migrations run on server start; `q8run migrate` runs them on demand.

## First sign-in

Open `http://localhost:7700` (or your Compose host). On the sign-in page choose **Create one** and register with an email, a username of at least 3 characters and a password of at least 8 characters. Your account gets a personal workspace named `u-<username>`. Roles, invites, other workspaces and single sign-on are covered in [authentication-and-workspaces.md](authentication-and-workspaces.md).

Sessions are an HttpOnly cookie, not a token in the response body.

## Build a flow and trigger it with a webhook

1. In the editor, create a new flow.
2. Add a webhook trigger node (`http-in` or `webhook`), and set its path (for example `/hello`) and method (default `POST`). Add a node that does something you can see, such as a `debug` node or an `http-out` response; see [nodes.md](nodes.md).
3. Connect the nodes and save.
4. **Start** the flow. Starting a flow registers its webhook routes; a flow that is not started returns `404` from its hook URL.
5. Call it:

```bash
curl -X POST http://localhost:7700/hook/u-alice/<flow-id>/hello \
  -H "Content-Type: application/json" \
  -d '{"hello": "world"}'
```

The URL is `/hook/<workspace-slug>/<flow-id>/<path>`. Replace `u-alice` with your workspace slug (`GET /api/v1/workspaces` lists yours) and `<flow-id>` with the flow's ID.

Things that matter for webhooks:

- The method and path must match a started trigger exactly, otherwise the response is `404`.
- A trigger with auth type `none` accepts anyone who knows the URL. Set an auth type on the trigger for anything exposed.
- Webhook body size, per-flow concurrency, response timeout and rate limits are configurable (see [configuration.md](configuration.md#security-cors-rate-limits-and-proxies)). Defaults: 1 MiB, 10 concurrent runs per flow, 10 seconds, 200 requests per 60 seconds per IP.

## Health and readiness

| Endpoint | Meaning |
|---|---|
| `GET /api/v1/health` | Process is up. No authentication. |
| `GET /api/v1/ready` | `200 {"status":"ready"}` only while the database answers, else `503`. |

```bash
curl http://localhost:7700/api/v1/health
curl http://localhost:7700/api/v1/ready
```

## Where data and secrets live

Everything is under the data directory (`Q8_DATA_DIR` or `--data-dir`):

| Path | Contents |
|---|---|
| `q8run.db` | SQLite database (when not using PostgreSQL). |
| `secrets/jwt.key` | Generated session-signing key, unless `Q8_JWT_SECRET` is set. |
| `secrets/vault.key` | Generated credential-vault key, unless `Q8_VAULT_SECRET` or `Q8_JWT_SECRET` is set. |
| `plugins/` | Installed WASM plugins. |
| `q8run.env` | Answers saved by `q8run init`. May contain a database password and secrets; keep it private. |

:::warning
Back up the data directory, especially `secrets/vault.key`. Without it the credentials stored in the vault cannot be decrypted. Do not commit `.env` or `q8run.env`.
:::

## Next steps

- [configuration.md](configuration.md): every environment variable and flag.
- [authentication-and-workspaces.md](authentication-and-workspaces.md): users, roles and SSO.
- [deployment-kubernetes.md](deployment-kubernetes.md): Helm install.
- [../status.md](../status.md): what is implemented and verified today.
