# 0021: Workspace slugs in URLs

Status: accepted

## Context

- The active workspace was a signed `workspace_id` claim in the session JWT, switched with `POST /auth/workspace` and `POST /auth/workspace/for-flow/{flow_id}`, and cross-checked against an `X-Z8-Workspace` header (409 on mismatch). Two tabs shared one cookie, so one tab's switch invalidated the other.
- ADR 0006 line 21 declined workspace slugs: webhook URLs stayed `/hook/{flow_id}` and the blueprint's `/api/v1/w/{slug}` prefix was not adopted, on the grounds that a slug leaks tenant names and breaks deployed hooks.
- The blueprint wants the workspace in the URL (`/api/v1/w/{slug}/...`, `/hook/{workspace_slug}/{flow_id}`, `/ws/engine?workspace={slug}`) and `expected_version` on flow saves. No clients run yet, so URLs and request names may break without a compatibility path.

## Decision

- A workspace has a unique `slug` matching `^[a-z0-9][a-z0-9-]{0,62}$`, produced and checked by `z8run_storage::slug` (`slugify`, `is_valid_slug`). Personal workspaces get `u-` plus the slugified username. Other workspaces get the slugified name, or an explicit `slug` in `POST /api/v1/workspaces` (422 when invalid, 409 when taken). A derived slug that collides gets `-` plus the last six characters of the workspace id; a name with no usable characters becomes `w-<six characters>`. Usernames stay unrestricted, so personal slugs always go through `slugify`.
- Migrations: PostgreSQL V22 and SQLite V21 add `workspaces.slug`, backfill every workspace, then make it `NOT NULL` and unique (PostgreSQL also adds a `CHECK` with the slug pattern; SQLite relies on the API validation). Both backfill from Rust with the shared helper, inside the migration transaction, instead of SQL `regexp_replace`, so both backends derive identical slugs and personal workspaces (whose ids are UUIDv5 values) are recognised. PostgreSQL V22 sets `z8run.rls_bypass` in its transaction because row-level security is forced since V20 (ADR 0019). SQLite rebuilds `workspaces` with foreign keys off, like V6.
- `WorkspaceRepository` gains `workspace_id_by_slug` and `workspace_slug` (PostgreSQL reads through the system context); `create_workspace` takes an optional slug; `Workspace` and `WorkspaceMembership` carry `slug`.
- Every workspace-scoped route and the workspace administration routes (members, invites, group mappings) move under `/api/v1/w/{slug}/...`. `workspace_middleware` resolves `{slug}` and requires live membership of the JWT user; an unknown, malformed or foreign slug is the same 404, so slugs cannot be enumerated. These stay outside the prefix: `GET|POST /api/v1/workspaces`, `GET /api/v1/invites/{token}` and `POST /api/v1/invites/{token}/accept`, plugins, health/ready/info and `POST /api/v1/integrations/events/{binding}`.
- The session selects no workspace. The JWT `workspace_id` claim, the `X-Z8-Workspace` header check and its CORS entries, and `POST /auth/workspace` and `/auth/workspace/for-flow/{flow_id}` are removed (nothing needed the claim, so it is not kept as a default). Login, register, `GET /auth/session` and `GET /auth/me` return `workspaces[]` (`id`, `name`, `slug`, `role`) and `default_workspace_slug` (the personal workspace while the user is still a member). `workspace_role` and `active_workspace_id` are gone; the role comes from the workspace list. Accepting an invite also returns `workspace_slug`.
- `PUT /api/v1/w/{slug}/flows/{id}` takes `expected_version` (renamed from `expected_revision`); the 409 body and all responses keep `revision` and `current_revision`.
- Hooks are `ANY /hook/{workspace_slug}/{flow_id}` and `/hook/{workspace_slug}/{flow_id}/{*path}`; the old `/hook/{flow_id}` routes are removed. `hook_handler` runs `find_hook_route_scoped`, then requires the slug to resolve to the matched workspace, otherwise the same 404. Deployment responses return `/hook/{slug}/{flow_id}{path}`.
- `GET /ws/engine?workspace={slug}` is required: 400 when missing, 404 when the slug is unknown or the caller is not a member. The connection is bound to that workspace; the existing live membership checks stay.
- Frontend: `activeWorkspaceSlug` lives in the auth store (remembered per tab in `sessionStorage`), switching is client-side and still clears stores and reconnects the socket, `inWorkspace(path)` builds `w/{slug}/...`, and a deep link to a flow in another member workspace is found by probing the user's workspaces.

Supersedes: ADR 0006 line 21 (no slugs; webhook URLs and the session-claimed workspace); the workspace route paths in ADR 0005 line 18 and ADR 0006 line 19 (they move under `/api/v1/w/{slug}/`); ADR 0007's `expected_revision` request field and `/api/v1/flows/{id}` path (now `expected_version` on `/api/v1/w/{slug}/flows/{id}`). Their other content stands.

## Consequences

- A slug is a label, not a capability or a secret: isolation still comes from live membership checks and PostgreSQL row-level security (ADR 0019). Slugs of workspaces a user belongs to are visible to that user; non-members learn nothing from a 404.
- Public hook URLs reveal the workspace slug (`u-<username>` for personal workspaces). That is the cost the blueprint accepts; use a workspace with a neutral slug for hooks that must not name a person.
- Deployed hook URLs change. Existing deployments keep their stored routes, but callers must switch to the slugged URL; the editor shows the new URLs after the next deploy.
- A slug does not follow later renames of the workspace name or username, and there is no slug-rename endpoint.
- Sessions issued before this change still decode (the extra claim is ignored). Clients written for the old paths, the header, the switch endpoints or `expected_revision` break.
- Two tabs can work in different workspaces on one session. A user with no membership gets an empty list and `default_workspace_slug: null`.
- The slug uniqueness check on user and workspace creation is check-then-insert; a concurrent race surfaces as the unique index conflict (409), not as a duplicate.
- Security review required: workspace authorization now depends on the URL slug resolution in `workspace_middleware`, `hook_handler` and `ws_handler`.
