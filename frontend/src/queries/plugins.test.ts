import { QueryClient } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLUGIN_RETRY_DELAYS_MS, pluginsQueryOptions } from "./hooks";

const list = vi.fn();
vi.mock("~/api/plugins", () => ({ pluginsApi: { list: () => list() } }));

const echo = {
  type: "echo",
  label: "echo",
  category: "plugin" as const,
  icon: "Layers",
  description: "",
  inputs: [],
  outputs: [],
  defaultConfig: {},
};

const client = () => new QueryClient();

describe("plugin list query", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    list.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("recovers from a transient failure by retrying on its own", async () => {
    list.mockRejectedValueOnce(new Error("503")).mockResolvedValueOnce([echo]);
    const queryClient = client();

    const loading = queryClient.fetchQuery(pluginsQueryOptions("ws"));
    await vi.advanceTimersByTimeAsync(PLUGIN_RETRY_DELAYS_MS[0] ?? 0);

    expect(await loading).toEqual([echo]);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("reports an error after the retries, and a later fetch tries again", async () => {
    list.mockRejectedValue(new Error("down"));
    const queryClient = client();

    const first = queryClient.fetchQuery(pluginsQueryOptions("ws"));
    const failure = expect(first).rejects.toThrow("down");
    await vi.runAllTimersAsync();
    await failure;
    expect(list).toHaveBeenCalledTimes(1 + PLUGIN_RETRY_DELAYS_MS.length);

    // Not stuck: the palette's Retry fetches again.
    list.mockReset();
    list.mockResolvedValueOnce([echo]);
    expect(await queryClient.fetchQuery(pluginsQueryOptions("ws"))).toEqual([
      echo,
    ]);
  });

  it("shares one request between concurrent callers and stops once loaded", async () => {
    list.mockResolvedValue([echo]);
    const queryClient = client();

    await Promise.all([
      queryClient.fetchQuery(pluginsQueryOptions("ws")),
      queryClient.fetchQuery(pluginsQueryOptions("ws")),
    ]);
    await queryClient.fetchQuery(pluginsQueryOptions("ws"));

    expect(list).toHaveBeenCalledTimes(1);
  });
});
