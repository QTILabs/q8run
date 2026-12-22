---
title: Authentication and workspaces
description: Local accounts, OIDC single sign-on, workspace roles, slug URLs, invites, group mappings, flow revisions and the vault.
---

# Authentication and workspaces

## Sign-in options

- **Local accounts**: `POST /api/v1/auth/register` and `/login`. The session is an HttpOnly `q8_session` cookie (not a bearer token in the response body).
- **OIDC single sign-on** (optional): PKCE, verified ID token ([ADR 0001](../decisions/0001-identity-oauth-oidc.md), [ADR 0004](../decisions/0004-oidc-groups-and-login-modes.md)).
- `GET /api/v1/auth/config` reports `oidc_enabled`, `local_enabled`, `oidc_only` and `oidc_button_label`.

Auth routes live under `/api/v1/auth` ([ADR 0022](../decisions/0022-auth-routes-under-api-v1.md)): `register`, `login`, `logout`, `session`, `config`, `oidc/login`, `oidc/callback`, plus `me` and `oidc/link` (session required).

## Enable OIDC

Environment variables (Helm values in [Kubernetes](deployment-kubernetes.md)):

| Variable | Helm value | Meaning |
| --- | --- | --- |
| `Q8_OIDC_ISSUER` | `oidc.issuerUrl` | Issuer URL. |
| `Q8_OIDC_CLIENT_ID` | `oidc.clientId` | Client ID. |
| `Q8_OIDC_CLIENT_SECRET` | Secret key | Client secret; keep it in the Secret, not in values. |
| `Q8_OIDC_REDIRECT_URI` | derived | The chart sets `<publicBaseUrl>/api/v1/auth/oidc/callback`. |
| `Q8_OIDC_AUTO_PROVISION` | `oidc.autoProvision` | Default `true`. |
| `Q8_OIDC_AUTO_LINK` | `extraEnv` only | Operator-approved `(issuer, sub) → user UUID` bindings; see ADR 0028. |
| `Q8_OIDC_ONLY` | `oidc.only` | Disable local login/registration. |
| `Q8_OIDC_BUTTON_LABEL` | `oidc.buttonLabel` | Default "Continue with single sign-on". |
| `Q8_OIDC_SCOPES` | `oidc.scopes` | Extra scopes after `openid email`. |
| `Q8_OIDC_GROUPS_CLAIM` | `oidc.groupsClaim` | Default `groups`. |

Keycloak example (values only; the Secret holds `Q8_OIDC_CLIENT_SECRET`):

```yaml
config:
  publicBaseUrl: https://q8run.example.com
oidc:
  enabled: true
  issuerUrl: https://keycloak.example.com/realms/<realm>
  clientId: q8run
  groupsClaim: groups
```

In Keycloak, register `https://q8run.example.com/api/v1/auth/oidc/callback` as the redirect URI and add a "Group Membership" mapper with **Add to ID token** on ([ADR 0004](../decisions/0004-oidc-groups-and-login-modes.md)). Whether the realm issuer path above matches your Keycloak version is not verified here.

### Login modes

- **OIDC-only** (`oidc.only`): password login and registration return 403. Startup fails without full OIDC config. There is no break-glass; unset the option and restart to recover. Existing sessions keep working; local-only users must link an identity first.
- **Auto-provision off** (`oidc.autoProvision: false`): a new identity may sign in only with a live invite link; refusals go to `/login?sso_error=not_provisioned` ([ADR 0016](../decisions/0016-helm-service-urls-and-oidc-provisioning.md)).
- **Account linking**: if an account with the same email exists, SSO sign-in is refused (409) rather than merged. Sign in locally, then `POST /api/v1/auth/oidc/link` (browser session) to link the identity. Exception: an operator-approved `Q8_OIDC_AUTO_LINK` binding links that exact `(issuer, sub)` to its configured user when the emails match; otherwise the sign-in is refused with `sso_error=conflict`.
- The sign-in attempt lives 10 minutes.

## Workspaces and roles

Every user gets a personal workspace with slug `u-<username>`. Other workspaces: `POST /api/v1/workspaces` with `name` and optional `slug` (`^[a-z0-9][a-z0-9-]{0,62}$`; 422 invalid, 409 taken). `GET /api/v1/workspaces` lists yours ([ADR 0021](../decisions/0021-workspace-slugs-in-urls.md)).

