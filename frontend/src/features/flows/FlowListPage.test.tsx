// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import userEvent from "@testing-library/user-event";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { qk } from "~/queries/keys";
import { setFlowView } from "~/state/preferences";
import { FlowListPage } from "./FlowListPage";

vi.mock("@solidjs/router", () => ({
  useNavigate: () => () => {},
  useSearchParams: () => [{}, () => {}],
  useLocation: () => ({ pathname: "/" }),
}));
vi.mock("~/state/auth", () => ({
  useAuth: () => ({
    activeSlug: () => "test-workspace",
    activeRole: () => "owner",
    workspaces: () => [],
  }),
}));
vi.mock("~/state/engine", () => ({
  useEngine: () => ({ engine: { state: { logs: [] } } }),
  hasPendingFlowJob: () => false,
}));
vi.mock("~/state/runControls", () => ({
  useRunControls: () => ({
    start: { mutate: () => {}, isPending: false },
    stop: { mutate: () => {}, isPending: false },
  }),
}));
vi.mock("~/components/layout/AppShell", () => ({
  PageShell: (props: { children: unknown }) => (
    <div>{props.children as never}</div>
  ),
}));

const flow = (
  name: string,
  status: string,
  updated: string,
  deployed?: boolean,
) => ({
  id: `id-${name}`,
  name,
  description: "",
  status,
  last_run_at: null,
  deployed,
  nodes: 2,
  edges: 1,
  created_at: updated,
  updated_at: updated,
  revision: 1,
  updated_by: null,
});

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  setFlowView("table");
});

async function open() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  });
  queryClient.setQueryData(qk.flows("test-workspace"), {
    total: 3,
    flows: [
      flow("Order intake", "completed", "2026-02-01T00:00:00Z", true),
      flow("Nightly sync", "draft", "2026-03-01T00:00:00Z"),
      flow("Alert router", "error", "2026-01-15T00:00:00Z"),
    ],
  });
  disposers.push(
    render(
      () => (
        <QueryClientProvider client={queryClient}>
          <FlowListPage />
        </QueryClientProvider>
      ),
      document.body,
    ),
  );
  flush();
  await new Promise((r) => setTimeout(r, 0));
  flush();
}

const rowNames = () =>
  [...document.querySelectorAll("tbody tr")].map(
    (row) =>
      row.querySelector("a")?.textContent?.replace(" (open flow)", "") ?? "",
  );

describe("flow list", () => {
  it("lists flows newest first and searches by name", async () => {
    await open();
    expect(rowNames()).toEqual([
      "Nightly sync",
      "Order intake",
      "Alert router",
    ]);

    const user = userEvent.setup();
    await user.type(
      document.querySelector(
        'input[aria-label="Search flows"]',
      ) as HTMLInputElement,
      "alert",
    );
    expect(rowNames()).toEqual(["Alert router"]);
    expect(document.body.textContent).toContain("1 of 3 flows");
  });

  it("marks deployed flows as live", async () => {
    await open();
    const liveRows = [...document.querySelectorAll("tbody tr")]
      .filter((row) => row.textContent?.includes("live"))
      .map((row) =>
        row.querySelector("a")?.textContent?.replace(" (open flow)", ""),
      );
    expect(liveRows).toEqual(["Order intake"]);
  });

  it("says when nothing matches and clears the filter", async () => {
    await open();
    const user = userEvent.setup();
    await user.type(
      document.querySelector(
        'input[aria-label="Search flows"]',
      ) as HTMLInputElement,
      "zzz",
    );
    expect(document.body.textContent).toContain("No flows match");
    const clear = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Clear filters",
    ) as HTMLButtonElement;
    await user.click(clear);
    expect(rowNames()).toHaveLength(3);
  });

  it("selects flows for bulk actions", async () => {
    await open();
    const user = userEvent.setup();
    expect(document.querySelector('[role="toolbar"]')).toBeNull();

    await user.click(
      document.querySelector(
        '[aria-label="Select Order intake"]',
      ) as HTMLElement,
    );
    await user.click(
      document.querySelector(
        '[aria-label="Select Alert router"]',
      ) as HTMLElement,
    );
    const bar = document.querySelector('[role="toolbar"]');
    expect(bar?.textContent).toContain("2 selected");

    await user.click(
      document.querySelector('[aria-label="Select all flows"]') as HTMLElement,
    );
    expect(document.querySelector('[role="toolbar"]')?.textContent).toContain(
      "3 selected",
    );
  });

  it("switches to cards", async () => {
    await open();
    const user = userEvent.setup();
    await user.click(
      document.querySelector('[aria-label="Card view"]') as HTMLElement,
    );
    expect(document.querySelector("table")).toBeNull();
    expect(document.querySelectorAll("ul > li")).toHaveLength(3);
  });
});
