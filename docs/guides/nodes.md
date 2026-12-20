---
title: Built-in nodes
description: Reference for the node types built into q8run, with detailed configuration for the MCP, OpenAPI, script, ZEN decision, Duckle, Flyte 2 and Resonate nodes.
---

# Built-in nodes

This page lists the node types registered by `register_builtin_nodes` in `crates/q8run-core/src/nodes/mod.rs`, plus the gateway-backed nodes (`script`, `resonate`, `flyte2`) that the API server registers. Type names are the exact strings stored in a flow. Third-party nodes come from [WASM plugins](plugins.md).

For verification limits, see [status](../status.md). Local k3s testing covered script jobs, Resonate, and an MCP test server. Duckle, Flyte 2 and OpenAI-style provider tests used mocks; an installation still needs its own external services and credentials.

## Conventions

- Every node has an `error` output port unless stated otherwise. Expect a payload with an `error` message.
- Messages are routed by output port: an edge receives only what its own port emits (an if-else with only `true` wired never gets the `false` branch). A message on a port with no edge is dropped.
- When a node's processing fails (bad input, a missing field) and the node has an edge from its `error` port, the failure goes down that edge as `{error}`. Without that edge the failure fails the flow, so it is never silent.
- A node's configuration is validated when the flow is started or deployed: `POST /flows/{id}/start` answers 400 `Invalid node configuration: <node> (<type>): <message>` for, for example, batch `size` 0, an empty database `query`, an unknown LLM `provider` or an MQTT node without a topic. Saving still accepts half-configured flows.
- Config keys are camelCase JSON as stored in the flow.
- Outbound HTTP from nodes goes through the egress policy: `Q8_EGRESS_POLICY` (`strict` by default), `Q8_EGRESS_ALLOW` and `Q8_EGRESS_MAX_RESPONSE_BYTES` (10 MiB default). Private or in-cluster targets must be listed in `Q8_EGRESS_ALLOW`; see [configuration](configuration.md).
- Templates such as `{req.body.name}` resolve against the incoming message payload by dot path.

### `vault:<key>` references

Credentials are never typed into a flow. A config value of the form `vault:<key>` points to a secret stored in the workspace vault:

- The reference is resolved server-side in the flow's own workspace when the flow is compiled to run. Saved flows and job snapshots keep only the `vault:` string.
- Keys starting with `__integrations/` are reserved and rejected.
- Developers and above can edit the vault ([authentication and workspaces](authentication-and-workspaces.md)).
- A `vault:<key>` reference to a key the workspace does not have makes start/deploy answer 400 (it is never sent to a provider as if it were the credential); text with spaces after `vault:` is left as it is. The `mcp`, `openapi`, `duckle`, `flyte2`, `resonate` and `script` nodes validate their credentials at save/import time and reject raw tokens: the credential field must be `vault:<key>` with a non-reserved key.
- Duckle `params` values may also be `vault:<key>`; an unresolved one stops the node before any request is sent ([ADR 0018](../decisions/0018-duckle-mcp-and-vault-params.md)).

### Output mappings

`trueExpression`, `falseExpression` (if-else), `passExpression`, `rejectExpression` (filter), `itemExpression` (loop) and a switch rule's `transform` are JSON objects whose values are expressions: `{"amount": ".amount * 10", "total": ".price * .qty", "who": ".user.name", "tag": "paid"}`. The message becomes the input with each key set. `.path` reads a field with its type, `.a * .b` or `.a + 10` (`+ - * /`) is a number (`null` for a missing or non-numeric operand or a division by zero), anything else is a literal. Text that is not a JSON object is refused when the flow starts.

## Deactivate and sticky notes