Roles ([ADR 0020](../decisions/0020-blueprint-workspace-roles.md)):

| Role | Can do |
| --- | --- |
| `viewer` | Read flows, the member list and other workspace data. |
| `developer` | Viewer, plus change flows, the vault, MCP inspector and OpenAPI specs. |
| `admin` | Developer, plus manage members, invites and group mappings. Cannot remove or re-role an owner. |
| `owner` | Admin, plus owner-only actions such as integration bindings. Granted manually only; the API rejects `owner` in invites, members and mappings. The last owner cannot be removed. |

Membership is re-read on every request, so role changes apply immediately.

## URLs

The session carries no workspace; the URL does.

| Purpose | URL |
| --- | --- |
| Workspace API | `/api/v1/w/{slug}/...` (flows, vault, members, invites, group-mappings, ...) |
| Webhooks | `/hook/{slug}/{flow_id}` and `/hook/{slug}/{flow_id}/{path}` |
| Editor socket | `/ws/engine?workspace={slug}` (400 if missing; 404 if unknown or not a member) |
| Outside the prefix | `/api/v1/workspaces`, `/api/v1/invites/{token}`, `/api/v1/plugins`, `/api/v1/health`, `/api/v1/ready`, `/api/v1/info`, `POST /api/v1/integrations/events/{binding}` |

An unknown or foreign slug returns the same 404. A slug is a label, not a secret: hook URLs reveal it.

## Members, invites and groups

All of these are under `/api/v1/w/{slug}` and need admin or owner (the member list is readable by any member).

- Members: `GET|POST /members` (add an existing user by `email` and `role`), `DELETE /members/{user_id}`. Each member in the list carries `joined_at`.
- Invite links: `GET|POST /invites` (`role`, optional `email` pin, `expires_in_hours`, `max_uses`), `DELETE /invites/{invite_id}` ([ADR 0006](../decisions/0006-workspace-invitations.md)). The token (prefix `q8inv_`) is shown once. Defaults: 7 days, single use. The invitee opens `/invite/{token}`, signs in or registers, and `POST /api/v1/invites/{token}/accept` joins them. Invalid, expired, revoked and used-up invites are one indistinguishable 404.
- Group mappings: `GET|POST /group-mappings` (`oidc_group`, `role`), `DELETE /group-mappings/{mapping_id}` ([ADR 0005](../decisions/0005-oidc-group-role-mapping.md)). Reconciled at OIDC login and when mappings change; the highest mapped role wins. Manual memberships are never changed. Group names are case-sensitive exact matches (Keycloak full-path groups need the path). IdP revocations apply at the user's next SSO login; sessions last 24 hours.

## Activity log

Admins and owners can read who did what in a workspace: `GET /audit-events?limit=&before=&action=` (newest first, at most 200 per page, `before` is the `next_cursor` of the previous page, `action` is an exact action such as `flow.deploy` or a prefix such as `flow.`). The editor shows it under workspace settings, Activity. Recorded: flow create, delete, deploy, manual run (not runs started by hooks or schedules, which are in the flow's execution history) and stop; vault store and delete (key name only); member add and remove; invite create, revoke and accept; SSO group mapping create and delete. Credential values, invite tokens and invited email addresses are never recorded. Events cannot be changed or deleted through the application (database policies and triggers enforce it). There is no export or retention setting, and a database administrator can still alter them; an event is skipped, with an error in the server log, if its write fails ([ADR 0027](../decisions/0027-workspace-audit-log.md)).

## Flow revisions and presence

([ADR 0007](../decisions/0007-flow-revisions-and-presence.md), field renamed by ADR 0021.) `PUT /api/v1/w/{slug}/flows/{id}` takes `expected_version`; a stale save returns 409 with `current_revision` and the last editor. The editor can reload or overwrite. Presence (who has a flow open) is advisory and never authorizes anything; it is shared across replicas only with PostgreSQL (15 s TTL).

## Vault

Credentials are workspace-scoped: `GET|POST /api/v1/w/{slug}/vault`, `GET|DELETE /api/v1/w/{slug}/vault/{key}`. Reading a secret value, storing and deleting need `developer` or higher. Nodes reference secrets by key (for example `vault:<key>` params) rather than embedding them. The vault is encrypted with `Q8_VAULT_SECRET`; losing it makes stored credentials unreadable.

See [deployment](deployment-kubernetes.md), [configuration](configuration.md) and [status](../status.md).
