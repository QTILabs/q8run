# 0020: Blueprint workspace roles

Status: accepted

## Context

- Workspace roles were `owner|editor|viewer`. ADR 0005 line 13 declined the blueprint's `admin` and `developer` names; ADR 0006 limited invite roles to `editor|viewer` and made member, invite and group-mapping administration owner-only.
- The blueprint names four roles. No client runs yet, so a rename costs no compatibility. The role is not a JWT claim (`Claims` has no role field); `workspace_middleware` re-reads the live membership on every request, so the rename touches storage, the API gates and the UI only.

## Decision

- Roles are `owner|admin|developer|viewer`, ranked 3, 2, 1, 0 (`WorkspaceRole::rank`). `editor` is removed.
- `developer` replaces `editor`: owner, admin and developer may change flows, the vault, the MCP inspector and OpenAPI specs (`require_developer`). A viewer reads only.
- Owner or admin administer members, invites and group mappings (`require_admin`), replacing the owner-only rule in ADR 0006 and ADR 0005.
- Owner stays manual-only: members, invites and group mappings may grant `admin|developer|viewer`, and the API rejects `owner`. An admin cannot remove an owner or change an owner's role (adding an existing owner by email counts as a role change); the last owner still cannot be removed.
- Integration bindings stay owner-only. The blueprint does not mention them, and a binding grants ingress for a workspace.
- Group reconciliation picks the highest-ranked mapped role (ADR 0005's "editor > viewer" becomes rank order).
- Migrations: PostgreSQL V21 and SQLite V20 map stored `editor` to `developer` in `workspace_members`, `workspace_group_mappings` and `workspace_invites`, and replace the role `CHECK` constraints (members: `owner|admin|developer|viewer`; mappings and invites: `admin|developer|viewer`). PostgreSQL V21 sets `z8run.rls_bypass` inside its transaction because row-level security is forced since V20 (ADR 0019). SQLite rebuilds the three tables.

Supersedes: ADR 0005 line 13 and its role, mapping and owner-only bullets; ADR 0006's invite-role and owner-only administration bullets. Their other content stands.

## Consequences

- Existing `editor` members become `developer`; permissions are unchanged. Existing owners and viewers are unchanged.
- Admins can add other admins and remove admins, developers and viewers. Only an owner can remove or change an owner.
- Frontend: `canEdit` allows owner, admin and developer; `canManage` allows owner and admin.
- A rollback to a build that only knows `editor` cannot read `admin` or `developer` rows.
- Security review required: authorization and role-escalation paths change.
