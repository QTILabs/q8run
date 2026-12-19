---
title: WASM plugins
description: How q8run runs operator-approved WebAssembly plugins, the manifest and ABI, the q8.http_fetch host import, resource limits, the plugin CLI and cluster-mode storage.
---

# WASM plugins

Plugins add node types as WebAssembly modules run by wasmtime. They are generic capability plugins, not product connectors ([ADR 0002](../decisions/0002-generic-connectors-and-capability-plugins.md)). Built-in nodes are described in [nodes](nodes.md).

## Trust model

- An unapproved plugin has no host I/O: no filesystem, clock, WASI networking or secrets.
- A manifest that requests capabilities (HTTP hosts, credentials, connector events) is installed only with `--approve`.
- Approval pins the SHA-256 of `manifest.toml` and of the `.wasm` file. If either changes, the plugin is refused at load until an operator re-approves it.
- An approved plugin gets exactly one host import, `q8.http_fetch`, limited to the hosts it declared.

## Install and manage

Plugins live under `<Q8_DATA_DIR>/plugins/<name>/`. Changes need a restart of `q8run serve`.

```bash
# from a directory containing manifest.toml
q8run plugin install ./plugins/my-plugin/
# a plugin that requests capabilities
q8run plugin install ./plugins/my-plugin/ --approve
# a bare module (name derived from the file name)
q8run plugin install ./csv-parser.wasm

q8run plugin list
q8run plugin approve my-plugin     # review and re-pin an installed plugin after an update
q8run plugin remove my-plugin
q8run plugin scan                  # rescan the plugin directory
```

| Command | Effect |
|---|---|
| `install <source> [--approve]` | Validates the manifest and module, copies it into the plugin directory. Refuses a name already installed (remove first) and a name used by a built-in node. Without `--approve`, a manifest requesting capabilities is refused |
| `approve <name>` | Pins the current manifest and module hashes |
| `remove <name>` | Uninstalls |
| `list` | Name, version, description |
| `scan` | Scans and registers plugins in the directory |

A bare `.wasm` file needs a name of lowercase letters, digits, `-` or `_`.

## Manifest (`manifest.toml`)

```toml
name = "echo-api"
version = "0.1.0"
description = "Calls the Echo API"
author = "Example"
license = "MIT"
category = "process"
wasm_file = "echo_api.wasm"

[[inputs]]
name = "input"
type = "any"

[[outputs]]
name = "output"
type = "any"

[capabilities]
http_hosts = ["api.example.com"]
memory_limit_mb = 64

[[credentials]]
name = "api"
hosts = ["api.example.com"]
header = "Authorization"
prefix = "Bearer "

[[events]]
type = "example.created"
source_kind = "example"
subject_fields = ["id"]
```

| Field | Rules |
|---|---|
| `name` | 1 to 64 lowercase letters, digits, `-` or `_`, starting with a letter or digit |
| `version`, `description`, `author`, `category`, `inputs`, `outputs`, `wasm_file` | required; `license`, `icon`, `min_runtime_version`, `[config]` optional |
| `wasm_file` | Relative path inside the plugin directory |
| `capabilities.http_hosts` | Lowercase hostnames, no scheme, port or path; no duplicates |
| `capabilities.memory_limit_mb` | Can only lower the operator limit, never raise it |
| `credentials[]` | `name`, `hosts` (each must be in `http_hosts`), `header`, optional `prefix` (printable ASCII, up to 32 bytes). Headers `host`, `cookie`, `content-length`, `transfer-encoding`, `connection` are forbidden |
| `events[]` | Connector event declarations (`type`, `source_kind`, `subject_fields`); they populate the generic connector registry, and server-side bindings still decide workspace and revision. See `docs/integration/CONNECTOR_CONTRACT.md` in the repository |

## ABI

The module exports linear memory named `memory` and the functions below. Buffers returned to the host are a 4-byte little-endian length followed by the bytes (JSON or UTF-8).

| Export | Signature | Purpose |
|---|---|---|
| `q8_alloc` | `(i32) -> i32` | Allocate memory; required, also used by the host to return `q8.http_fetch` responses |
| `q8_dealloc` | `(i32, i32)` | Release a buffer; optional |
| `q8_process` | `(i32, i32) -> i32` | Process a JSON message (pointer, length); returns a length-prefixed result pointer |
| `q8_configure` | `(i32, i32) -> i32` | Receive node config JSON; non-zero return is an error |
| `q8_validate` | `() -> i32` | Validate the current config; non-zero is an error |
| `q8_node_type` | `() -> i32` | Returns the node type string |