- **Deactivate** (node toolbar, context menu or the `D` key) switches a node off. The run skips it and passes its input on to whatever it was connected to. A deactivated trigger is never started: a webhook trigger accepts no calls and a cron or timer trigger no longer fires. Deactivating a node only takes effect once the flow is saved; a deployed flow keeps running its deployed snapshot until it is redeployed ([ADR 0026](../decisions/0026-disabled-nodes-notes-and-run-logs.md)).
- **Sticky notes** (canvas controls, context menu or `Shift+S`) are resizable text cards in one of four colours. They are plain text, have no ports and are never part of a run.
- **Run output** lists the nodes of the latest run with status, duration, a preview of the first output message and any error. **Past runs** can be shown on the canvas from their stored node log; runs recorded before node logs existed cannot, and a run that overlapped another run of the same flow is marked partial.

## Triggers

Hook requests are matched on `/hook/{slug}/{flow_id}` with or without a trailing slash. The query reaches the flow as an object (a repeated key becomes an array); a body is parsed as JSON unless the request declares another content type (then it stays text). `Authorization` scheme names are case-insensitive and HMAC signatures may be upper-case hex. A `bearer`, `basic` or `hmac` trigger without an `authToken` is refused at deploy.

Hook requests (`webhook-trigger`, `http-in`, `webhook`) reach the flow with their `headers` minus the caller's credentials: `Cookie`, `Set-Cookie`, `Authorization` and `Proxy-Authorization` are used at the route and never put into the payload, run logs or stored executions. A flow that needs a secret from the caller should use the `webhook` node's HMAC signature or a custom header.

| Type | Purpose | Key config | Output |
|---|---|---|---|
| `webhook-trigger` | Starts the flow on an HTTP request to the flow's hook URL (`/hook/{slug}/{flow_id}/…`) | `method` (`GET`…`DELETE` or `ANY`, which answers every method; an exact-method route on the same path wins; default `POST`), `path`, `authType` (`none`, `bearer`, `basic`, `hmac`, `hmac-sha256-replay`), `authToken` (vault reference for authenticated modes), `responseMode` (`last_node` default: the flow's `http-out` answers; `immediate`: the caller gets `202 {accepted, traceId}` at once and the flow keeps running) | `output`: `{trigger, method, path, timestamp, headers, query, body, params}` |
| `cron-trigger` | Starts the flow on a cron schedule | `cron` (5 fields plus optional year, default `0 * * * *`; the day of week is unix style, `0`/`7` = Sunday, `1-5` = Monday to Friday, names work too), `timezone` (default `UTC`), `payload` | `output`: `{trigger: "cron", cron, timezone, …}` |
| `timer` | Starts the flow on an interval | `interval` (default 5000, at least 1 second in total: the scheduler looks for due timers once a second), `unit` (`ms`, `s`, `m`) | `tick`: `{trigger, timestamp, tick, interval_ms}`; `tick` counts intervals since the Unix epoch, so it grows by one per run and survives restarts |
| `http-in` | Generic HTTP entry that restructures the request | `method`, `path` | `{req: {method, path, headers, query, body}}` |
| `webhook` | Event webhook with HMAC-SHA256 signature check and event filtering; works as an entry node (the signature is checked over the bytes received) or behind HTTP In, where it only checks what arrives and does not register a public route of its own (a hook node with an incoming connection is never an entry point) | `path`, `method`, `secret`, `signatureHeader`, `eventHeader`, `events` (array, or comma-separated text as the editor writes it) | `payload`, `filtered` (event not in `events`), `rejected` (bad signature or method) |

Cron and timer starts persist schedules; stopping the flow retires them. Schedule occurrences are de-duplicated, and an expired worker lease becomes `indeterminate` instead of being retried. See [status](../status.md).

`hmac-sha256-replay` signs `timestamp LF nonce LF raw_body` with a five-minute window and stores each nonce once ([ADR 0010](../decisions/0010-resonate-bridge.md)). It is required upstream of a Resonate `resolve` node.

## Flow control and data

