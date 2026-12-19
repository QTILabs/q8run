# Blueprint example flows

Two importable flows for the Duckle → ZEN decision → Flyte 2 → Resonate pipeline.

- `blueprint-webhook-pipeline.q8flow.json`: a signed webhook starts the pipeline; the same webhook also receives the approval callback (a body with `approval`) and resolves the Resonate promise.
- `blueprint-cron-pipeline.q8flow.json`: a nightly cron (`0 2 * * *`, UTC) starts the pipeline; a second, replay-protected webhook (`/approval`) resolves the approval.

Duckle, Flyte and Resonate are external services; q8run does not install them.

## Import

Flow list → **Import** (`FlowListPage.tsx`) and pick a file, or `POST /api/v1/flows/import` with the file content.

## Create these vault keys first

| Key | Used by |
|---|---|
| `hook-secret` | HMAC secret of the replay-protected webhook trigger |
| `duckle-token` | Duckle bearer key (role `operator` if you switch the node to `mcp`) |
| `flyte-token` | Flyte 2 bearer token |
| `resonate-token` | Resonate bearer token |

## Service URLs

- Duckle and Resonate nodes ship with a blank `serverUrl`: they use the server defaults `Q8_DUCKLE_URL` / `Q8_RESONATE_URL` (Helm `config.duckleUrl` / `config.resonateUrl`; the chart also adds their hosts to `Q8_EGRESS_ALLOW`). Import is rejected when no default or node URL is set for Duckle.
- Flyte keeps `https://flyte.example.com`: replace it with your Flyte 2 endpoint. Private or in-cluster targets must be listed in `Q8_EGRESS_ALLOW` (Helm `config.egressAllow`).

## Edit after import

- Duckle `file` (`pipelines/blueprint.json`) must name a pipeline that exists in your Duckle workspace.
- The Resonate `resolve` node's `promiseId` is `q8/<workspace-id>/<flow-id>/approval-1`: it must sit in the flow's own namespace, so replace the placeholders with the imported flow's workspace and flow IDs. The id is not templated at run time.
- The ZEN decision allows the run when Duckle's response `status` is `ok`; adapt the expression to your pipeline's output.
