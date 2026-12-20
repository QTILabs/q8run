# 0027: Workspace audit log

Status: accepted (2026-12-20, project owner asked for it to be built)

## Context

Admins cannot see who changed what in a workspace. `flows.updated_by` and deployment revisions record only the last actor of one resource, run history records executions, and nothing records vault changes, membership changes or invites. Enterprise use needs an activity trail that an admin can read and that members cannot edit.

## Decision

- **Table `audit_events`** (SQLite and PostgreSQL, one migration each): `id` (UUID v7, text), `workspace_id` (FK to `workspaces`, `ON DELETE CASCADE`), `actor_user_id` (nullable text, no FK so a deleted user keeps their history), `actor_name` (the username when the event happened), `action` (text such as `flow.deploy`), `target_type`, `target_id` (nullable), `target_name` (nullable, the display name when the event happened), `metadata` (JSON text, at most 2 KiB), `created_at`. Index on `(workspace_id, created_at DESC, id DESC)`.
- **Append-only.** The repository offers `append_audit_event` and `list_audit_events_in_workspace` only; there is no update or delete. PostgreSQL gets the same row-level security policy as other tenant tables ([ADR 0019](0019-postgres-row-level-security.md)); SQLite filters by `workspace_id` in the application.
- **Who writes.** Only server code that has already authorised the request writes events, from the authenticated workspace context, never from request-body identifiers. Metadata is built from named fields by the handler; request bodies are never copied in. **Secrets are never recorded**: vault events carry the key name only, invite events carry the role and expiry but not the token, and group-mapping events carry the group name and role.
- **First set of actions.**
  - Flows: `flow.create`, `flow.delete`, `flow.deploy`, `flow.run`, `flow.stop`. Saves are not recorded (autosave would drown the log; the revision and `updated_by` already exist).
  - Vault: `vault.store`, `vault.delete`.
  - Members: `member.add`, `member.remove` (there is no role-change endpoint yet).
  - SSO group mappings: `group_mapping.create`, `group_mapping.delete`.
  - Invites: `invite.create`, `invite.revoke`, `invite.accept`.
- **Read API.** `GET /api/v1/w/{slug}/audit-events?limit=&before=&action=` returns newest first, `limit` default 50 and at most 200, keyset cursor on `(created_at, id)`, optional exact `action` or prefix such as `flow.`. Admin or owner only; other roles get 403 and non-members the usual 404.
- **Editor.** Workspace settings gets an "Activity" section for admins and owners that lists the events with a filter by area and "Load more".
- **Failure handling.** The event is appended after the action succeeds. If the append fails, the error is logged and the request still succeeds, because undoing a completed action is not possible in these handlers.

## Consequences

- An event can be missing when the audit write fails (logged as an error); the log is an activity trail, not a guarantee that every action was recorded.
- Not recorded in this slice: sign-in and sign-out, failed logins, workspace rename/delete (not implemented), integration bindings, plugin approval, hook calls, and flow saves. They can be added as new `action` values without a schema change.
- There is no retention or export. Rows stay until the workspace is deleted.
- Events are not tamper-evident (no hash chain or external sink); anyone with direct database write access can alter them.
- Display names are stored as they were at the time, so renaming a user or flow does not rewrite history.
