/** Query keys for every server read. Mutations invalidate these. */
export const qk = {
  workspaces: () => ["workspaces"] as const,
  flows: (slug: string) => ["flows", slug] as const,
  flow: (slug: string, id: string) => ["flow", slug, id] as const,
  flowExists: (slug: string, id: string) => ["flow-exists", slug, id] as const,
  vault: (slug: string) => ["vault", slug] as const,
  members: (slug: string) => ["members", slug] as const,
  invites: (slug: string) => ["invites", slug] as const,
  audit: (slug: string, area: string) => ["audit", slug, area] as const,
  groupMappings: (slug: string) => ["group-mappings", slug] as const,
  plugins: (slug: string) => ["plugins", slug] as const,
  openApiSpecs: (slug: string) => ["openapi-specs", slug] as const,
  openApiOperations: (slug: string, specId: string) =>
    ["openapi-operations", slug, specId] as const,
  /** Prefix of every flow's history in a workspace. */
  executionHistory: (slug: string) => ["executions", slug] as const,
  executions: (slug: string, flowId: string) =>
    [...qk.executionHistory(slug), flowId] as const,
  me: () => ["auth", "me"] as const,
  /** GET /auth/me, read fresh for the account page (`me` holds the session probe). */
  profile: () => ["auth", "profile"] as const,
  authConfig: () => ["auth", "config"] as const,
  invitePreview: (token: string) => ["invite-preview", token] as const,
};
