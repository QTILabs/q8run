# 0022: Auth routes under /api/v1/auth

Status: accepted

## Context
Auth routes lived at `/auth/*`, outside the versioned API. The blueprint §2.2 puts them under `/api/v1/auth` and asks for `GET /api/v1/auth/config`. Earlier ADRs chose `/auth/providers` (ADR 0004) and the `/auth/oidc/callback` path.

## Decision
- The auth router is nested at `/api/v1/auth`. It keeps its own stricter auth rate limiter and origin guard; the general API rate limiter is not applied to it.
- `GET /auth/providers` is replaced by `GET /api/v1/auth/config`, returning camelCase `{localEnabled, oidcEnabled, oidcOnly, oidcButtonLabel}`.
- The OIDC start route is renamed to `GET /oidc/login`.
- The OIDC callback is `<publicBaseUrl>/api/v1/auth/oidc/callback`. `Z8_OIDC_REDIRECT_URI` must equal it, the Helm chart renders it, and the state cookie uses `Path=/api/v1/auth/oidc/callback`.
- The old `/auth/*` paths are removed with no alias: they return 404. Nginx and the Vite dev proxy no longer route `/auth`.

Supersedes: the `oidc_only` on `/auth/providers` bullet of ADR 0016 (the field is now `oidcOnly` on `/api/v1/auth/config`), and the `/auth/oidc/callback` path in ADR 0001 and ADR 0003.

## Consequences
- Operators must register `<publicBaseUrl>/api/v1/auth/oidc/callback` at the identity provider before upgrading, and update `Z8_OIDC_REDIRECT_URI`.
- Clients using the old unversioned auth paths break; the frontend is updated in the same change.