| Type | Purpose | Key config | Outputs |
|---|---|---|---|
| `if-else` | Route on one condition (`==`, `!=`, `>`, `<`, `>=`, `<=`, `contains`, `starts_with`, `matches`, `is_empty`, `exists`, …) | condition fields, `trueExpression` / `falseExpression` (output mapping, see below) | `true`, `false` |
| `switch` | First matching rule wins (`eq`, `neq`, `gt`, `lt`, `gte`, `lte`, `regex`, `contains`, `empty`, `notempty`) | `property`, `rules[] {type, value, port, transform}` (at least one rule; `contains`/`regex` also read numbers as text) | `out1`, `out2`, …, `default` |
| `filter` | Pass or reject on one condition | `property`, `condition`, `value`, `passExpression` / `rejectExpression` | `pass`, `reject` |
| `loop` | Emit one message per array element | array field, `itemExpression` | one message per item (`item`, `index`, `total`) `done` also carries `items`, the items after `itemExpression`. |
| `batch` | Split an array into chunks | `size` (> 0), `field` | one message per chunk; an empty array gives one empty chunk |
| `aggregator` | `count`, `sum`, `avg`, `min`, `max`, `group_by` over an array | `operation`, `field`, `groupBy` (sum, avg, min and max use the numeric values only, numeric strings included; `avg` of none is `null`) | result |
| `delay` | Pause a message | `delayMs`, or `delay` with `unit` (`ms`, `s`, `m`) as the editor writes it; `delayMs` wins when both are set | passes through |
| `function` | Template, static value or pass-through | `template` (JSON with `{path}` placeholders), `outputValue` | transformed payload |
| `mapper` | Pick and rename fields | `mappings[] {from, to}`, `passThrough` | mapped payload |
| `json` | JSON `parse`, `stringify`, `extract` | `action`, `path` | result |
| `csv` | CSV `parse` or `stringify` | `action`, `delimiter`, `hasHeaders`, `columns` (parse keeps `007` and `+49…` as text; stringify writes the keys of every row) | result |
| `sanitize` | Remove, mask, hash or redact sensitive fields and patterns | `fields`, `strategy`, `detectPatterns`, `patterns` (`phone` needs a `+`, a separator or an area code in parentheses; a bare digit run is not masked) | sanitized payload The `phone` pattern masks `+` numbers and numbers written in groups (`0812-3456-7890`, `555-123-4567`), not bare digit runs or dates. |
| `debug` | Log the payload | `logPayload` | none |
| `http-out` | Send the HTTP response for a waiting hook | none | terminal **statusCode** must be 200 to 599 (text digits accepted), else the flow does not start; 204 and 304 answer with no body. |

Function templates keep the type of a lone placeholder (`"{body.total}"`
can produce a number). A missing lone path becomes `null`; inside text it
becomes an empty string. An empty template passes the input through, unless
`outputValue` is set. A JSON template in the legacy `code` field still works.
In the node dialog, type `{` or click an input field to insert its path. The
output preview updates as you edit the template or sample input.

## Connectivity

