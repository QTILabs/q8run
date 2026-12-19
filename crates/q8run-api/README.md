# q8run-api

HTTP/WebSocket server for [q8run](https://github.com/QTILabs/q8run), built on [Axum](https://github.com/tokio-rs/axum).

## Overview

`q8run-api` exposes the q8run engine as a web service with:

- **REST API** - CRUD for flows, credential vault, import/export
- **WebSocket** - real-time streaming of execution events
- **Webhook endpoints** - trigger flows via HTTP with HMAC signature validation
- **JWT authentication** - user registration, login, and protected routes
- **Rate limiting** - configurable per-IP token bucket (API, auth, hooks)

## REST API

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/v1/health` | Health check |
| `GET` | `/api/v1/info` | Server information |
| `GET` | `/api/v1/w/{slug}/flows` | List all flows |
| `POST` | `/api/v1/w/{slug}/flows` | Create a new flow |
| `GET` | `/api/v1/w/{slug}/flows/{id}` | Get flow by ID |
| `PUT` | `/api/v1/w/{slug}/flows/{id}` | Update flow |
| `DELETE` | `/api/v1/w/{slug}/flows/{id}` | Delete flow |
| `POST` | `/api/v1/w/{slug}/flows/{id}/start` | Start flow execution |
| `POST` | `/api/v1/w/{slug}/flows/{id}/stop` | Stop flow execution |
| `GET` | `/api/v1/w/{slug}/flows/{id}/export` | Export flow as JSON |
| `POST` | `/api/v1/w/{slug}/flows/import` | Import flow from JSON |
| `GET` | `/api/v1/w/{slug}/vault` | List credential keys |
| `POST` | `/api/v1/w/{slug}/vault` | Store a credential |
| `DELETE` | `/api/v1/w/{slug}/vault/{key}` | Delete a credential |
| `POST` | `/api/v1/auth/register` | Register user |
| `POST` | `/api/v1/auth/login` | Login |

## WebSocket

Connect to `ws://localhost:7700/ws/engine?workspace={slug}` to receive real-time execution events:

```json
{"event": "NodeCompleted", "node_id": "llm-1", "duration_ms": 1200}
```

## Webhooks

Trigger flows via HTTP:

```bash
curl -X POST http://localhost:7700/hook/{workspace_slug}/{flow_id}/my-path \
  -H "Content-Type: application/json" \
  -d '{"message": "hello"}'
```

## Rate limiting

| Endpoint | Default limit |
|----------|--------------|
| API routes | 100 req/min |
| Auth routes | 20 req/min |
| Hook routes | 200 req/min |

Configurable via `Q8_RATE_LIMIT_API`, `Q8_RATE_LIMIT_AUTH`, `Q8_RATE_LIMIT_HOOK` env vars.

## Usage

```toml
[dependencies]
q8run-api = "0.1"
```

```rust
use q8run_api::build_router;

let app = build_router(app_state).await;
let listener = tokio::net::TcpListener::bind("0.0.0.0:7700").await?;
axum::serve(listener, app).await?;
```

## License

Apache-2.0 OR MIT
