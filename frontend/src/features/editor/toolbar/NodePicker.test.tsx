// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import userEvent from "@testing-library/user-event";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NodeDefinition } from "~/lib/nodeDefinitions";
import { qk } from "~/queries/keys";
import { NodePicker } from "./NodePicker";

vi.mock("~/state/auth", () => ({
  useAuth: () => ({ activeSlug: () => "test-workspace" }),
}));

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

function open(onPick: (def: NodeDefinition) => void) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  });
  queryClient.setQueryData(qk.plugins("test-workspace"), []);
  disposers.push(
    render(
      () => (
        <QueryClientProvider client={queryClient}>
          <NodePicker open onOpenChange={() => {}} onPick={onPick} />
        </QueryClientProvider>
      ),
      document.body,
    ),
  );
  flush();
}

const searchBox = () =>
  document.querySelector<HTMLInputElement>('input[aria-label="Search nodes"]');

describe("NodePicker", () => {
  it('lists If/Else first and adds it on Enter for "if"', async () => {
    const picked: string[] = [];
    open((def) => picked.push(def.label));
    const user = userEvent.setup();
    const box = searchBox() as HTMLInputElement;

    await user.type(box, "if");
    const options = [...document.querySelectorAll('[role="option"]')];
    expect(options[0]?.textContent).toContain("If/Else");

    await user.keyboard("{Enter}");
    expect(picked).toEqual(["If/Else"]);
  });

  it("says so when nothing matches", async () => {
    open(() => {});
    await userEvent.setup().type(searchBox() as HTMLInputElement, "zzzzqq");
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(document.body.textContent).toContain("No matching nodes.");
  });
});