| Type | Purpose | Key config |
|---|---|---|
| `http-request` | Outbound HTTP call; `response` for any status, `error` for network/timeout/parse failures | `url` (`{path}` values after the host are percent-encoded as one path segment or query value; a placeholder in the scheme or host part is inserted as is), `method`, `headers`, `bodyPath`, `timeout` Header values may be text, numbers or booleans; `timeout` may be text. |
| `database` | SQL against PostgreSQL, MySQL or SQLite. Result types: integers and floats as numbers, `NUMERIC`/`DECIMAL` as exact decimal strings, dates and times as text, `bytea`/`BLOB` as base64, `interval` as `{months, days, microseconds}`, arrays as JSON arrays. A type the node cannot read fails the query on the error port (cast it to text) instead of returning `null` | `dbType`, `host`, `port` (0 = default of the type), `database`, `user`, `password`, `query`, `params`, or `connectionString` |
| `mqtt` | `subscribe` (waits for one message) or `publish` | `action`, `broker`, `topic`, `clientId`, `username`, `password`, `useTls`, `keepAlive`, `timeout`. `publish` answers `published` only after the broker took the packet (written for QoS 0, PUBACK for 1, PUBCOMP for 2), otherwise `error`; `subscribe` returns the topic the message arrived on (`subscription` is the filter) |
| `twilio` | SMS, call, number lookup | `action` (`sms`, `call`, `lookup`), `accountSid`, `authToken`, `fromNumber`, `baseUrl` (optional; replaces both `api.twilio.com` and `lookups.twilio.com`, and may be `http://` for a mock or internal host the egress policy allows) |
| `whatsapp` | WhatsApp Business Cloud API messages | `action` (`send_text`, `send_template`, `send_media`), `phoneNumberId`, `accessToken`, `apiVersion` `phoneNumberId` must be numeric and `apiVersion` like `v18.0`; `send_template` fills body placeholders from `variables`; `send_media` honours `mediaType` (image, document, audio, video), `caption`, `filename`. |
| `crm` | HubSpot or Salesforce contacts and deals | `provider`, `apiKey`, `baseUrl` (the Salesforce instance; for HubSpot an optional replacement of `https://api.hubapi.com`), `action`, `timeoutMs` |
| `human-handoff` | Escalation tickets with optional webhook; tickets are kept in process memory per workspace and flow (a restart clears them). A failed webhook is reported in the output as `webhook: {delivered, error}` and the ticket is still created | `action`, `webhookUrl`, `priority`, `timeoutMs` |

:::warning
Several older nodes (`database`, `twilio`, `whatsapp`, `crm`, `mqtt`, the LLM nodes) read credentials such as `password`, `apiKey` or `accessToken` directly from their config. Store those as `vault:<key>` references so the secret is not saved in the flow; unlike the nodes in the detailed sections below, these do not enforce it. [Not verified for every node.]
:::

## AI nodes

All use `provider` (`openai`, `anthropic`, `ollama` where listed in the node source), `model`, `apiKey`, `baseUrl` and `timeout` unless noted.

| Type | Purpose | Notes |
|---|---|---|
| `llm` | Prompt a model | `systemPrompt`, `temperature`, `maxTokens`, `vision`; outputs `response`, `error` |
| `ai-agent` | Multi-turn tool-use loop. Each run is one model call; when the model asks for tools the node emits `tool_call` with `tool_calls` (all calls of the step; the first is repeated in `tool_name`/`arguments`/`tool_call_id`) and `conversation_history`. Feed the results back into a second `ai-agent` as `tool_result` (one call) or `tool_results: [{tool_call_id, tool_result}]`; calls left unanswered get a placeholder result. A tool needs a `name` and a `description` (otherwise the flow does not start). Flows cannot contain a cycle, so wiring `tool_call` back to the same agent is refused at start | outputs `response`, `tool_call`, `error`; bounded by `maxIterations` |
| `classifier` | Classify text into categories | output `result` A category the model returns that is not in the list becomes `unknown` (case is corrected). |
| `summarizer` | `simple` or `map-reduce` summary | `strategy`, `maxLength`, `language` An unknown `strategy` is refused at start. |
| `structured-output` | Force JSON matching a JSON Schema: the reply is validated, a mismatch is retried (`retries` extra calls, so `retries: 2` is at most 3 calls) and then sent to `error`. A missing, empty (`{}`) or invalid schema is refused at start | outputs `output`, `error` |
| `prompt-template` | `{{variable}}` rendering | `template` (`{{items.0}}` and `{{items[0]}}` name an array element, `{{ name }}` ignores the spaces, `{{user}}` renders an object as JSON), `strictMode` (a `{{variable}}` in the template that the input has no value for; braces inside a value are text and are never rendered) |
| `text-splitter` | `fixed`, `sentences`, `paragraphs`, `tokens` | `strategy`, `chunkSize` (> 0, in characters), `overlap` (smaller than `chunkSize`); output `chunks` `separator` sets the paragraph boundary for `paragraphs` (default a blank line; `\n` allowed). |
| `embeddings` | Vector embeddings (OpenAI, Ollama) | output `embedding` |
| `vector-store` | In-memory cosine search; actions `store`, `search`, `delete`, `clear`. A collection belongs to the workspace of the flow: the same name in another workspace is another collection. Held in the process, lost on restart | outputs `stored`, `results`, `deleted`, `cleared` Storing an existing id replaces it; a different embedding length is an error; `topK` must be at least 1. |
| `conversation-memory` | `save`, `load`, `clear`, `list` conversation history, kept in process memory per workspace and flow (a restart clears it) | outputs `saved`, `history`, `cleared`, `listed` |
| `image-gen` | DALL-E or Stability AI images | `size`, `quality`, `style`; output `image` `quality` and `style` are sent for `dall-e-3` only. |
| `stt` | Speech to text | `language`, `baseUrl` (OpenAI-compatible endpoint for the `openai` provider; default `https://api.openai.com/v1`); output `transcript` A field that is not base64 is reported as such; `data:` URLs are accepted. |
| `tts` | Text to speech | `voice`, `language`, `baseUrl` (as for `stt`); output `audio` (base64) |

