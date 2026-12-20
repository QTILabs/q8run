// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import userEvent from "@testing-library/user-event";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "~/components/ui/sidebar";
import { qk } from "~/queries/keys";
import { UserMenu } from "./UserMenu";
import { WorkspaceSelector, workspaceInitials } from "./WorkspaceSelector";

const switchWorkspace = vi.fn();
const logout = vi.fn();
vi.mock("@solidjs/router", () => ({
  useNavigate: () => () => {},
  useLocation: () => ({ pathname: "/" }),
}));
vi.mock("~/state/editor", () => ({
  useEditor: () => ({ meta: { dirty: false } }),
}));
const workspaces = [
  { id: "w1", name: "Ada Labs", slug: "ada", role: "owner" },
  { id: "w2", name: "Team", slug: "team", role: "viewer" },
];
vi.mock("~/state/auth", () => ({
  useAuth: () => ({
    activeSlug: () => "ada",
    activeRole: () => "owner",
    activeWorkspace: () => workspaces[0],
    workspaces: () => workspaces,
    switchWorkspace,
    user: () => ({ username: "ada", email: "ada@example.com" }),
    logout: { mutate: logout },
  }),
}));

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  switchWorkspace.mockClear();
  logout.mockClear();
});

function mount() {
  const queryClient = new QueryClient();
  queryClient.setQueryData(qk.authConfig(), {
    oidcEnabled: true,
    localEnabled: true,
    oidcOnly: false,
    oidcButtonLabel: null,
  });
  disposers.push(
    render(
      () => (
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <WorkspaceSelector />
            <UserMenu />
          </SidebarProvider>
        </QueryClientProvider>
      ),
      document.body,
    ),
  );
  flush();
}

// The menus render a label inside a group; a label outside one throws and used
// to take the whole page down the moment the menu opened.
describe("sidebar menus", () => {
  it("opens the workspace switcher and switches workspace", async () => {
    mount();
    const user = userEvent.setup();
    await user.click(
      document.querySelector('button[aria-label="Workspace"]') as HTMLElement,
    );
    const items = [...document.querySelectorAll('[role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining("Ada Labs"),
      expect.stringContaining("Team"),
    ]);
    await user.click(items[1] as HTMLElement);
    expect(switchWorkspace).toHaveBeenCalledWith("team");
  });

  it("opens the account menu with account, SSO link and sign out", async () => {
    mount();
    const user = userEvent.setup();
    await user.click(
      document.querySelector(
        'button[aria-label^="Account menu"]',
      ) as HTMLElement,
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain("Account");
    expect(text).toContain("Link single sign-on");
    const signOut = [...document.querySelectorAll('[role="menuitem"]')].find(
      (i) => i.textContent?.includes("Sign out"),
    ) as HTMLElement;
    await user.click(signOut);
    expect(logout).toHaveBeenCalled();
  });

  it("builds workspace initials", () => {
    expect(workspaceInitials("Ada Labs")).toBe("AL");
    expect(workspaceInitials("team")).toBe("TE");
    expect(workspaceInitials(undefined)).toBe("?");
  });
});
