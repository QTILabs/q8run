/**
 * Schemas for the data the app receives from the server (R-09).
 *
 * Each response type is derived from its schema (`v.InferOutput`), so the
 * checks and the types can't drift apart. Objects are "loose": fields the
 * server adds later pass through untouched instead of being stripped.
 */

import * as v from "valibot";

/** A string-keyed object. Valibot's `record` also accepts arrays; the API never means that. */
function plainRecord<const T extends v.GenericSchema>(value: T) {
  return v.pipe(
    v.unknown(),
    v.check((input) => !Array.isArray(input), "Expected an object"),
    v.record(v.string(), value),
  );
}

const nonEmpty = v.pipe(v.string(), v.minLength(1));
const uuid = v.pipe(v.string(), v.uuid());
const revision = v.pipe(v.number(), v.integer(), v.minValue(1));

// ── Auth ─────────────────────────────────────────────────

export const WorkspaceRoleSchema = v.picklist([
  "owner",
  "admin",
  "developer",
  "viewer",
]);
export type WorkspaceRole = v.InferOutput<typeof WorkspaceRoleSchema>;

export const WorkspaceSchema = v.looseObject({
  id: v.string(),
  name: v.string(),
  /** URL label: `/api/v1/w/{slug}/...`. */
  slug: v.string(),
  role: WorkspaceRoleSchema,
});
export type Workspace = v.InferOutput<typeof WorkspaceSchema>;

export const UserInfoSchema = v.looseObject({
  id: v.string(),
  email: v.string(),
  username: v.string(),
  roles: v.array(v.string()),
  /** Workspaces the user belongs to. The session selects none of them. */
  workspaces: v.array(WorkspaceSchema),
  /** Slug the UI opens first (the personal workspace); null with no membership. */
  default_workspace_slug: v.nullable(v.string()),
});
export type UserInfo = v.InferOutput<typeof UserInfoSchema>;

/** GET /auth/me: the user plus the current account's OIDC link status.
 *  Optional: an older server omits it, which means unknown, not unlinked. */
export const ProfileSchema = v.looseObject({
  ...UserInfoSchema.entries,
  oidc_linked: v.optional(v.nullable(v.boolean())),
});

/** Login/register body. The session token is NOT here: it lives only in
 *  the HttpOnly cookie (A-09). */
export const AuthResponseSchema = v.looseObject({ user: UserInfoSchema });
export type AuthResponse = v.InferOutput<typeof AuthResponseSchema>;

export const AuthConfigSchema = v.looseObject({
  oidcEnabled: v.boolean(),
  localEnabled: v.boolean(),
  oidcOnly: v.boolean(),
  oidcButtonLabel: v.nullable(v.string()),
});
export type AuthConfig = v.InferOutput<typeof AuthConfigSchema>;

/** Session probe: always 200, `user` is null when signed out. */
export const SessionResponseSchema = v.looseObject({
  user: v.nullable(UserInfoSchema),
});
export type SessionResponse = v.InferOutput<typeof SessionResponseSchema>;

export const WorkspaceListResponseSchema = v.looseObject({
  workspaces: v.array(WorkspaceSchema),
});
export type WorkspaceListResponse = v.InferOutput<
  typeof WorkspaceListResponseSchema
>;

export const GrantableRoleSchema = v.picklist(["admin", "developer", "viewer"]);
export type GrantableRole = v.InferOutput<typeof GrantableRoleSchema>;

export const GroupMappingSchema = v.looseObject({
  id: v.string(),
  oidc_group: v.string(),
  role: GrantableRoleSchema,
  created_at: v.string(),
});
export type GroupMapping = v.InferOutput<typeof GroupMappingSchema>;

export const GroupMappingListSchema = v.looseObject({
  mappings: v.array(GroupMappingSchema),
});

export const WorkspaceMemberSchema = v.looseObject({
  user_id: v.string(),
  email: v.string(),
  username: v.string(),
  role: WorkspaceRoleSchema,
  source: v.picklist(["manual", "oidc_group"]),
  /** ISO timestamp of when the membership was created. */
  joined_at: v.optional(v.string()),
});
export type WorkspaceMember = v.InferOutput<typeof WorkspaceMemberSchema>;