## MCP (`mcp`)

Calls one tool on an MCP server over Streamable HTTP ([ADR 0008](../decisions/0008-mcp-client-node.md)). stdio servers are not supported.

| Key | Default | Meaning |
|---|---|---|
| `serverUrl` | none | MCP endpoint URL; credentials in the URL are rejected |
| `bearerToken` | empty | Optional. Must be `vault:<key>` when set; sent only in the `Authorization` header |
| `tool` | none | Tool name |
| `arguments` | `{}` | Object of arguments; `{path}` templates resolve against the payload |
| `timeoutMs` | see source | Per HTTP request; capped at 300,000 |

- Outputs: `output` carries `{tool, content, structuredContent}`. `error` carries transport, protocol and JSON-RPC failures and tool results with `isError: true` (tool result fields kept).
- Protocol versions accepted: `2025-11-25`, `2025-06-18`, `2025-03-26`.
- Limits: tool discovery follows at most 10 pages, 1,000 tools and 1 MiB; the editor inspector (`POST /api/v1/mcp/tools`, editors and owners only, never invokes a tool) has a 15 s limit and four concurrent requests per process (extra requests get HTTP 429). Server-initiated requests, resources, prompts, sampling and long-lived streams are unsupported.
- Allow private MCP hosts in `Q8_EGRESS_ALLOW`.

## OpenAPI (`openapi`)

Calls one operation chosen from a workspace OpenAPI spec library ([ADR 0009](../decisions/0009-openapi-node.md), [ADR 0023](../decisions/0023-openapi-swagger2-import.md)).

| Key | Meaning |
|---|---|
| `baseUrl` | HTTP(S) base URL without userinfo, query or fragment |
| `operation` | Snapshot: `operationId`, `method`, `path`, parameters (name, location, required), body flag. Saved in the node, so later edits to the library do not change deployed flows |
| `params` | Values for path, query and header parameters; templates allowed |
| `bodyPath` | Payload path for the JSON body; `""` sends none, `"."` sends the whole payload |
| `auth` | `{type}` of `none`, `bearer`, `apiKeyHeader` or `apiKeyQuery`; the credential must be a vault reference |
| `timeoutMs` | Request timeout |

- Outputs: 2xx responses on `output` as `{status, headers, body}`; non-2xx (including 3xx), transport and configuration errors on `error`. Only `content-type`, `etag` and `location` response headers are exposed.
- Spec import accepts JSON only: OpenAPI 3.0/3.1 and Swagger 2.0 (`formData` parameters skipped). Limits: 2 MiB upload, 2,000 operations, 200 parameters per list or operation, 20,000 materialized parameter instances, 8 MiB estimated parser expansion; remote `$ref` is never fetched. Convert YAML to JSON before importing.
- Redirects are not followed. Path values are URL-encoded and a final `.` or `..` segment is rejected. OAuth2 is not supported.

