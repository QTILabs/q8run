# 0026: Disabled nodes, canvas-only notes and per-node run logs

Status: accepted

## Context

The editor needs n8n-style "deactivate" and sticky notes, and a way to look at what each node did in a past run. The API stored every canvas node as a flow node, never read `data.disabled`, and left `executions.node_logs` (present since the first migration) empty. Live engine events carry only the first output message as a preview and no trace id.

## Decision

- **Canvas-only nodes.** `canvas_to_flow` drops nodes whose `data.type` is in `CANVAS_ONLY_NODE_TYPES` (`sticky_note`) and every edge touching them. They are not engine nodes, and deploy, hook and schedule scans ignore them.
- **Disabled nodes.** A node with `data.disabled == true` is removed and each of its incoming edges is joined to each of its outgoing edges, so data passes through it. A disabled node with no incoming edge (a trigger) is kept with `enabled = false`: it is never an entry node and its successors stay non-entry. Hook routes and cron/timer schedules are not created for a disabled trigger.
- **Run logs.** The execution recorder accumulates node events and `message_sent` counts per run and writes them to `executions.node_logs` in `record_completion` (SQLite and PostgreSQL; no schema change):
  `{ "version": 1, "partial": bool, "outputs_dropped": bool, "nodes": { "<engine node id>": { "status", "duration_us"?, "output"?, "error"? } }, "edges": { "<from id>><to id>": count } }`.
  Statuses are `running`, `waiting_external`, `completed`, `skipped`, `error`. Engine node ids are `uuid_v5(flow id, canvas id)`.
- **Limits.** At most 500 nodes are logged per run. A log over 256 KiB is stored without output previews (`outputs_dropped`). A node's output preview keeps its nesting (strings 100 characters, objects 30 keys, arrays 3 items, 6 levels) and is bounded at 2 KiB; a larger one falls back to the flat top-level preview. Redaction is by key name, so a secret under a custom key name is visible in a nested preview. Trace IDs route node/message events to the exact in-flight run, including overlapping runs. A lagged recorder stream marks active logs partial; `StreamChunk` frames are not used for persisted or canvas run attribution.
- **Editor.** Past runs are shown on the canvas from `node_logs`; the Run output panel lists nodes and shows the picked node's result. Output is the engine's preview of the first output message, not the full payload. The function node editor reads it to suggest input paths.

## Consequences

- Runs recorded before this change have `node_logs = {}` and cannot be shown on the canvas.
- Output previews are truncated by the engine; full payloads are not stored.
- Trace IDs keep overlapping runs separate; recorder lag and the fixed log limits can still mark a log partial.
- The 500-node and 256 KiB limits are fixed in code, not configurable.
- Notes are plain text; markdown is not rendered.
