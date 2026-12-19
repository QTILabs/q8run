import {
  api,
  getActiveWorkspaceSlug,
  inWorkspace,
  setActiveWorkspaceSlug,
} from "@/api/client";
import {
  canEdit,
  canManage,
  loginUrl,
  safeReturnTo,
  ssoErrorMessage,
} from "@/lib/returnTo";
import { UserInfoSchema, WorkspaceListResponseSchema } from "@/lib/schemas";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { selectActiveRole, useAuthStore } from "./authStore";
import { useFlowListStore } from "./flowListStore";

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const FLOW = "0197a0b6-e5aa-7000-8000-0123456789ab";

const workspace = (id: string, slug: string, role: string) => ({
  id,
  name: slug,
  slug,
  role,
});

const user = (
  workspaces = [
    workspace(WS_A, "u-a", "owner"),
    workspace(WS_B, "team", "viewer"),
  ],
  defaultSlug: string | null = "u-a",
) => ({
  id: "u1",
  email: "a@b.c",
  username: "a",
  roles: ["user"],
  workspaces,
  default_workspace_slug: defaultSlug,
});

const svc = vi.hoisted(() => ({
  session: vi.fn(),
  workspaces: vi.fn(),
}));

const flowsApi = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  delete: vi.fn(),
  existsIn: vi.fn(),
}));
vi.mock("@/api/auth", () => ({ authService: svc }));
vi.mock("@/api/flows", () => ({ flowsApi }));
const reconnect = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useEngineSocket", () => ({
  reconnectEngineSocket: reconnect,
}));

describe("safe return_to", () => {
  it("keeps only / and /flow/{uuid}", () => {
    expect(safeReturnTo("/")).toBe("/");
    expect(safeReturnTo(`/flow/${FLOW}`)).toBe(`/flow/${FLOW}`);
    for (const bad of [
      "//evil.com",
      "https://evil.com",
      "/\\evil.com",
      "/vault",
      "/flow/abc",
      `/flow/${FLOW}/x`,
      `/flow/${FLOW}?a=1`,
      "",
      null,
    ]) {
      expect(safeReturnTo(bad)).toBeNull();
    }
  });

  it("builds login URLs only with safe paths", () => {
    expect(loginUrl(`/flow/${FLOW}`)).toBe(
      `/login?return_to=${encodeURIComponent(`/flow/${FLOW}`)}`,
    );
    expect(loginUrl("/vault")).toBe("/login");
  });
});

describe("SSO error messages", () => {
  it("maps known callback codes and ignores unknown ones", () => {
    expect(ssoErrorMessage("denied")).toBe("Single sign-on was cancelled.");
    expect(ssoErrorMessage("conflict")).toContain(
      "already belongs to another account",
    );
    expect(ssoErrorMessage("failed")).toBe(
      "Single sign-on failed. Please try again.",
    );
    expect(ssoErrorMessage("other")).toBeNull();
    expect(ssoErrorMessage(null)).toBeNull();
  });
});

describe("workspace contract", () => {
  it("parses user payload and workspace list", () => {
    expect(UserInfoSchema.parse(user()).workspaces[1]?.role).toBe("viewer");
    expect(() =>
      UserInfoSchema.parse({ ...user(), workspaces: undefined }),
    ).toThrow();
    expect(() =>
      UserInfoSchema.parse(user([workspace(WS_A, "u-a", "editor")])),
    ).toThrow();
    expect(() =>
      UserInfoSchema.parse(
        user([{ id: WS_A, name: "n", role: "owner" } as never]),
      ),
    ).toThrow();
    expect(
      WorkspaceListResponseSchema.parse({
        workspaces: [workspace(WS_A, "mine", "owner")],
      }).workspaces[0]?.slug,
    ).toBe("mine");
  });

  it("allows mutation for owner/admin/developer and management for owner/admin", () => {
    expect(canEdit("owner")).toBe(true);
    expect(canEdit("admin")).toBe(true);
    expect(canEdit("developer")).toBe(true);
    expect(canEdit("editor")).toBe(false);
    expect(canEdit("viewer")).toBe(false);
    expect(canEdit(null)).toBe(false);
    expect(canManage("owner")).toBe(true);
    expect(canManage("admin")).toBe(true);
    expect(canManage("developer")).toBe(false);
    expect(canManage("viewer")).toBe(false);
  });
});

