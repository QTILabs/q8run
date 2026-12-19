# q8run-runtime

WASM plugin runtime for [q8run](https://github.com/QTILabs/q8run), built on [wasmtime](https://wasmtime.dev/).

## Overview

`q8run-runtime` allows extending q8run with custom nodes compiled to WebAssembly. It provides:

- **Sandboxed execution** - memory limits, fuel metering, and controlled capabilities
- **Plugin registry** - discover, install, remove, and scan WASM plugins
- **Manifest system** - TOML-based plugin metadata (ports, capabilities, author)
- **NodeExecutor bridge** - WASM modules implement the same interface as built-in nodes

## Plugin structure

```
my-plugin/
├── manifest.toml    # Plugin metadata
└── my_plugin.wasm   # Compiled WASM module
```

### manifest.toml

```toml
[plugin]
name = "csv-parser"
version = "1.0.0"
description = "Parse CSV data into JSON"
author = "Your Name"
category = "data"
wasm_file = "csv_parser.wasm"

[[inputs]]
name = "in"
type = "String"

[[outputs]]
name = "out"
type = "Object"

[capabilities]
http_hosts = ["api.example.com"]
memory_limit_mb = 64
```

## WASM ABI

> The ABI is defined by the sandbox in [`crates/q8run-runtime/src/`](src/) (see `sandbox.rs`) — that source is the source of truth.

Plugins must export these functions:

| Export | Signature | Description |
|--------|-----------|-------------|
| `q8_alloc` | `(size: i32) -> i32` | Allocate `size` bytes and return a pointer |
| `q8_dealloc` | `(ptr: i32, size: i32) -> ()` | Free memory (optional; called if exported) |
| `q8_process` | `(ptr: i32, len: i32) -> i32` | Process a message; returns a pointer to a result buffer |
| `q8_node_type` | `() -> i32` | Return a pointer to the node type string |
| `q8_configure` | `(ptr: i32, len: i32) -> i32` | Apply configuration (return 0 = ok, non-zero = error) |
| `q8_validate` | `() -> i32` | Validate the current configuration (return 0 = ok, non-zero = error) |

Buffers returned by `q8_process` and `q8_node_type` must be laid out as a
4-byte little-endian length prefix followed by that many bytes of UTF-8 data.
Input passed to `q8_process`/`q8_configure` is the raw UTF-8 payload written at
`ptr` with length `len` (no prefix).

## Usage

```toml
[dependencies]
q8run-runtime = "0.1"
```

```rust
use std::path::Path;
use q8run_runtime::PluginRegistry;

// Scan plugins directory
let mut registry = PluginRegistry::new("./data/plugins");
registry.scan().await?;

// List installed plugins
for plugin in registry.list().await {
    println!("{}: {}", plugin.manifest.name, plugin.manifest.version);
}

// Install a plugin without granting requested capabilities
registry
    .install_local(Path::new("./my-plugin.wasm"), &[], false)
    .await?;
```

## Sandbox configuration

```rust
use std::time::Duration;
use q8run_runtime::{PluginCapabilities, SandboxConfig};

let config = SandboxConfig {
    memory_limit: 256 * 1024 * 1024, // 256 MiB
    fuel_limit: 1_000_000,
    timeout: Duration::from_secs(5),
    capabilities: PluginCapabilities { http_hosts: vec![], ..Default::default() },
    debug_mode: false,
};
```

## License

Apache-2.0 OR MIT
