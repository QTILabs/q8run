# 0018: Duckle MCP transport and vault params

Status: accepted

## Context

Supersedes: [ADR 0013](0013-duckle-node.md), lines 14 and 16 ("invokes only `POST /api/run`" and "Send only the configured `file` and templated `params`").

The blueprint §1 table names the "duckle-runner API / CLI or built-in Duckle MCP server" as the integration surface, and §5.2 sends `"context": merged_workspace_secrets` with the run. Duckle's documented `POST /api/run` and its MCP `run_pipeline` tool have no context or secrets field. Sources: Duckle MCP guide, <https://github.com/slothflowlabs/duckle/blob/main/docs/current/mcp.md> (remote Streamable HTTP at `/api/mcp`, bearer key with the `operator` role, tool `run_pipeline` taking `path`).

## Decision

- The `duckle` node gains `transport`: `http` (default, unchanged `POST /api/run`) or `mcp` (`run_pipeline` with `{"path": file}` against `<serverUrl>/api/mcp`, same bearer token, timeout and indeterminate-on-timeout handling).
- Secrets reach a pipeline only as explicit `vault:<key>` values in `params`, resolved per key from the workspace vault. z8run never sends a merged dump of all workspace secrets: that is least privilege, and Duckle has no such field.
- A `vault:` value that is still unresolved at run time (no such workspace key) fails closed: the node routes to `error` without sending a request.

## Consequences

- MCP mode cannot pass params; validation rejects non-empty params for it.
- The Duckle key used for MCP needs the `operator` role.
- Resolved secrets travel in the request body to the configured Duckle server, so that server must be trusted with the keys referenced.
