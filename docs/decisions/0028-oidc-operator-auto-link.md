# 0028: Operator-preauthorized OIDC auto-link

Status: accepted

Supersedes: ADR 0001's verified-email collision rule, only to add operator-preauthorized links; the rest of ADR 0001 stands.

## Context

An account whose owner cannot sign in locally has no authenticated session from which to start an explicit link, and linking by email alone is unsafe.

## Decision

- `Q8_OIDC_AUTO_LINK` is a JSON array of `{"issuer","subject","user_id"}`.
- The issuer must equal `Q8_OIDC_ISSUER`; the ID token email must be verified; the target user must exist and its email must match case-insensitively.
- An existing `(issuer, sub)` link always wins.
- The binding bypasses auto-provision and invites only for the bound user.
- Invalid JSON, unknown fields, other issuers, blank subjects, nil or duplicate entries fail startup; setting it without OIDC fails startup.
- Never link by email alone.

## Consequences

- Operators get a recovery path for an account whose owner cannot sign in locally.
- A mismatch is refused with `sso_error=conflict`.