export const WorkspaceMemberListSchema = v.looseObject({
  members: v.array(WorkspaceMemberSchema),
});

export const AuditEventSchema = v.looseObject({
  id: v.string(),
  actor_user_id: v.nullable(v.string()),
  actor_name: v.nullable(v.string()),
  action: v.string(),
  target_type: v.string(),
  target_id: v.nullable(v.string()),
  target_name: v.nullable(v.string()),
  metadata: v.record(v.string(), v.unknown()),
  created_at: v.string(),
});
export type AuditEvent = v.InferOutput<typeof AuditEventSchema>;

export const AuditEventListSchema = v.looseObject({
  events: v.array(AuditEventSchema),
  /** Pass as `before` to get the next, older page; null on the last page. */
  next_cursor: v.nullable(v.string()),
});
export type AuditEventList = v.InferOutput<typeof AuditEventListSchema>;

const inviteEntries = {
  id: v.string(),
  role: GrantableRoleSchema,
  invited_email: v.nullable(v.string()),
  max_uses: v.nullable(v.number()),
  uses_count: v.number(),
  expires_at: v.string(),
  created_at: v.string(),
  status: v.picklist(["active", "expired", "revoked", "exhausted"]),
};

export const InviteSchema = v.looseObject(inviteEntries);
export type Invite = v.InferOutput<typeof InviteSchema>;

export const InviteListSchema = v.looseObject({
  invites: v.array(InviteSchema),
});

/** Creation response: the only time the token and URL are available. */
export const CreatedInviteSchema = v.looseObject({
  ...inviteEntries,
  token: v.string(),
  url: v.string(),
});
export type CreatedInvite = v.InferOutput<typeof CreatedInviteSchema>;

export const InvitePreviewSchema = v.looseObject({
  workspace_id: v.string(),
  workspace_name: v.string(),
  role: GrantableRoleSchema,
  expires_at: v.string(),
  invited_email: v.nullable(v.string()),
});
export type InvitePreview = v.InferOutput<typeof InvitePreviewSchema>;

export const InviteAcceptSchema = v.looseObject({
  workspace_id: v.string(),
  workspace_slug: v.string(),
  role: GrantableRoleSchema,
});

// ── Flows ────────────────────────────────────────────────

export const FlowSummarySchema = v.looseObject({
  id: nonEmpty,
  name: v.string(),
  description: v.string(),
  /** Derived from the last execution when the flow has run, else the stored status. */
  status: v.string(),
  /** ISO timestamp of the last execution, or null if it has never run. */
  last_run_at: v.nullable(v.string()),
  /** True while the flow's public hooks or schedules are live. */
  deployed: v.optional(v.boolean()),
  nodes: v.number(),
  edges: v.number(),
  created_at: v.string(),
  updated_at: v.string(),
  revision,
  updated_by: v.nullable(uuid),
});
export type FlowSummary = v.InferOutput<typeof FlowSummarySchema>;

export const FlowListResponseSchema = v.looseObject({
  flows: v.array(FlowSummarySchema),
  total: v.number(),
});
export type FlowListResponse = v.InferOutput<typeof FlowListResponseSchema>;

/** The flow the editor loads. The canvas maps over `canvas_nodes` and
 *  `canvas_edges`, so they must be arrays when present. */
export const FlowDetailSchema = v.looseObject({
  id: nonEmpty,
  name: v.string(),
  description: v.string(),
  version: v.string(),
  status: v.string(),
  /** True while the flow's public hooks are live (deployed snapshot exists). */
  deployed: v.optional(v.boolean()),
  nodes: v.array(v.unknown()),
  edges: v.array(v.unknown()),
  canvas_nodes: v.nullish(v.array(v.unknown())),
  canvas_edges: v.nullish(v.array(v.unknown())),
  viewport: v.object({ x: v.number(), y: v.number(), zoom: v.number() }),
  config: v.unknown(),
  created_at: v.string(),
  updated_at: v.string(),
  revision,
  updated_by: v.nullable(uuid),
});
export type FlowDetail = v.InferOutput<typeof FlowDetailSchema>;

