import type { Page } from "@playwright/test";

const me = {
  id: "u1",
  email: "ada@example.com",
  username: "ada",
  roles: ["owner"],
  workspaces: [
    { id: "w1", name: "Ada", slug: "ada", role: "owner" },
    { id: "w2", name: "Team", slug: "team", role: "viewer" },
  ],
  default_workspace_slug: "ada",
};

export const FLOW_ID = "f1111111-1111-4111-8111-111111111111";

const node = (
  id: string,
  label: string,
  type: string,
  category: string,
  x: number,
  y: number,
  config: Record<string, unknown> = {},
  inputs = true,
) => ({
  id,
  type: "q8node",
  position: { x, y },
  data: {
    label,
    type,
    category,
    config,
    status: "idle",
    inputs: inputs ? [{ id: "in", name: "in", type: "any" }] : [],
    outputs: [{ id: "out", name: "out", type: "any" }],
  },
});

const flow = {
  id: FLOW_ID,
  name: "Order intake",
  description: "",
  version: "1",
  status: "draft",
  revision: 1,
  deployed: false,
  nodes: [],
  edges: [],
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
  updated_by: null,
  viewport: { x: 40, y: 40, zoom: 1 },
  config: {},
  canvas_nodes: [
    node(
      "n1",
      "Webhook",
      "webhook",
      "input",
      40,
      120,
      { path: "/orders" },
      false,
    ),
    node("n2", "Validate", "function", "process", 380, 120),
    node("n3", "Notify", "http-request", "communication", 720, 120, {
      method: "post",
      url: "https://hooks.example.test/x",
    }),
  ],
  canvas_edges: [
    {
      id: "e1",
      source: "n1",
      sourceHandle: "out",
      target: "n2",
      targetHandle: "in",
    },
    {
      id: "e2",
      source: "n2",
      sourceHandle: "out",
      target: "n3",
      targetHandle: "in",
    },
  ],
};

const summary = (id: string, name: string, status: string, nodes: number) => ({
  id,
  name,
  description: "",
  status,
  last_run_at: status === "draft" ? null : "2026-12-18T17:00:00Z",
  nodes,
  edges: nodes - 1,
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-12-10T10:00:00Z",
  revision: 1,
  updated_by: null,
});

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

/** Signed-in session with a small, fixed workspace. No network leaves the page. */
export async function mockApi(
  page: Page,
  options: {
    executions?: unknown[];
    flow?: unknown;
    workspaces?: typeof me.workspaces;
  } = {},
) {
  const user = options.workspaces
    ? {
        ...me,
        workspaces: options.workspaces,
        default_workspace_slug:
          options.workspaces[0]?.slug ?? me.default_workspace_slug,
      }
    : me;
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/auth/session"))
      return route.fulfill(json({ user: me }));
    if (path.endsWith("/auth/me")) return route.fulfill(json(me));
    if (path.endsWith("/auth/config"))
      return route.fulfill(
        json({
          oidcEnabled: true,
          localEnabled: true,
          oidcOnly: false,
          oidcButtonLabel: "Sign in with SSO",
        }),
      );
    if (path === "/api/v1/workspaces")
      return route.fulfill(json({ workspaces: user.workspaces }));
    if (path.endsWith("/plugins")) return route.fulfill(json({ plugins: [] }));
    if (path.endsWith("/executions"))
      return route.fulfill(
        json({
          flow_id: FLOW_ID,
          executions: options.executions ?? [],
          total: options.executions?.length ?? 0,
        }),
      );
    if (path.endsWith(`/flows/${FLOW_ID}`))
      return route.fulfill(json(options.flow ?? flow));
    if (path.endsWith("/flows"))
      return route.fulfill(
        json({
          flows: [
            summary(FLOW_ID, "Order intake", "completed", 5),
            summary("f2", "Nightly sync", "draft", 2),
            summary("f3", "Churn alerts", "running", 8),
          ],
          total: 3,
        }),
      );
    if (path.endsWith("/vault"))
      return route.fulfill(json({ keys: ["STRIPE_API_KEY", "DB_PASSWORD"] }));
    if (path.endsWith("/members"))
      return route.fulfill(
        json({
          members: [
            {
              user_id: "u1",
              email: "ada@example.com",
              username: "ada",
              role: "owner",
              source: "manual",
            },
            {
              user_id: "u2",
              email: "grace@example.com",
              username: "grace",
              role: "admin",
              source: "manual",
            },
          ],
        }),
      );
    if (path.endsWith("/audit-events"))
      return route.fulfill(
        json({
          events: [
            {
              id: "e2",
              actor_user_id: "u1",
              actor_name: "ada",
              action: "flow.deploy",
              target_type: "flow",
              target_id: "f1",
              target_name: "Order intake with a rather long descriptive name",
              metadata: {},
              created_at: "2026-12-20T09:30:00Z",
            },
            {
              id: "e1",
              actor_user_id: null,
              actor_name: null,
              action: "member.add",
              target_type: "member",
              target_id: "u2",
              target_name: "grace",
              metadata: { role: "admin" },
              created_at: "2026-12-19T08:00:00Z",
            },
          ],
          next_cursor: null,
        }),
      );
    if (path.endsWith("/invites")) return route.fulfill(json({ invites: [] }));
    if (path.endsWith("/group-mappings"))
      return route.fulfill(json({ mappings: [] }));
    return route.fulfill(json({}, 404));
  });
  // The editor opens a WebSocket; refuse it quietly.
  await page.route("**/ws/**", (route) => route.abort());
}
