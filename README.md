<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/logo/q8run-wordmark-light.svg"><img src="assets/logo/q8run-wordmark-dark.svg" alt="q8run" width="220" /></picture></p>

<h3 align="center">Open-Source Visual Flow Engine</h3>

<p align="center">q8run is a fork of <a href="https://github.com/z8run/z8run">z8run</a>.</p>

<p align="center">
  Build and run visual workflows for automation, data processing, and AI.<br/>
  Self-hosted, with a Rust engine and a SolidJS editor.
</p>

<p align="center">
  <a href="https://github.com/QTILabs/q8run/actions/workflows/ci.yml"><img src="https://github.com/QTILabs/q8run/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/QTILabs/q8run/releases"><img src="https://img.shields.io/github/v/release/QTILabs/q8run?style=flat-square&color=06B6D4" alt="Release" /></a>
  <a href="https://github.com/QTILabs/q8run/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0%20%2F%20MIT-blue?style=flat-square" alt="License" /></a>
  <a href="https://github.com/QTILabs/q8run/stargazers"><img src="https://img.shields.io/github/stars/QTILabs/q8run?style=flat-square" alt="Stars" /></a>
  <a href="https://crates.io/crates/q8run"><img src="https://img.shields.io/crates/v/q8run?style=flat-square&color=e6522c" alt="Crates.io" /></a>
  <a href="https://github.com/QTILabs/q8run/pkgs/container/q8run-api"><img src="https://img.shields.io/badge/ghcr.io-q8run--api-2496ED?style=flat-square&logo=docker" alt="Docker" /></a>
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> | <a href="docs/guides/README.md">User Guides</a>
</p>

<p align="center">
  <video src="https://github.com/user-attachments/assets/2e31fe06-8d7f-455c-bc2a-57b4c07d5778" controls preload="metadata" width="800"></video><br/>
  <a href="https://github.com/user-attachments/assets/2e31fe06-8d7f-455c-bc2a-57b4c07d5778">Open the full demo video</a> · <a href="https://raw.githubusercontent.com/QTILabs/q8run/assets/readme-demo/q8run-flow-demo.mp4">Download from assets branch</a>
</p>

---

## Why q8run?

q8run is an open-source visual flow engine built from the ground up in **Rust** for performance, safety, and extensibility. Inspired by tools like Node-RED and n8n, q8run is designed for developers who need real-time automation with a modern stack.

**Key principles:**

- **Fast** - Rust + Tokio async runtime, compiled to native code
- **Visual** - Drag-and-drop node editor with real-time WebSocket sync
- **Extensible** - WebAssembly plugin sandbox (write plugins in any language that compiles to WASM)
- **Lightweight** - Single binary, embedded SQLite, no external database server needed to get started
- **Secure** - AES-256-GCM credential vault, JWT auth, sandboxed plugin execution

## Comparison

| Feature | q8run | Node-RED | n8n |
|---|:---:|:---:|:---:|
| Language | Rust | Node.js | Node.js |
| Visual editor | Yes | Yes | Yes |
| Self-hosted | Yes | Yes | Yes |
| WASM plugins | Yes | No | No |
| AI nodes (LLM, embeddings, agents) | 12 built-in | Community | Limited |
| Credential vault (AES-256-GCM) | Built-in | Separate | Built-in |
| Single binary deploy | Yes | No | No |
| Open source | Apache-2.0 / MIT | Apache-2.0 | Sustainable Use |

## What you can build

- Connect webhooks, schedules, databases, and APIs with a drag-and-drop editor.
- Map JSON in the Function node using input-field autocomplete and a live output preview. Inspect past runs and per-node results on the canvas.
- Use workspace-scoped flows and credentials with local sign-in or optional OIDC.
- Run a single binary with SQLite, or deploy with PostgreSQL using Docker Compose or Helm. Extend the node palette with sandboxed WASM plugins.

## Quick Start

### Standalone binary (Windows, macOS, Linux)