/**
 * What a run did per node and per connection (`executions.node_logs`, written
 * by the API's execution recorder). Keys are engine node ids. Runs recorded
 * before the log existed carry `{}`, which parses to no nodes.
 */
export const NodeLogsSchema = v.looseObject({
  version: v.optional(v.number()),
  /** Some run data was not recorded. */
  partial: v.optional(v.boolean()),
  /** The log was too large to keep the output previews. */
  outputs_dropped: v.optional(v.boolean()),
  nodes: v.optional(
    v.record(
      v.string(),
      v.looseObject({
        status: v.string(),
        duration_us: v.optional(v.number()),
        output: v.optional(v.unknown()),
        error: v.optional(v.string()),
      }),
    ),
  ),
  /** `"{from engine id}>{to engine id}"` → messages sent. */
  edges: v.optional(v.record(v.string(), v.number())),
});
export type NodeLogs = v.InferOutput<typeof NodeLogsSchema>;

/** One persisted run of a flow (`GET /flows/{id}/executions`). */
export const ExecutionRecordSchema = v.looseObject({
  id: v.string(),
  flow_id: v.string(),
  trace_id: v.string(),
  status: v.string(),
  started_at: v.string(),
  completed_at: v.nullish(v.string()),
  duration_ms: v.nullish(v.number()),
  error: v.nullish(v.string()),
  node_logs: v.optional(v.unknown()),
});
export type ExecutionRecord = v.InferOutput<typeof ExecutionRecordSchema>;

export const ExecutionListResponseSchema = v.looseObject({
  flow_id: v.string(),
  executions: v.array(ExecutionRecordSchema),
});
export type ExecutionListResponse = v.InferOutput<
  typeof ExecutionListResponseSchema
>;

export const FlowConflictSchema = v.looseObject({
  error: v.string(),
  current_revision: revision,
  updated_by: v.nullable(uuid),
});
export type FlowConflict = v.InferOutput<typeof FlowConflictSchema>;

/** Create/import response: the app navigates to its id. */
export const CreateFlowResponseSchema = v.looseObject({
  id: nonEmpty,
  name: v.string(),
  description: v.optional(v.string()),
  status: v.optional(v.string()),
  created_at: v.optional(v.string()),
});
export type CreateFlowResponse = v.InferOutput<typeof CreateFlowResponseSchema>;

/** Start/deploy response. `node_map` links engine events (by core node id)
 *  to canvas nodes. */
export const StartFlowResponseSchema = v.pipe(
  v.looseObject({
    flow_id: v.string(),
    trace_id: v.optional(v.string()),
    status: v.picklist(["deployed", "scheduled", "queued"]),
    node_map: plainRecord(v.string()),
    routes: v.optional(
      v.array(v.object({ method: v.string(), path: v.string() })),
    ),
    deployment_revision_id: v.optional(uuid),
  }),
  v.rawCheck(({ dataset, addIssue }) => {
    if (
      dataset.typed &&
      dataset.value.status === "queued" &&
      !dataset.value.trace_id
    ) {
      addIssue({
        message: "Queued flow starts require a trace ID",
        path: [
          {
            type: "object",
            origin: "value",
            input: dataset.value,
            key: "trace_id",
            value: undefined,
          },
        ],
      });
    }
  }),
);
export type StartFlowResponse = v.InferOutput<typeof StartFlowResponseSchema>;

// ── Engine events (WebSocket) ────────────────────────────

/** An engine event. Unknown event types are kept (the log shows them
 *  generically); known fields must have the right type. */
