# q8run-cli

Main CLI binary for [q8run](https://github.com/QTILabs/q8run). Wires together all crates to provide a single executable for running the server, managing plugins, and validating flows.

## Installation

### From crates.io

```bash
cargo install q8run-cli
```

### From source

```bash
git clone https://github.com/QTILabs/q8run.git
cd q8run
cargo build --release --bin q8run
```

### With Docker

```bash
docker pull ghcr.io/qtilabs/q8run-api:latest
docker run -p 7700:7700 ghcr.io/qtilabs/q8run-api:latest
```

## Commands

```bash
q8run serve                            # Start the server (default port 7700)
q8run serve -p 8080                    # Custom port
q8run migrate                          # Run database migrations
q8run plugin list                      # List installed plugins
q8run plugin install ./my-plugin.wasm  # Install a WASM plugin
q8run plugin install ./plugin-dir/     # Install from directory with manifest.toml
q8run plugin remove my-plugin          # Remove a plugin
q8run plugin scan                      # Scan plugin directory
q8run validate flow.json               # Validate a flow file (DAG check)
q8run info                             # Show version and system info
```

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `Q8_PORT` | `7700` | HTTP/WebSocket port |
| `Q8_BIND` | `0.0.0.0` | Bind address |
| `Q8_DATA_DIR` | `./data` | Data directory (database, plugins) |
| `Q8_DB_URL` | SQLite auto | Database URL (`sqlite://` or `postgres://`) |
| `Q8_LOG_LEVEL` | `info` | Log level (trace, debug, info, warn, error) |
| `Q8_JWT_SECRET` | - | JWT signing secret (**required** for PostgreSQL) |
| `Q8_VAULT_SECRET` | - | Encryption key for the credential vault |

## Quick start

```bash
cp .env.example .env
q8run serve
```

Open `http://localhost:7700` in your browser to access the visual flow editor.

## License

Apache-2.0 OR MIT
