# 0017: Flyte remote abort

Status: accepted

## Context

Supersedes: [ADR 0014](0014-flyte2-node.md), line 20 ("Local stop and `maxWaitHours` do not abort the remote Flyte run…").

Blueprint §5.2 stage 4 has z8run launch GPU training that it controls. Stopping the flow or exceeding `maxWaitHours` left that run executing and billing. Flyte's primary API supports cancellation: `flyteidl2/workflow/run_service.proto` defines `AbortRun(AbortRunRequest{run_id, reason})`, served over Connect at `/flyteidl2.workflow.RunService/AbortRun`.

## Decision

- Stopping a flow calls `AbortRun` for each of its `creating`/`running` Flyte runs; on success the registry row becomes `aborted` (`ABORTED_BY_Z8RUN`).
- When a durable wait passes `maxWaitHours`, z8run calls `AbortRun` before recording the timeout.
- Both are best effort. GPU pods otherwise keep running and costing money, and the abort is idempotent.

## Consequences

- An abort failure is only logged: the stop response and the timeout result do not change, and reconciliation still reports the eventual remote state.
- Runs already terminal are not touched (`update_flyte_run` never rewrites a terminal status).
- The Flyte bearer token must be allowed to abort runs.
