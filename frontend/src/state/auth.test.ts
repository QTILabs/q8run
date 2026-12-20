// @vitest-environment happy-dom
import { createRoot, createSignal, flush } from "solid-js";
import { parse } from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserInfo } from "~/api/auth";
import {
  api,
  getActiveWorkspaceSlug,
  inWorkspace,
  setActiveWorkspaceSlug,
} from "~/api/client";
import {
  canEdit,
  canManage,
  loginUrl,
  safeReturnTo,
  ssoErrorMessage,
} from "~/lib/returnTo";
import { UserInfoSchema, WorkspaceListResponseSchema } from "~/lib/schemas";
import { createAuthState } from "./auth";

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
    expect(parse(UserInfoSchema, user()).workspaces[1]?.role).toBe("viewer");
    expect(() =>
      parse(UserInfoSchema, { ...user(), workspaces: undefined }),
    ).toThrow();
    expect(() =>
      parse(UserInfoSchema, user([workspace(WS_A, "u-a", "editor")])),
    ).toThrow();
    expect(() =>
      parse(
        UserInfoSchema,
        user([{ id: WS_A, name: "n", role: "owner" } as never]),
      ),
    ).toThrow();
    expect(
      parse(WorkspaceListResponseSchema, {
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
  const flowExists =
    vi.fn<(slug: string, flowId: string) => Promise<boolean>>();
  const onWorkspaceChange = vi.fn();

  beforeEach(() => {
    flowExists.mockReset();
    onWorkspaceChange.mockReset();
    sessionStorage.clear();
    setActiveWorkspaceSlug(null);
  });

  const disposers: Array<() => void> = [];
  afterEach(() => {
    for (const dispose of disposers.splice(0)) dispose();
  });

  /** Auth state for `signedIn`; actions then run outside the owner, like UI events. */
  function authFor(signedIn: UserInfo | null) {
    return createRoot((dispose) => {
      disposers.push(dispose);
      const [me] = createSignal(signedIn);
      return createAuthState({
        user: me,
        workspaces: () => me()?.workspaces ?? [],
        flowExists,
        onWorkspaceChange,
      });
    });
  }

  const signedIn = (): UserInfo => user() as unknown as UserInfo;

  it("starts in the server's default workspace and tells the request layer", () => {
    const auth = authFor(signedIn());
    expect(auth.activeSlug()).toBe("u-a");
    expect(getActiveWorkspaceSlug()).toBe("u-a");
    expect(auth.activeRole()).toBe("owner");
  });

  it("switches client-side and reports the change", () => {
    const auth = authFor(signedIn());
    expect(auth.activeSlug()).toBe("u-a");
    auth.switchWorkspace("team");
    flush();

    expect(auth.activeSlug()).toBe("team");
    expect(getActiveWorkspaceSlug()).toBe("team");
    expect(auth.activeRole()).toBe("viewer");
    expect(onWorkspaceChange).toHaveBeenCalledOnce();
  });

  it("refuses a slug the user does not belong to", () => {
    const auth = authFor(signedIn());
    expect(auth.activeSlug()).toBe("u-a");
    auth.switchWorkspace("someone-elses");
    flush();

    expect(auth.activeSlug()).toBe("u-a");
    expect(getActiveWorkspaceSlug()).toBe("u-a");
    expect(onWorkspaceChange).not.toHaveBeenCalled();
  });

  it("deep link: switches to the member workspace that holds the flow", async () => {
    flowExists.mockResolvedValueOnce(true);
    const auth = authFor(signedIn());
    expect(auth.activeSlug()).toBe("u-a");
    expect(await auth.switchForFlow(FLOW)).toBe(true);
    flush();
    expect(flowExists).toHaveBeenCalledWith("team", FLOW);
    expect(auth.activeSlug()).toBe("team");
    expect(onWorkspaceChange).toHaveBeenCalledOnce();
  });

  it("deep link to a flow in no member workspace keeps the workspace", async () => {
    flowExists.mockResolvedValue(false);
    const auth = authFor(signedIn());
    expect(auth.activeSlug()).toBe("u-a");
    expect(await auth.switchForFlow(FLOW)).toBe(false);
    expect(auth.activeSlug()).toBe("u-a");
    expect(onWorkspaceChange).not.toHaveBeenCalled();
  });

  it("starts in the remembered workspace, else the server default", () => {
    sessionStorage.setItem("q8.activeWorkspace", "team");
    expect(authFor(signedIn()).activeSlug()).toBe("team");

    sessionStorage.setItem("q8.activeWorkspace", "left-long-ago");
    const fallback = authFor(signedIn());
    expect(fallback.activeSlug()).toBe("u-a");
    expect(getActiveWorkspaceSlug()).toBe("u-a");
  });

  it("puts the active workspace slug in the URL and sends no workspace header", async () => {
    const auth = authFor(signedIn());
    expect(auth.activeSlug()).toBe("u-a");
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