One file with the editor built in: no Docker, Node.js or database server
needed. Download it from [Releases](https://github.com/QTILabs/q8run/releases):

| Platform | File |
|---|---|
| Windows x86_64 | `q8run-windows-x86_64.zip` (contains `q8run.exe`) |
| macOS Apple Silicon | `q8run-macos-arm64` |
| Linux x86_64 | `q8run-linux-x86_64` |

Each file has a `.sha256` next to it to verify the download.

Run the downloaded binary for your platform:

```bash
./q8run-linux-x86_64          # macOS: ./q8run-macos-arm64; Windows: .\q8run.exe
```

It opens the editor at `http://localhost:7700` in your browser; create an
account with **Create one** on the sign-in page. Started this way, q8run:

- listens on `127.0.0.1` only, so other machines on your network can't reach it;
- stores everything (SQLite database, keys, plugins) in your user folder:
  `%APPDATA%\q8run` on Windows, `~/Library/Application Support/q8run` on
  macOS, `~/.local/share/q8run` on Linux;
- if it is already running, just opens the browser again.

To use PostgreSQL, another SQLite file or another port, run the setup once:

```bash
q8run init
```

It asks, checks that the database works, and saves the answers for later
starts (`--db-url`, `--port` and `--force` skip the questions).

> **The binaries are not code-signed yet**, so the first start shows a warning:
> - **Windows:** SmartScreen says "Windows protected your PC". Click
>   **More info → Run anyway**.
> - **macOS:** right-click the file → **Open**, then **Open** again. Or, from a
>   terminal: `xattr -d com.apple.quarantine q8run-macos-arm64 && chmod +x q8run-macos-arm64`.
> - **Linux:** `chmod +x q8run-linux-x86_64`.
>
> Compare the `.sha256` before bypassing the warning.

Back up the data folder, in particular `secrets/vault.key`: without it, the
credentials stored in the vault can't be decrypted.

### From Source

**Requirements:** [Rust](https://rustup.rs/) 1.94+ and [Bun](https://bun.sh) 1.4+ (for the frontend)

```bash
git clone https://github.com/QTILabs/q8run.git
cd q8run
bun install --cwd frontend --frozen-lockfile && bun run --cwd frontend build
cargo build --release --features embed-ui
./target/release/q8run        # desktop mode, as above
```

Without `--features embed-ui` the binary serves only the API, and the editor
runs from the Vite dev server (`bun run --cwd frontend dev`, port 5173),
which proxies to the API on port 7700.

### With Docker

```bash
git clone https://github.com/QTILabs/q8run.git
cd q8run
cp .env.example .env          # set Q8_JWT_SECRET, Q8_VAULT_SECRET, and POSTGRES_PASSWORD
docker compose up -d
```

Pre-built images are available on [GHCR](https://github.com/QTILabs/q8run/pkgs/container/q8run-api):

```bash
docker pull ghcr.io/qtilabs/q8run-api:latest
docker pull ghcr.io/qtilabs/q8run-nginx:latest
```

Open `http://localhost` (or use the host port set by `Q8_PUBLIC_PORT`).
Compose needs a reachable PostgreSQL server; it does not start one. See
[Docker Compose setup](docs/guides/getting-started.md#docker-compose) for the
database and network requirements.

> **TLS / production deployment:** the bundled Nginx config (`deploy/nginx.conf`)
> listens on plain HTTP (port 80) and assumes TLS is terminated **upstream**
> (Cloudflare, a load balancer, or an ingress). It ships a baseline
> Content-Security-Policy (tune it per deployment) and a **commented-out**
> `Strict-Transport-Security` (HSTS) header — enable HSTS only once TLS is
> served end-to-end. To terminate TLS in Nginx itself, add a `443 ssl` server
> block with your certs and redirect `80 -> 443`; see the header comments in
> `deploy/nginx.conf`.

### Test the API

```bash
curl --fail http://localhost:7700/api/v1/health
curl --fail http://localhost:7700/api/v1/ready
```

These URLs use the standalone server port. With Compose, use the published
Nginx port instead. Flow and workspace APIs require a signed-in session; see
[Authentication and workspaces](docs/guides/authentication-and-workspaces.md).

## Architecture

q8run is organized as a Rust workspace with focused crates:

```
q8run/
├── crates/
│   ├── q8run-core       # Flow engine, DAG validation, scheduler, built-in nodes
│   ├── q8run-storage    # SQLite / PostgreSQL persistence layer
│   ├── q8run-runtime    # WASM plugin sandbox (wasmtime)
│   └── q8run-api        # REST + WebSocket server (Axum)
├── bins/
│   └── q8run-cli        # q8run binary (serves the editor with --features embed-ui)
├── frontend/            # Solid + TypeScript visual editor
│   ├── src/features/    # Editor canvas, node palette, config panel
│   ├── src/state/       # Editor, engine and auth state
│   └── src/lib/         # Node definitions, utilities
└── Cargo.toml           # Workspace root
```

### How it works

1. **Flows** are directed acyclic graphs (DAGs) of nodes connected by typed ports
2. **Nodes** process messages and pass them to connected outputs
3. **The scheduler** compiles flows into parallel execution plans using topological ordering
4. **Plugins** run with CPU, time and memory limits. No host I/O is available by default; approved plugins can make HTTP requests to declared hosts.
5. **The editor** receives live execution events over a WebSocket scoped to the signed-in user's workspace.

## CLI

```bash
q8run                                  # Desktop mode: 127.0.0.1, per-user data folder, opens the browser
q8run init                             # Choose the database (SQLite/PostgreSQL) and port
q8run serve                            # Server mode: 0.0.0.0, ./data (Docker, services)
q8run serve -p 8080                    # Custom port
q8run migrate                          # Run database migrations
q8run plugin list                      # List installed plugins
q8run plugin install ./csv-parser.wasm # Install a plugin from .wasm file
q8run plugin install ./json-transform/ # Install from directory with manifest.toml
q8run plugin remove csv-parser         # Uninstall a plugin by name
q8run plugin scan                      # Scan plugin directory
q8run validate flow.json               # Validate a flow file
q8run info                             # Show system information
```

### Plugins

Plugins are WebAssembly modules that become nodes in the editor, under
**Plugins** in the node palette. Install one with `q8run plugin install` and
restart q8run to load it.

A plugin exports `memory`, `q8_alloc(size) -> ptr` and
`q8_process(ptr, len) -> ptr`. `q8_process` receives the message payload as
JSON and returns a pointer to a 4-byte little-endian length followed by a JSON
array of outputs, e.g. `[{"port": "output", "payload": {...}}]`. Optional
exports: `q8_configure(ptr, len) -> i32` (receives the node config),
`q8_validate() -> i32` and `q8_dealloc(ptr, len)`.

A bare `.wasm` file gets one `input` and one `output` port. For named ports or
editable settings, install a directory with a `manifest.toml`:

```toml
name = "row-scorer"            # node type: lowercase letters, digits, - and _
version = "1.0.0"
description = "Scores rows"
author = "you"
category = "transform"
wasm_file = "row_scorer.wasm"  # inside the plugin directory
inputs = [{ name = "rows", type = "array", required = true }]
outputs = [{ name = "scored", type = "array" }]

[config]                       # default settings, editable in the editor
threshold = 5
```

Only `manifest.toml` and the module are copied on install. Names of built-in
nodes (e.g. `http-request`) are refused. Each call runs under
`Q8_PLUGIN_FUEL`, `Q8_PLUGIN_TIMEOUT_MS` and `Q8_PLUGIN_MAX_MEMORY_MB`; a
manifest can lower its memory limit (`[capabilities] memory_limit_mb`) but not
raise it.

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `Q8_PORT` | `7700` | HTTP/WebSocket port |
| `Q8_BIND` | `0.0.0.0` (`127.0.0.1` in desktop mode) | Bind address |
| `Q8_DATA_DIR` | `./data` (per-user folder in desktop mode and `init`) | Data directory (database, keys, plugins, `q8run.env` from `init`) |
| `Q8_DB_URL` | SQLite auto | Database URL (`sqlite://` or `postgres://`) |
| `Q8_LOG_LEVEL` | `info` | Log level (trace, debug, info, warn, error) |
| `Q8_JWT_SECRET` | - | Required with PostgreSQL. With SQLite, generated once and stored in `<data dir>/secrets/jwt.key` if unset. Generate with `openssl rand -base64 32` |
| `Q8_VAULT_SECRET` | - | Encryption key for the credential vault. Falls back to `Q8_JWT_SECRET` when that is set, else generated once in `<data dir>/secrets/vault.key` |
| `Q8_NO_BROWSER` | - | Set to `1` so desktop mode doesn't open the browser |
| `POSTGRES_PASSWORD` | - | Password for the PostgreSQL user (Docker deployment) |

Precedence: real environment variables, then `.env` in the working directory,
then `<data dir>/q8run.env` written by `q8run init`. See
[`.env.example`](.env.example) for the rest: rate limits and proxy trust,
outbound (egress) policy for flows, database node limits and webhook limits.

## API

### REST Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/v1/health` | Health check |
| `GET` | `/api/v1/info` | Server information |
| `GET` | `/api/v1/workspaces` | Workspaces you belong to, with their `slug` and your role |
| `POST` | `/api/v1/workspaces` | Create a workspace; the slug is derived from the name unless you send a valid `slug` (`422`) that is free (`409`) |
| `GET` | `/api/v1/w/{slug}/flows` | List flows with revision and last-editor metadata |
| `POST` | `/api/v1/w/{slug}/flows` | Create a new flow |
| `GET` | `/api/v1/w/{slug}/flows/{id}` | Get flow by ID, including its revision |
| `PUT` | `/api/v1/w/{slug}/flows/{id}` | Update flow; requires `expected_version`; stale saves return `409` |
| `DELETE` | `/api/v1/w/{slug}/flows/{id}` | Delete a flow |
| `POST` | `/api/v1/w/{slug}/flows/{id}/start` | Start flow execution |
| `POST` | `/api/v1/w/{slug}/flows/{id}/stop` | Stop flow execution |
| `POST` | `/api/v1/w/{slug}/mcp/tools` | Discover MCP tools for the workspace; developer, admin or owner only; does not invoke tools |
| `GET` | `/api/v1/w/{slug}/openapi-specs` | List OpenAPI specs in the workspace |
| `POST` | `/api/v1/w/{slug}/openapi-specs` | Import an OpenAPI JSON spec (2 MiB maximum; developer, admin or owner only) |
| `GET` | `/api/v1/w/{slug}/openapi-specs/{id}/operations` | Read a workspace spec's operations |
| `DELETE` | `/api/v1/w/{slug}/openapi-specs/{id}` | Delete a workspace spec (developer, admin or owner only) |

Everything below `/api/v1/w/{slug}/` (flows, MCP discovery, OpenAPI specs, vault, connector bindings, members, invites and group mappings) is scoped to the workspace named by `{slug}`: `^[a-z0-9][a-z0-9-]{0,62}$`, `u-<username>` for personal workspaces. A slug is only a label: the server checks your live membership on every request, and an unknown slug and a workspace you are not in both return `404`.

Flow updates must send the `expected_version` (the `revision` returned by the latest list/detail response). A stale save returns `409` with `current_revision` and `updated_by`.

MCP discovery accepts `{ "serverUrl": "https://…", "bearerToken": "vault:<key>" }`; an optional bearer token may also be supplied directly by API clients. The editor stores credentials as workspace vault references; endpoint URLs with userinfo are rejected. Discovery is capped at 1,000 tools and 1 MiB of tool-list response data.

OpenAPI imports accept JSON only, with a 2 MiB upload limit and a 2,000-operation parser limit. Parser expansion is capped at 200 parameters per list and operation, 20,000 materialized parameter instances, and 8 MiB estimated output. Specs are workspace-scoped; nodes keep operation snapshots so library edits do not change saved flows. Credentials use workspace vault references; remote `$ref` values are never fetched, and OpenAPI requests do not follow redirects.

### WebSocket

Connect to `ws://localhost:7700/ws/engine?workspace={slug}` (required, `400` without it; `404` when the slug is unknown or you are not a member) to receive workspace-scoped execution events as JSON (`flow_started`, `node_completed`, `flow_stopped`, ...). The connection uses the session cookie. Editors send `{"type":"presence.join","flow_id":"<uuid>"}` and `{"type":"presence.leave","flow_id":"<uuid>"}` to track advisory presence, for up to 16 flows per connection. Presence is process-local with SQLite and shared across replicas with PostgreSQL.

## Built-in Nodes

See the [node reference](docs/guides/nodes.md) for the complete list, configuration keys, and outputs. Highlights include:

| Category | Examples |
|---|---|
| Triggers and flow control | HTTP In, Webhook Trigger, Cron Trigger, If/Else, Switch, Loop, Delay |
| Data | Function, JSON Transform, Mapper, Database (PostgreSQL, MySQL, SQLite), CSV, Aggregator, ZEN Decision |
| Connectivity | HTTP Request and Response, MQTT, MCP Tool, OpenAPI Operation, Duckle, Flyte 2, Resonate |
| AI and integrations | LLM, Embeddings, AI Agent, Conversation Memory, Twilio, WhatsApp, HubSpot and Salesforce CRM |

MySQL is available to the Database node, not as q8run's own storage backend.
Script jobs and external services require their own configuration. See the
[user guides](docs/guides/README.md) and [project status](docs/status.md) for
setup requirements and what has been verified.

## Roadmap

- [x] Core engine with DAG validation and topological scheduling
- [x] REST API (Axum 0.8)
- [x] SQLite / PostgreSQL persistence
- [x] Visual node editor (Solid, solid-flow, Tailwind)
- [x] Built-in node catalog (see [nodes](docs/guides/nodes.md))
- [x] Real-time WebSocket execution events
- [x] Namespaced hook routes (`/hook/{workspace_slug}/{flow_id}/{path}`)
- [x] Smart config UI (dropdowns, password fields, code editors)
- [x] PostgreSQL storage; MySQL database-node connections
- [x] Flow management, import/export, authentication, and credential vault
- [x] WASM plugin execution (wasmtime sandbox with capabilities)
- [x] Docker deployment (multi-stage build, GHCR registry)
- [x] CI/CD pipeline (GitHub Actions: build, test, deploy, release)
- [x] Plugin install/remove CLI (`q8run plugin install`, `q8run plugin remove`)
- [x] Standalone binary with embedded editor, including Windows
- [x] Helm chart for Kubernetes (PostgreSQL-backed multi-replica opt-in)
- [ ] Flow duplication
- [ ] MySQL storage adapter (MySQL is available to the Database node)
- [ ] Plugin marketplace
- [ ] Local-environment integrations (roadmap only; see ADR 0002)

See [project status](docs/status.md) for verification limits. Planned items
are not shipped features.

## Contributing

q8run is in early development. Contributions, ideas, and feedback are welcome!

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## Security

If you discover a security vulnerability, please email **q8run@qti.co.id** instead of opening a public issue. We take security seriously and will respond promptly.

## License

q8run is dual-licensed under [Apache 2.0](LICENSE-APACHE) and [MIT](LICENSE). You may choose either license.

## Support

- Email: [q8run@qti.co.id](mailto:q8run@qti.co.id)

---

<p align="center">
  Built with Rust and a lot of coffee.<br/><br/>
  If you find q8run useful, please consider giving it a <a href="https://github.com/QTILabs/q8run">star on GitHub</a> - it helps others discover the project.
</p>
