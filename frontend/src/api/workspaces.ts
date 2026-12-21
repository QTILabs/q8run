import { parse } from "valibot";
import { api, workspacePath } from "~/api/client";
import {
  type AuditEventList,
  AuditEventListSchema,
  type CreatedInvite,
  CreatedInviteSchema,
  type GrantableRole,
  type GroupMapping,
  GroupMappingListSchema,
  GroupMappingSchema,
  type Invite,
  InviteAcceptSchema,
  InviteListSchema,
  type InvitePreview,
  InvitePreviewSchema,
  type WorkspaceMember,
  WorkspaceMemberListSchema,
  type Workspace,
  WorkspaceSchema,
} from "~/lib/schemas";

export type {
  AuditEvent,
  AuditEventList,
  CreatedInvite,
  GroupMapping,
  GrantableRole,
  Invite,
  InvitePreview,
  WorkspaceMember,
} from "~/lib/schemas";

export interface CreateInviteInput {
  role: GrantableRole;
  email?: string;
  expires_in_hours: number;
  /** `null` means unlimited (only valid without an email). */
  max_uses: number | null;
}

export const workspacesApi = {
  create: (name: string): Promise<Workspace> =>
    api
      .post("workspaces", { json: { name } })
      .json<unknown>()
      .then((v) => parse(WorkspaceSchema, v)),

  /** Newest first. Admin or owner only. `action` is an exact action or a prefix ending in `.`. */
  listAuditEvents: (
    slug: string,
    params: { action?: string; before?: string; limit?: number } = {},
  ): Promise<AuditEventList> =>
    api
      .get(workspacePath(slug, "audit-events"), {
        searchParams: Object.fromEntries(
          Object.entries(params).filter(([, v]) => v !== undefined),
        ) as Record<string, string | number>,
      })
      .json<unknown>()
      .then((v) => parse(AuditEventListSchema, v)),

  listGroupMappings: (slug: string): Promise<GroupMapping[]> =>
    api
      .get(workspacePath(slug, "group-mappings"))
      .json<unknown>()
      .then((v) => parse(GroupMappingListSchema, v).mappings),

  createGroupMapping: (
    slug: string,
    oidcGroup: string,
    role: GrantableRole,
  ): Promise<GroupMapping> =>
    api
      .post(workspacePath(slug, "group-mappings"), {
        json: { oidc_group: oidcGroup, role },
      })
      .json<unknown>()
      .then((v) => parse(GroupMappingSchema, v)),

  deleteGroupMapping: (slug: string, mappingId: string) =>
    api
      .delete(workspacePath(slug, `group-mappings/${mappingId}`))
      .json<unknown>(),

  listMembers: (slug: string): Promise<WorkspaceMember[]> =>
    api
      .get(workspacePath(slug, "members"))
      .json<unknown>()
      .then((v) => parse(WorkspaceMemberListSchema, v).members),

  addMember: (slug: string, email: string, role: GrantableRole) =>
    api
      .post(workspacePath(slug, "members"), { json: { email, role } })
      .json<unknown>(),

  removeMember: (slug: string, userId: string) =>
    api.delete(workspacePath(slug, `members/${userId}`)).json<unknown>(),

  listInvites: (slug: string): Promise<Invite[]> =>
    api
      .get(workspacePath(slug, "invites"))
      .json<unknown>()
      .then((v) => parse(InviteListSchema, v).invites),

  createInvite: (
    slug: string,
    input: CreateInviteInput,
  ): Promise<CreatedInvite> =>
    api
      .post(workspacePath(slug, "invites"), { json: input })
      .json<unknown>()
      .then((v) => parse(CreatedInviteSchema, v)),

  revokeInvite: (slug: string, inviteId: string) =>
    api.delete(workspacePath(slug, `invites/${inviteId}`)).json<unknown>(),

  previewInvite: (token: string): Promise<InvitePreview> =>
    api
      .get(`invites/${encodeURIComponent(token)}`)
      .json<unknown>()
      .then((v) => parse(InvitePreviewSchema, v)),

  acceptInvite: (token: string) =>
    api
      .post(`invites/${encodeURIComponent(token)}/accept`)
      .json<unknown>()
      .then((v) => parse(InviteAcceptSchema, v)),
};
