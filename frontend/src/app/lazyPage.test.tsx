// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { Errored, Loading, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyPage } from "./lazyPage";

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function mount(ui: () => unknown) {
  const container = document.createElement("div");
  document.body.append(container);
  disposers.push(render(() => ui() as never, container));
  flush();
  return container;
}

// A route chunk that fails to download used to halt Solid's reactivity, so
// every control stayed dead until the page was refreshed.
describe("lazyPage", () => {
  it("shows a reload page for a chunk that never loads and keeps the app alive", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const load = vi.fn(() => Promise.reject(new Error("Failed to fetch")));
    const Page = lazyPage(load as never);
    const [count, setCount] = createSignal(0);

    const page = mount(() => (
      <>
        <button type="button" onClick={() => setCount((n) => n + 1)}>
          clicks: {count()}
        </button>
        <Errored fallback={<p>boundary</p>}>
          <Loading fallback={<p>loading</p>}>
            <Page />
          </Loading>
        </Errored>
      </>
    ));

    await tick(700);
    flush();
    expect(load).toHaveBeenCalledTimes(2); // one retry
    expect(page.textContent).toContain("Could not load this page");
    expect(page.querySelector("[role=alert] button")).not.toBeNull();

    // Reactivity still works after the failure.
    (page.querySelector("button") as HTMLButtonElement).click();
    flush();
    expect(page.textContent).toContain("clicks: 1");
  });

  it("renders the page when the retry succeeds", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("flaky"))
      .mockResolvedValueOnce({ default: () => <p>loaded page</p> });
    const Page = lazyPage(load);

    const page = mount(() => (
      <Loading fallback={<p>loading</p>}>
        <Page />
      </Loading>
    ));
    await tick(700);
    flush();
    expect(page.textContent).toContain("loaded page");
  });
});
