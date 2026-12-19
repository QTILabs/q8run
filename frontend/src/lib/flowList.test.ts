import { describe, expect, it } from "vitest";
import type { FlowSummary } from "~/lib/schemas";
import {
  filterByStatus,
  searchFlows,
  sortFlows,
  statusesOf,
  toggleSelected,
} from "./flowList";

const flow = (over: Partial<FlowSummary>): FlowSummary =>
  ({
    id: over.name ?? "x",
    name: "Flow",
    description: "",
    status: "draft",
    last_run_at: null,
    nodes: 1,
    edges: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    revision: 1,
    updated_by: null,
    ...over,
  }) as FlowSummary;

const flows = [
  flow({
    name: "Order intake",
    description: "Webhook orders",
    status: "completed",
    last_run_at: "2026-02-02T00:00:00Z",
    updated_at: "2026-02-01T00:00:00Z",
  }),
  flow({
    name: "nightly sync",
    status: "draft",
    updated_at: "2026-03-01T00:00:00Z",
  }),
  flow({
    name: "Alert router",
    status: "error",
    last_run_at: "2026-02-10T00:00:00Z",
    updated_at: "2026-01-15T00:00:00Z",
  }),
];
const names = (list: FlowSummary[]) => list.map((f) => f.name);

describe("flow list helpers", () => {
  it("searches name and description, every word", () => {
    expect(names(searchFlows(flows, "order"))).toEqual(["Order intake"]);
    expect(names(searchFlows(flows, "webhook order"))).toEqual([
      "Order intake",
    ]);
    expect(searchFlows(flows, "order nightly")).toEqual([]);
    expect(searchFlows(flows, "  ")).toHaveLength(3);
  });

  it("filters by status", () => {
    expect(names(filterByStatus(flows, "error"))).toEqual(["Alert router"]);
    expect(filterByStatus(flows, "all")).toHaveLength(3);
    expect(statusesOf(flows)).toEqual(["completed", "draft", "error"]);
  });

  it("sorts by update time, name, last run and status", () => {
    expect(names(sortFlows(flows, "updated"))).toEqual([
      "nightly sync",
      "Order intake",
      "Alert router",
    ]);
    expect(names(sortFlows(flows, "name"))).toEqual([
      "Alert router",
      "nightly sync",
      "Order intake",
    ]);
    expect(names(sortFlows(flows, "last_run"))).toEqual([
      "Alert router",
      "Order intake",
      "nightly sync",
    ]);
    expect(names(sortFlows(flows, "status"))).toEqual([
      "Order intake",
      "nightly sync",
      "Alert router",
    ]);
  });

  it("does not mutate its input", () => {
    const before = names(flows);
    sortFlows(flows, "name");
    expect(names(flows)).toEqual(before);
  });

  it("toggles a selection without mutating it", () => {
    const one = new Set(["a"]);
    const two = toggleSelected(one, "b");
    expect([...two]).toEqual(["a", "b"]);
    expect([...one]).toEqual(["a"]);
    expect([...toggleSelected(two, "a")]).toEqual(["b"]);
  });
});