export const EngineEventSchema = v.looseObject({
  type: nonEmpty,
  flow_id: v.optional(v.string()),
  trace_id: v.optional(v.string()),
  node_id: v.optional(v.string()),
  from_node: v.optional(v.string()),
  to_node: v.optional(v.string()),
  message_id: v.optional(v.string()),
  duration_us: v.optional(v.number()),
  duration_ms: v.optional(v.number()),
  error: v.optional(v.string()),
  /** Payload preview for message_sent events */
  payload: v.optional(v.unknown()),
  /** Output preview for node_completed events */
  output: v.optional(v.unknown()),
  /** Streaming chunk for stream_chunk events */
  chunk: v.optional(v.string()),
  /** Whether streaming is complete for stream_chunk events */
  done: v.optional(v.boolean()),
});
export type EngineEvent = v.InferOutput<typeof EngineEventSchema>;

export const FlowPresenceUserSchema = v.looseObject({
  user_id: uuid,
  username: v.string(),
});
export type FlowPresenceUser = v.InferOutput<typeof FlowPresenceUserSchema>;

export const FlowPresenceEventSchema = v.looseObject({
  type: v.literal("flow_presence"),
  flow_id: uuid,
  users: v.array(FlowPresenceUserSchema),
});
export type FlowPresenceEvent = v.InferOutput<typeof FlowPresenceEventSchema>;

// ── Plugins ──────────────────────────────────────────────

const PORT_TYPES = [
  "any",
  "string",
  "number",
  "boolean",
  "object",
  "array",
  "binary",
] as const;

export const PluginPortSchema = v.looseObject({
  id: v.string(),
  name: v.string(),
  // Types the editor doesn't know are shown as `any`.
  type: v.fallback(v.picklist(PORT_TYPES), "any"),
  required: v.optional(v.boolean(), false),
});

/** One entry of GET /plugins, shaped like an editor node definition. */
export const PluginEntrySchema = v.looseObject({
  type: nonEmpty,
  label: v.optional(v.string()),
  description: v.optional(v.string()),
  icon: v.optional(v.string()),
  inputs: v.optional(v.array(PluginPortSchema), []),
  outputs: v.optional(v.array(PluginPortSchema), []),
  defaultConfig: v.optional(plainRecord(v.unknown()), {}),
});
export type PluginEntry = v.InferOutput<typeof PluginEntrySchema>;

export const PluginListSchema = v.looseObject({
  plugins: v.array(v.unknown()),
});

export const McpToolSchema = v.looseObject({
  name: nonEmpty,
  description: v.optional(v.string()),
  inputSchema: plainRecord(v.unknown()),
});
export type McpTool = v.InferOutput<typeof McpToolSchema>;

export const McpToolsResponseSchema = v.looseObject({
  tools: v.array(McpToolSchema),
});

export const OpenApiSpecSummarySchema = v.looseObject({
  id: nonEmpty,
  name: v.string(),
  title: v.optional(v.string()),
  specVersion: v.optional(v.string()),
  createdAt: v.optional(v.string()),
  operationCount: v.optional(v.number()),
});
export type OpenApiSpecSummary = v.InferOutput<typeof OpenApiSpecSummarySchema>;

export const OpenApiSpecListSchema = v.looseObject({
  specs: v.array(OpenApiSpecSummarySchema),
});

export const OpenApiOperationSchema = v.looseObject({
  operationId: nonEmpty,
  method: nonEmpty,
  path: nonEmpty,
  summary: v.nullish(v.string()),
  parameters: v.optional(
    v.array(
      v.looseObject({
        name: v.string(),
        location: v.string(),
        required: v.optional(v.boolean(), false),
        schema: v.optional(v.unknown()),
      }),
    ),
    [],
  ),
  requestBody: v.nullish(v.unknown()),
  securitySchemes: v.optional(v.array(v.string()), []),
});
export type OpenApiOperation = v.InferOutput<typeof OpenApiOperationSchema>;

export const OpenApiOperationsResponseSchema = v.looseObject({
  servers: v.optional(v.array(v.string()), []),
  operations: v.array(OpenApiOperationSchema),
});
export type OpenApiOperationsResponse = v.InferOutput<
  typeof OpenApiOperationsResponseSchema
>;