Config passed to `q8_configure` never contains credential values.

## `q8.http_fetch`

Imported from module `q8`: `http_fetch(ptr: i32, len: i32) -> i32`. It exists only for approved plugins. The request is JSON; the return value points at a length-prefixed JSON response.

```json
{ "method": "GET", "url": "https://api.example.com/v1/items",
  "headers": {"Accept": "application/json"}, "body": null, "credential": "api" }
```

| Rule | Detail |
|---|---|
| Methods | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` |
| Hosts | The URL host must be in `capabilities.http_hosts`; HTTPS only; userinfo in the URL is rejected |
| Egress | Strict egress policy: destinations in private ranges also need `Q8_EGRESS_ALLOW`; redirects are not followed |
| Headers | `authorization`, `proxy-authorization`, `cookie`, `host`, `content-length`, `transfer-encoding`, `connection` and any declared credential header cannot be set by the plugin |
| Credentials | `credential` names a declared entry. The host adds `header: prefix + secret` only for that entry's hosts. The plugin never sees the secret, and secret values are redacted (`[REDACTED]`) from response bodies and headers; `set-cookie` is dropped |
| Limits | 1 MiB request and response body, 16 calls per plugin call, per-request timeout at most 10 s and never past the call deadline, UTF-8 responses only |

Success returns `{"status", "headers", "body"}`. Failure returns `{"error": "<code>"}`; codes seen in source include `host_not_allowed`, `scheme_not_allowed`, `invalid_request`, `credential_not_declared`, `credential_host_not_allowed`, `credential_unbound`, `call_limit`, `too_large`, `blocked`, `timeout`, `network`, `deadline`, `non_utf8_body`.

### Binding credentials in a flow

In a plugin node's config, put a `credentials` object mapping declared credential names to vault references:

```json
{ "credentials": { "api": "vault:echo-api-key" } }
```

The server resolves each reference in the flow's workspace at compile time and hands it to the host only. Unknown credential names, non-`vault:` values, reserved `__integrations/` keys, and any other `vault:` string elsewhere in the config are rejected. See [vault references](nodes.md#vaultkey-references).

## Limits

Operators set maxima with environment variables; a manifest can only ask for less memory.

| Variable | Default | Meaning |
|---|---|---|
| `Q8_PLUGIN_MAX_MEMORY_MB` | 128 | Linear memory per instance |
| `Q8_PLUGIN_FUEL` | 2000000000 | CPU budget per call (about WASM instructions) |
| `Q8_PLUGIN_TIMEOUT_MS` | 5000 | Wall-clock limit per call |
| `Q8_PLUGIN_MAX_CONCURRENCY` | CPU cores | Plugin calls running at once in the whole server; excess calls are refused |

After a failed call the node's instance is discarded and a fresh one is created with the last configuration. See [configuration](configuration.md) for the rest of the environment.

## Cluster mode (PostgreSQL plugin store)

With `Q8_CLUSTER_MODE=true`, plugins are stored in the PostgreSQL `plugins` table instead of the filesystem ([ADR 0015](../decisions/0015-cluster-plugin-store.md)):

- `q8run plugin install|remove|list` read and write the table through `Q8_DB_URL`. Install validates and approves locally in a temporary directory, then stores the manifest, module and both SHA-256 values.
- Each pod writes the stored artifacts and stored approval hashes to a per-pod temporary directory at start. Bytes that do not match the pinned hashes are not loaded.
- There is no upload API and no hot reload: restart (roll) all pods after a change.
- `plugin approve` is unavailable; reinstall with `--approve`.
- A non-empty local `plugins` directory is a startup error in cluster mode.

See [deployment on Kubernetes](deployment-kubernetes.md). The cluster store was exercised on a PostgreSQL 17 instance, not on a Kubernetes cluster ([status](../status.md)).

## Not covered

- Which flow node `type` a plugin appears as in the editor and how a plugin's node is selected: not verified here.
- No product-specific connector or local-environment integration ships as a plugin; see [status](../status.md).