## Script (`script`)

Runs TypeScript, Python or Bash as a Kubernetes Job ([ADR 0011](../decisions/0011-isolated-script-jobs.md)). It is disabled by default and needs the Helm script option and digest-pinned runner images ([deployment on Kubernetes](deployment-kubernetes.md)). There is no local subprocess fallback.

| Key | Default | Meaning |
|---|---|---|
| `language` | see source | `typescript`, `python` or `bash` |
| `source` | none | Script source, at most 64 KiB |
| `parametersSchema` | empty object schema | JSON Schema with `type: object`, scalar properties, `additionalProperties: false` |
| `parameters` | `{}` | Values matching the schema (templates allowed); at most 32 fields |
| `secretEnv` | `{}` | Map of environment variable name to `vault:<key>`; at most 32 entries; mounted as files, never put in argv or Job env |
| `timeoutMs` | 60000 | 1,000 to 300,000 |

- Input and output are JSON over stdin/stdout. The runner runs non-root with a read-only filesystem, no capabilities, no service-account token and, under the chart's NetworkPolicy, no ingress or egress. Python runs offline; TypeScript denies permissions and does not resolve remote modules.
- Outputs: `output` or `error` (sanitized message).
- Cluster scheduling and NetworkPolicy enforcement are unverified.

## ZEN decision (`zen_decision`)

Evaluates a business-rules decision locally with `zen-engine` 2.x ([ADR 0012](../decisions/0012-zen-decision-node.md)). No remote decision service is used.

| Key | Meaning |
|---|---|
| `decision` | JDM JSON (object or JSON string), at most 256 KiB, validated when the flow is saved or started |
| `context` | Optional JSON template resolved against the payload; blank uses the incoming payload |

- Output: `output` carries the decision result as JSON. Failures use `error` with sanitized messages; decision contents are never logged.
- Each node owns one worker thread and a compiled decision; changes need a new flow revision.
- A benchmark on one developer machine measured p99 of 74 µs through `NodeExecutor::process`; this is not a production latency guarantee ([status](../status.md)).

## Duckle (`duckle`)

Runs a Duckle pipeline over its synchronous API ([ADR 0013](../decisions/0013-duckle-node.md), [ADR 0018](../decisions/0018-duckle-mcp-and-vault-params.md)). Duckle itself is not bundled.

| Key | Default | Meaning |
|---|---|---|
| `serverUrl` | `Q8_DUCKLE_URL` | HTTP(S) origin only (no userinfo, path, query or fragment). Blank uses the server default |
| `bearerToken` | none | `vault:<key>` |
| `file` | none | A `.json` file directly under `pipelines/`, e.g. `pipelines/blueprint.json`; absolute or traversing paths are rejected |
| `params` | `{}` | JSON object; values can be templates or `vault:<key>` |
| `transport` | `http` | `http` sends `POST /api/run`; `mcp` calls the `run_pipeline` tool at `/api/mcp` |
| `timeoutMs` | 30000 | 1 to 300,000 |

- `output` when Duckle reports `status: "ok"`. `error` for non-2xx, malformed bodies, transport errors, and HTTP 200 with `status` `error` or `cancelled`.
- A timeout is routed to `error` with `state: "indeterminate"` and is never retried: the pipeline may still have run.
- `mcp` transport cannot pass params (non-empty `params` is rejected); the Duckle key needs the `operator` role.
- Resolved `vault:` params travel in the request body to the Duckle server, so only reference keys that server may see. q8run never sends a merged dump of workspace secrets.

## Flyte 2 (`flyte2`)

