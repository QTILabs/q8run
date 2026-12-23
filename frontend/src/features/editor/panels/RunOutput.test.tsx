// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowDetail } from "~/lib/schemas";
import { type EditorState, createEditorState } from "~/state/editor";
import { type EngineState, createEngineState } from "~/state/engine";
import { RunOutput } from "./ExecutionLog";

const holder = vi.hoisted(() => ({
  editor: null as unknown as EditorState,
  engine: null as unknown as EngineState,
}));
vi.mock("~/state/editor", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useEditor: () => holder.editor,
}));
vi.mock("~/state/engine", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useEngine: () => ({ engine: holder.engine }),
}));

const FLOW_ID = "c0471bc2-1111-4222-8333-444455556666";
// uuid_v5(flow id, canvas id), as the server derives them.
const ENGINE_A = "deee30fc-6abe-5d9f-99aa-161bb944106e";
const ENGINE_B = "d2fd984a-7267-5f52-8b5b-ecee0a5f7d8a";

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

const canvasNode = (id: string, label: string) => ({
  id,
  type: "q8node",
  position: { x: 0, y: 0 },
  data: {
    label,
    type: "function",
    category: "process",
    icon: "Code",
    config: {},
    inputs: [],
    outputs: [],
  },
});

function mount() {
  createRoot((dispose) => {
    disposers.push(dispose);
    holder.editor = createEditorState({
      persist: async () => {
        throw new Error("unused");
      },
      fetchRevision: async () => 1,
      findDefinition: () => undefined,
    });
    holder.engine = createEngineState({
      setNodeStatus: holder.editor.setNodeStatus,
      resetAllNodeStatus: holder.editor.resetAllNodeStatus,
      canvasNodes: holder.editor.describeNodes,
      flowId: () => holder.editor.meta.flowId,
    });
  });
  holder.editor.loadFlow({
    id: FLOW_ID,
    name: "Flow",
    revision: 1,
    canvas_nodes: [
      canvasNode("node_a", "Parse order"),
      canvasNode("node_b", "Notify"),
    ],
    canvas_edges: [],
  } as unknown as FlowDetail);
  const container = document.createElement("div");
  document.body.append(container);
  disposers.push(
    render(
      () => <RunOutput resolve={(id) => holder.engine.resolveNode(id)} />,
      container,
    ),
  );
  flush();
  return container;
}

const click = (el: Element | null | undefined) => {
  (el as HTMLElement).click();
  flush();
};
const rowFor = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll("ul button")].find((b) =>
    b.textContent?.includes(label),
  );

describe("Run output", () => {
  it("lists the nodes of the run and shows the picked node's output", () => {
    const container = mount();
    expect(container.textContent).toContain("Nothing has run yet");

    holder.engine.addLog({
      type: "flow_started",
      flow_id: FLOW_ID,
      trace_id: "t1",
    });
    holder.engine.addLog({
      type: "node_completed",
      trace_id: "t1",
      node_id: ENGINE_A,
      duration_us: 2500,
      output: { order: 1234 },
    });
    flush();

    const row = rowFor(container, "Parse order");
    expect(row?.textContent).toContain("2.5 ms");
    click(row);

    const detail = container.querySelector("[data-testid=node-run-detail]");
    expect(detail?.textContent).toContain("Parse order");
    expect(detail?.textContent).toContain('"order": 1234');
  });

  it("opens on the failed node, with its error", () => {
    const container = mount();
    holder.engine.addLog({
      type: "flow_started",
      flow_id: FLOW_ID,
      trace_id: "t1",
    });
    holder.engine.addLog({
      type: "node_completed",
      trace_id: "t1",
      node_id: ENGINE_A,
      duration_us: 10,
    });
    holder.engine.addLog({
      type: "node_error",
      trace_id: "t1",
      node_id: ENGINE_B,
      error: "connection refused",
    });
    flush();

    const detail = container.querySelector("[data-testid=node-run-detail]");
    expect(detail?.textContent).toContain("Notify");
    expect(detail?.textContent).toContain("connection refused");
  });

  it("follows the node selected on the canvas", () => {
    const container = mount();
    const started = {
      type: "flow_started",
      flow_id: FLOW_ID,
      trace_id: "t1",
    } as const;
    holder.engine.addLog(started);
    holder.engine.addLog({
      type: "node_completed",
      trace_id: "t1",
      node_id: ENGINE_A,
    });
    holder.engine.addLog({
      type: "node_completed",
      trace_id: "t1",
      node_id: ENGINE_B,
    });
    flush();

    holder.editor.selectNode("node_b");
    flush();
    expect(
      container.querySelector("[data-testid=node-run-detail]")?.textContent,
    ).toContain("Notify");
  });

  it("shows a past run with its banner and goes back to live", () => {
    const container = mount();
    holder.engine.showRun({
      id: "exec-1",
      flow_id: FLOW_ID,
      trace_id: "t",
      status: "completed",
      started_at: "2026-12-20T10:00:00Z",
      duration_ms: 5,
      node_logs: {
        nodes: { [ENGINE_A]: { status: "completed", output: { ok: true } } },
      },
    });
    flush();

    expect(
      container.querySelector("[data-testid=replay-banner]")?.textContent,
    ).toContain("Past run");
    click(rowFor(container, "Parse order"));
    expect(container.textContent).toContain('"ok": true');

    click(
      [...container.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Back to live"),
      ),
    );
    expect(container.querySelector("[data-testid=replay-banner]")).toBeNull();
    expect(container.textContent).toContain("Nothing has run yet");
  });
});

describe("Run output with concurrent traces", () => {
  it("shows a new node preview before the end and ignores other traces and flows", () => {
    const container = mount();
    holder.engine.addLog({
      type: "flow_started",
      flow_id: FLOW_ID,
      trace_id: "t2",
    });
    holder.engine.addLog({
      type: "node_completed",
      trace_id: "t2",
      node_id: ENGINE_A,
      output: { fresh: "yes" },
    });
    flush();
    click(rowFor(container, "Parse order"));
    expect(container.textContent).toContain('"fresh": "yes"');

    // An older run and another flow cannot overwrite or end what is on show.
    holder.engine.addLog({
      type: "node_completed",
      trace_id: "t1",
      node_id: ENGINE_A,
      output: { stale: true },
    });
    holder.engine.addLog({
      type: "flow_started",
      flow_id: "11111111-2222-4333-8444-555566667777",
      trace_id: "t3",
    });
    holder.engine.addLog({
      type: "flow_completed",
      flow_id: FLOW_ID,
      trace_id: "t1",
    });
    flush();

    expect(container.textContent).toContain('"fresh": "yes"');
    expect(container.textContent).not.toContain("stale");
    expect(holder.engine.state.running).toBe(true);
  });
});
