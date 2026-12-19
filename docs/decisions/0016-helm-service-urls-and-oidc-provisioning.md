# 0016: Helm service URLs and OIDC provisioning

Status: accepted

## Context

The blueprint §2.1 values block lists `config.resonateUrl`, `config.duckleUrl` and `oidc.autoProvision`, and §2.2 lists `GET /api/v1/auth/config` returning `oidcOnly`. The chart had none of the three values, nodes required a per-node `serverUrl`, every new SSO identity created an account, and [ADR 0004](0004-oidc-groups-and-login-modes.md) already exposes login mode on `GET /auth/providers`.

## Decision

- Resonate and Duckle nodes fall back to `Z8_RESONATE_URL` / `Z8_DUCKLE_URL` when `serverUrl` is blank. A node-level `serverUrl` still overrides. Resonate bindings persist the resolved URL, so callbacks keep the URL used at invoke time.
- The chart sets those variables from `config.resonateUrl` / `config.duckleUrl` (Resonate defaults to the in-chart service when `resonate.enabled`) and adds their hosts to `Z8_EGRESS_ALLOW` automatically.
- `oidc.autoProvision` (`Z8_OIDC_AUTO_PROVISION`, default true). When false, a first-time identity can sign in only through a live invite link (`return_to=/invite/<token>`) addressed to anyone or to its email. Identities already linked always sign in. Refusals redirect to `/login?sso_error=not_provisioned`.
- `oidc_only` is added to `/auth/providers` instead of a new `/auth/config` route, as ADR 0004 already chose that endpoint.

## Consequences

- Disabling auto-provisioning without issuing invites blocks new SSO users by design.
- Blank node URLs are valid in saved flows; a missing server default is reported at validation or run time.
