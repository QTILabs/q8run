// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import userEvent from "@testing-library/user-event";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { qk } from "~/queries/keys";
import { setDensity } from "~/state/preferences";
import { crumbsFor } from "./AppShell";
import { GlobalSearch } from "./GlobalSearch";
import { initials } from "./UserMenu";

const navigate = vi.fn();
let activeRole = "viewer";
vi.mock("@solidjs/router", () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ pathname: "/" }),
}));
const logout = vi.fn();
vi.mock("~/state/auth", () => ({
  useAuth: () => ({
    activeSlug: () => "test-workspace",
    activeRole: () => activeRole,
    logout: { mutate: logout },
  }),
}));

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  navigate.mockClear();
  activeRole = "viewer";
});

function openSearch() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  });
  queryClient.setQueryData(qk.flows("test-workspace"), {
    total: 1,
    flows: [{ id: "f-1", name: "Order intake", status: "draft" }],
  });
  disposers.push(
    render(
      () => (
        <QueryClientProvider client={queryClient}>
          <GlobalSearch open onOpenChange={() => {}} />
        </QueryClientProvider>
      ),
      document.body,
    ),
  );
  flush();
  return document.querySelector(
    'input[aria-label="Search flows and pages"]',
  ) as HTMLInputElement;
}

describe("global search", () => {
  it("jumps to a flow", async () => {
    const user = userEvent.setup();
    await user.type(openSearch(), "intake");
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenCalledWith("/flow/f-1");
  });

  it("jumps to a page", async () => {
    const user = userEvent.setup();
    await user.type(openSearch(), "settings");
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenCalledWith("/workspace/settings");
  });
  it("jumps to Admin for workspace managers", async () => {
    activeRole = "admin";
    const user = userEvent.setup();
    await user.type(openSearch(), "admin");
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenCalledWith("/workspace/settings?tab=members");
  });

  it("hides Admin from workspace non-managers", () => {
    activeRole = "developer";
    openSearch();
    const labels = [...document.querySelectorAll('[role="option"]')].map(
      (option) => option.textContent,
    );
    expect(labels.some((label) => label?.includes("Admin"))).toBe(false);
  });

  it("hides the vault from viewers", async () => {
    openSearch();
    const labels = [...document.querySelectorAll('[role="option"]')].map(
      (o) => o.textContent,
    );
    expect(labels.some((l) => l?.includes("Vault"))).toBe(false);
    expect(labels.some((l) => l?.includes("Account"))).toBe(true);
  });
});

describe("shell helpers", () => {
  it("titles the breadcrumb for each section", () => {
    expect(crumbsFor("/")[0]?.label).toBe("Flows");
    expect(crumbsFor("/vault")[0]?.label).toBe("Vault");
    expect(crumbsFor("/workspace/settings")[0]?.label).toBe(
      "Workspace settings",
    );
    expect(crumbsFor("/account")[0]?.label).toBe("Account");
  });

  it("builds avatar initials", () => {
    expect(initials("ada")).toBe("AD");
    expect(initials("ada.lovelace")).toBe("AL");
    expect(initials(undefined)).toBe("?");
  });

  it("applies and remembers the density preference", () => {
    setDensity("compact");
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(localStorage.getItem("q8.density")).toBe("compact");
    setDensity("comfortable");
  });
});