describe("workspace switching", () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
    clear: () => stored.clear(),
  });

  beforeEach(() => {
    for (const f of Object.values(svc)) f.mockReset();
    for (const f of Object.values(flowsApi)) f.mockReset();
    sessionStorage.clear();
    setActiveWorkspaceSlug(null);
    reconnect.mockReset();
    useAuthStore.setState({
      user: user() as never,
      workspaces: user().workspaces as never,
      activeWorkspaceSlug: "u-a",
    });
    setActiveWorkspaceSlug("u-a");
    useFlowListStore.getState().reset();
    useFlowListStore.setState({ flows: [{ id: "f" } as never] });
  });

  it("switches client-side, clears flow state, and reconnects the socket", () => {
    useAuthStore.getState().switchWorkspace("team");

    expect(useAuthStore.getState().activeWorkspaceSlug).toBe("team");
    expect(getActiveWorkspaceSlug()).toBe("team");
    expect(selectActiveRole(useAuthStore.getState())).toBe("viewer");
    expect(useFlowListStore.getState().flows).toEqual([]);
    expect(reconnect).toHaveBeenCalledOnce();
    expect(svc.session).not.toHaveBeenCalled();
  });

  it("refuses a slug the user does not belong to", () => {
    useAuthStore.getState().switchWorkspace("someone-elses");
    expect(useAuthStore.getState().activeWorkspaceSlug).toBe("u-a");
    expect(getActiveWorkspaceSlug()).toBe("u-a");
    expect(useFlowListStore.getState().flows).toHaveLength(1);
    expect(reconnect).not.toHaveBeenCalled();
  });

  it("deep link: switches to the member workspace that holds the flow", async () => {
    flowsApi.existsIn.mockResolvedValueOnce(true);
    expect(await useAuthStore.getState().switchForFlow(FLOW)).toBe(true);
    expect(flowsApi.existsIn).toHaveBeenCalledWith("team", FLOW);
    expect(useAuthStore.getState().activeWorkspaceSlug).toBe("team");
    expect(reconnect).toHaveBeenCalledOnce();
  });

  it("deep link to a flow in no member workspace keeps the workspace", async () => {
    flowsApi.existsIn.mockResolvedValue(false);
    expect(await useAuthStore.getState().switchForFlow(FLOW)).toBe(false);
    expect(useAuthStore.getState().activeWorkspaceSlug).toBe("u-a");
    expect(reconnect).not.toHaveBeenCalled();
  });

  it("ignores a flow list response that arrives after reset", async () => {
    let finish!: (result: { flows: { id: string }[] }) => void;
    flowsApi.list.mockReturnValue(
      new Promise<{ flows: { id: string }[] }>((resolve) => {
        finish = resolve;
      }),
    );
    const pending = useFlowListStore.getState().fetchFlows();
    useFlowListStore.getState().reset();
    finish({ flows: [{ id: "stale" }] });
    await pending;
    expect(useFlowListStore.getState().flows).toEqual([]);
  });

  it("starts in the remembered workspace, else the server default", async () => {
    sessionStorage.setItem("q8.activeWorkspace", "team");
    svc.session.mockResolvedValue({ user: user() });
    await useAuthStore.getState().checkAuth();
    expect(useAuthStore.getState().activeWorkspaceSlug).toBe("team");

    sessionStorage.setItem("q8.activeWorkspace", "left-long-ago");
    await useAuthStore.getState().checkAuth();
    expect(useAuthStore.getState().activeWorkspaceSlug).toBe("u-a");
    expect(getActiveWorkspaceSlug()).toBe("u-a");
  });

  it("puts the active workspace slug in the URL and sends no workspace header", async () => {
    svc.session.mockResolvedValue({ user: user() });
    await useAuthStore.getState().checkAuth();
    let request: Request | undefined;
    const requestApi = api.extend({
      prefixUrl: "http://localhost/api/v1",
      fetch: async (input, init) => {
        request = new Request(input, init);
        return new Response("{}", { status: 200 });
      },
    });

    await requestApi.get(inWorkspace("flows")).json();
    expect(request?.url).toBe("http://localhost/api/v1/w/u-a/flows");
    expect(request?.headers.get("x-q8-workspace")).toBeNull();
  });

  it("refuses workspace requests without an active workspace", () => {
    setActiveWorkspaceSlug(null);
    expect(() => inWorkspace("flows")).toThrow("No active workspace");
  });
});