Launches a pinned Flyte 2 task through the Runs service ([ADR 0014](../decisions/0014-flyte2-node.md), [ADR 0017](../decisions/0017-flyte-remote-abort.md)).

| Key | Default | Meaning |
|---|---|---|
| `serverUrl` | none | HTTP(S) origin only |
| `bearerToken` | none | `vault:<key>`, required |
| `org`, `project`, `domain` | none | 1 to 63 characters each |
| `taskName` | none | 1 to 255 characters |
| `taskVersion` | none | Pinned version, 1 to 63 characters |
| `inputs` | `{}` | Flat object of scalar values (templates allowed); nested values and `null` are rejected |
| `waitForCompletion` | true | Suspend a durable job and poll until the run ends |
| `pollSeconds` | 5 | 1 to 300 |
| `maxWaitHours` | 24 | 1 to 168 |

- `output` carries `{run_id, phase}` and, when present, `output_uri`. q8run does not download task output. Failed or indeterminate runs go to `error`.
- The run identity is derived from workspace, flow, trace and node IDs and bound to the input hash, so retries reconcile instead of submitting a second run.
- Waiting needs a durable (queued, webhook or connector) execution; checkpoints are encrypted with a key derived from the JWT secret, so rotating `Q8_JWT_SECRET` while a flow waits makes it fail closed.
- Stopping the flow, or passing `maxWaitHours`, makes a best-effort `AbortRun` call; a failure is only logged. The token must be allowed to abort runs.

## Resonate (`resonate`)

Bridges to Resonate durable promises, v0.9.8 envelope protocol ([ADR 0010](../decisions/0010-resonate-bridge.md)).

| Key | Default | Meaning |
|---|---|---|
| `action` | `invoke` | `invoke` or `resolve` |
| `serverUrl` | `Q8_RESONATE_URL` | `invoke` only; HTTP(S) origin |
| `bearerToken` | none | `invoke` only; `vault:<key>` |
| `function` | none | `invoke`: 1 to 255 characters |
| `group` | none | `invoke`: target group (`poll://any@<group>`) |
| `args` | `{}` | `invoke`: templated arguments |
| `promiseId` | none | `resolve`: must be in the flow's own namespace, `q8/<workspace-id>/<flow-id>/<name>` |
| `value` | null | `resolve`: value to settle with |
| `resolution` | `resolved` | `resolved` or `rejected` |
| `timeoutMs` | 60000 | `invoke`: 1 to 300,000 |

- `output` carries `{promiseId, state}`. Ambiguous creates or settlements are reconciled with the same promise ID, never a new one. A settlement is idempotent for the same state and value, and conflicts otherwise.
- `resolve` must sit downstream of a webhook trigger with `authType: hmac-sha256-replay` and a vault `authToken`; the callback body cannot choose workspace, server or credential.
- Resonate workers and user functions are external. The optional Helm companion is single-replica and disabled by default.

## Importable example flows

`examples/flows/` has two Duckle, ZEN decision, Flyte 2 and Resonate pipelines: `blueprint-webhook-pipeline.q8flow.json` (signed webhook start) and `blueprint-cron-pipeline.q8flow.json` (nightly `0 2 * * *` UTC plus an `/approval` webhook).

1. Create the vault keys `hook-secret`, `duckle-token`, `flyte-token` and `resonate-token`.
2. In the flow list choose **Import** and pick a file, or `POST /api/v1/flows/import` with the file content. Import is rejected if no Duckle URL is available (node `serverUrl` or `Q8_DUCKLE_URL`).
3. Set the Flyte `serverUrl` (the file ships `https://flyte.example.com`), the Duckle `file`, and the Resonate `resolve` `promiseId` with the imported flow's workspace and flow IDs. Allow private targets in `Q8_EGRESS_ALLOW`.

Details are in `examples/flows/README.md`. These files are import-tested; they have not been run against live Duckle, Flyte or Resonate.
