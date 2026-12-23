// @vitest-environment happy-dom
import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineEvent, FlowDetail } from "~/lib/schemas";
import { createEditorState } from "./editor";
import { createEngineState } from "./engine";

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.useRealTimers();
});

const CANVAS_ID = "canvas-node";
const ENGINE_ID = "engine-node";

function setup() {
  const { editor, engine } = createRoot((dispose) => {
    disposers.push(dispose);
    const editor = createEditorState({
      persist: async () => {
        throw new Error("unused");
      },
      fetchRevision: async () => 1,
      findDefinition: () => undefined,
    });
    const engine = createEngineState({
      setNodeStatus: editor.setNodeStatus,
      resetAllNodeStatus: editor.resetAllNodeStatus,
      canvasNodes: editor.describeNodes,
      flowId: () => editor.meta.flowId,
    });
    return { editor, engine };
  });
  editor.loadFlow({
    id: "flow-1",
    name: "Flow",
    revision: 1,
    canvas_nodes: [
      {
        id: CANVAS_ID,
        type: "q8node",
        position: { x: 0, y: 0 },
        data: {
          label: "Flyte task",
          type: "flyte2",
          category: "process",
          icon: "Plug",
          config: {},
          inputs: [],
          outputs: [],
        },
      },
    ],
    canvas_edges: [],
  } as unknown as FlowDetail);
  flush();
  return { editor, engine };
}

describe("external execution status", () => {
  it("shows waiting state until the external call resolves", () => {
    const { editor, engine } = setup();
    engine.addLog({ type: "flow_started", flow_id: "flow-1", trace_id: "t1" });
    engine.setNodeMap({ [CANVAS_ID]: ENGINE_ID });
    engine.addLog({
      type: "node_waiting_external",
      node_id: ENGINE_ID,
      trace_id: "t1",
    });
    flush();
    expect(editor.meta.nodeStatus[CANVAS_ID]).toBe("waiting_external");

    engine.addLog({
      type: "node_external_resolved",
      node_id: ENGINE_ID,
      trace_id: "t1",
    });
    flush();
    expect(editor.meta.nodeStatus[CANVAS_ID]).toBe("success");
  });

  it("clears running state when a queued external job is stopped", () => {
    vi.useFakeTimers();
    const { engine } = setup();
    engine.addLog({ type: "flow_started", flow_id: "flow-1", trace_id: "t1" });
    flush();

    engine.addLog({
      type: "flow_queue_stopped",
      flow_id: "flow-1",
    });
    flush();

    expect(engine.state.running).toBe(false);
    vi.runOnlyPendingTimers();
  });

  it("shows untraced rows of the open flow in the run output", () => {
    const { engine } = setup();
    engine.addLog({ type: "flow_started", flow_id: "flow-1", trace_id: "t1" });
    engine.addLog({
      type: "routes_registered",
      flow_id: "flow-1",
      routes: "GET /hook",
    } as EngineEvent);
    engine.addLog({
      type: "routes_registered",
      flow_id: "flow-2",
      routes: "GET /other",
    } as EngineEvent);
    flush();

    const types = engine.liveLogs().map((l) => l.event.flow_id);
    expect(engine.liveLogs().map((l) => l.event.type)).toContain(
      "routes_registered",
    );
    expect(types).not.toContain("flow-2");
  });
});

// A deployed flow is opened from scratch: nothing came from a start response,
// and hook runs are triggered outside the editor.
describe("engine events for a loaded deployed flow", () => {
  const FLOW_ID = "c0471bc2-1111-4222-8333-444455556666";
  // The ids the server derives: uuid_v5(flow id, canvas id).
  const ENGINE_A = "deee30fc-6abe-5d9f-99aa-161bb944106e";
  const ENGINE_B = "d2fd984a-7267-5f52-8b5b-ecee0a5f7d8a";

  const node = (id: string, label: string) => ({
    id,
    type: "q8node",
    position: { x: 0, y: 0 },
    data: {
      label,
      type: "function",
      category: "process",
      icon: "Plug",
      config: {},
      inputs: [],
      outputs: [],
    },
  });

  function loadDeployed() {
    const { editor, engine } = createRoot((dispose) => {
      disposers.push(dispose);
      const editor = createEditorState({
        persist: async () => {
          throw new Error("unused");
        },
        fetchRevision: async () => 1,
        findDefinition: () => undefined,
      });
      const engine = createEngineState({
        setNodeStatus: editor.setNodeStatus,
        resetAllNodeStatus: editor.resetAllNodeStatus,
        canvasNodes: editor.describeNodes,
        flowId: () => editor.meta.flowId,
      });
      return { editor, engine };
    });
    editor.loadFlow({
      id: FLOW_ID,
      name: "Deployed",
      revision: 1,
      deployed: true,
      canvas_nodes: [node("node_a", "Parse order"), node("node_b", "Notify")],
      canvas_edges: [],
    } as unknown as FlowDetail);
    flush();
    return { editor, engine };
  }

  it("shows node names and statuses without a start response", () => {
    const { editor, engine } = loadDeployed();

    expect(editor.meta.deployed).toBe(true);
    expect(engine.resolveNode(ENGINE_A)?.label).toBe("Parse order");
    expect(engine.resolveNode(ENGINE_B)?.label).toBe("Notify");

    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
    engine.addLog({ type: "node_started", node_id: ENGINE_A, trace_id: "t1" });
    flush();
    expect(editor.meta.nodeStatus.node_a).toBe("running");

    engine.addLog({
      type: "node_completed",
      node_id: ENGINE_A,
      trace_id: "t1",
    });
    engine.addLog({ type: "node_error", node_id: ENGINE_B, trace_id: "t1" });
    flush();
    expect(editor.meta.nodeStatus.node_a).toBe("success");
    expect(editor.meta.nodeStatus.node_b).toBe("error");
  });

  it("counts the messages a run sends over each connection, reset by the next run", () => {
    const { engine } = loadDeployed();
    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
    const send = () =>
      engine.addLog({
        type: "message_sent",
        trace_id: "t1",
        from_node: ENGINE_A,
        to_node: ENGINE_B,
      });
    send();
    flush();
    expect(engine.state.edgeItems["node_a>node_b"]).toBe(1);
    send();
    flush();
    expect(engine.state.edgeItems["node_a>node_b"]).toBe(2);

    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t2" });
    flush();
    expect(engine.state.edgeItems["node_a>node_b"]).toBeUndefined();
  });

  it("keeps what a run did when it resumes under the same trace after a wait", () => {
    const { editor, engine } = loadDeployed();
    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
    engine.addLog({ type: "node_started", node_id: ENGINE_A, trace_id: "t1" });
    engine.addLog({
      type: "node_completed",
      node_id: ENGINE_A,
      trace_id: "t1",
    });
    engine.addLog({ type: "node_started", node_id: ENGINE_B, trace_id: "t1" });
    engine.addLog({
      type: "node_waiting_external",
      node_id: ENGINE_B,
      trace_id: "t1",
    });
    flush();
    expect(editor.meta.nodeStatus.node_b).toBe("waiting_external");

    // The continuation: same trace, the waiting node resolves, the flow ends.
    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
    engine.addLog({
      type: "node_external_resolved",
      node_id: ENGINE_B,
      trace_id: "t1",
    });
    engine.addLog({ type: "flow_completed", flow_id: FLOW_ID, trace_id: "t1" });
    flush();
    expect(editor.meta.nodeStatus.node_a).toBe("success");
    expect(editor.meta.nodeStatus.node_b).toBe("success");
    expect(engine.state.nodeRuns.map((r) => r.status)).toEqual([
      "success",
      "success",
    ]);

    // A new trace is a new run and starts clean.
    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t2" });
    flush();
    expect(editor.meta.nodeStatus.node_a).toBeUndefined();
    expect(engine.state.nodeRuns).toEqual([]);
  });

  it("lists what each node did in the run, with duration, output and error", () => {
    const { engine } = loadDeployed();
    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
    engine.addLog({ type: "node_started", node_id: ENGINE_A, trace_id: "t1" });
    engine.addLog({
      type: "node_completed",
      node_id: ENGINE_A,
      trace_id: "t1",
      duration_us: 1500,
      output: { order: 7 },
    });
    engine.addLog({ type: "node_started", node_id: ENGINE_B, trace_id: "t1" });
    engine.addLog({
      type: "node_error",
      node_id: ENGINE_B,
      trace_id: "t1",
      error: "boom",
    });
    flush();

    expect(engine.state.nodeRuns).toMatchObject([
      {
        canvasId: "node_a",
        status: "success",
        durationUs: 1500,
        output: { order: 7 },
      },
      { canvasId: "node_b", status: "error", error: "boom" },
    ]);

    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t2" });
    flush();
    expect(engine.state.nodeRuns).toEqual([]);
  });

  describe("past runs on the canvas", () => {
    const record = (node_logs: unknown) => ({
      id: "exec-1",
      flow_id: FLOW_ID,
      trace_id: "trace-1",
      status: "error",
      started_at: "2026-12-20T10:00:00Z",
      duration_ms: 42,
      node_logs,
    });
    const log = {
      version: 1,
      partial: true,
      nodes: {
        [ENGINE_A]: {
          status: "completed",
          duration_us: 900,
          output: { ok: true },
        },
        [ENGINE_B]: { status: "error", error: "boom" },
        "00000000-0000-5000-8000-000000000000": { status: "completed" },
      },
      edges: { [`${ENGINE_A}>${ENGINE_B}`]: 3 },
    };

    it("shows statuses, results and connection counts from the stored log", () => {
      const { editor, engine } = loadDeployed();
      expect(engine.showRun(record(log))).toBe(true);
      flush();

      expect(editor.meta.nodeStatus).toEqual({
        node_a: "success",
        node_b: "error",
      });
      expect(engine.state.edgeItems["node_a>node_b"]).toBe(3);
      expect(engine.state.nodeRuns.map((r) => r.canvasId)).toEqual([
        "node_a",
        "node_b",
      ]);
      expect(engine.state.nodeRuns[0]).toMatchObject({
        durationUs: 900,
        output: { ok: true },
      });
      expect(engine.state.replay).toMatchObject({
        executionId: "exec-1",
        status: "error",
        partial: true,
        unplaced: 1,
      });
    });

    it.each(["error", "stopped", "interrupted"])(
      "shows a node an old %s run left as running as failed",
      (status) => {
        const { editor, engine } = loadDeployed();
        engine.showRun({
          ...record({
            version: 1,
            nodes: {
              [ENGINE_A]: { status: "completed" },
              [ENGINE_B]: { status: "running" },
            },
            edges: {},
          }),
          status,
          error:
            status === "error"
              ? "Aggregator expects an array payload"
              : undefined,
        });
        flush();
        expect(editor.meta.nodeStatus.node_b).toBe("error");
        const failedNode = engine.state.nodeRuns.find(
          (run) => run.canvasId === "node_b",
        );
        expect(failedNode?.status).toBe("error");
        if (status === "error") {
          expect(failedNode?.error).toBe("Aggregator expects an array payload");
        }
      },
    );

    it("refuses a run that has no node log", () => {
      const { engine } = loadDeployed();
      expect(engine.showRun(record({}))).toBe(false);
      expect(engine.state.replay).toBeNull();
    });

    it("goes back to a clean canvas, and a live run replaces it", () => {
      const { editor, engine } = loadDeployed();
      engine.showRun(record(log));
      flush();
      engine.clearReplay();
      flush();
      expect(editor.meta.nodeStatus).toEqual({});
      expect(engine.state.nodeRuns).toEqual([]);
      expect(engine.state.edgeItems).toEqual({});
      expect(engine.state.replay).toBeNull();

      engine.showRun(record(log));
      engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
      flush();
      expect(engine.state.replay).toBeNull();
      expect(engine.state.nodeRuns).toEqual([]);
    });
  });

  it("follows canvas edits instead of a stale start mapping", () => {
    const { editor, engine } = loadDeployed();
    // First start: mapping covers only node_a.
    engine.setNodeMap({ node_a: ENGINE_A });
    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });

    editor.updateNodeData("node_a", { label: "Parse order v2" });
    flush();
    expect(engine.resolveNode(ENGINE_A)?.label).toBe("Parse order v2");

    // node_b was added after that start; its events still land on the canvas.
    engine.addLog({ type: "node_started", node_id: ENGINE_B, trace_id: "t1" });
    flush();
    expect(editor.meta.nodeStatus.node_b).toBe("running");
  });

  it("ignores events of nodes that are not on this canvas", () => {
    const { editor, engine } = loadDeployed();
    engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
    engine.addLog({
      type: "node_started",
      trace_id: "t1",
      node_id: "00000000-0000-5000-8000-000000000000",
    });
    flush();
    expect(editor.meta.nodeStatus).toEqual({});
  });

  describe("realtime trace selection", () => {
    const OTHER_FLOW = "11111111-2222-4333-8444-555566667777";

    it("ignores other flows, stale traces and untagged frames", () => {
      const { editor, engine } = loadDeployed();
      engine.addLog({
        type: "flow_started",
        flow_id: FLOW_ID,
        trace_id: "new",
      });
      engine.addLog({
        type: "node_completed",
        node_id: ENGINE_A,
        trace_id: "new",
        output: { fresh: true },
      });
      flush();

      engine.addLog({
        type: "flow_started",
        flow_id: OTHER_FLOW,
        trace_id: "x",
      });
      engine.addLog({ type: "node_error", node_id: ENGINE_A, trace_id: "x" });
      engine.addLog({ type: "node_error", node_id: ENGINE_A, trace_id: "old" });
      engine.addLog({ type: "node_error", node_id: ENGINE_A });
      engine.addLog({ type: "stream_chunk", node_id: ENGINE_A, chunk: "hi" });
      engine.addLog({ type: "flow_error", flow_id: FLOW_ID, trace_id: "old" });
      engine.addLog({
        type: "flow_completed",
        flow_id: OTHER_FLOW,
        trace_id: "new",
      });
      flush();

      expect(engine.state.running).toBe(true);
      expect(editor.meta.nodeStatus.node_a).toBe("success");
      expect(engine.state.nodeRuns).toMatchObject([
        { canvasId: "node_a", output: { fresh: true } },
      ]);
      // Workspace log keeps the other flow's frames; the run on show does not.
      expect(engine.state.logs.some((l) => l.event.trace_id === "x")).toBe(
        true,
      );
      expect(engine.liveLogs().map((l) => l.event.type)).toEqual([
        "flow_started",
        "node_completed",
      ]);
    });

    it("keeps the run on a same-trace resume and drops it for a new trace", () => {
      const { engine } = loadDeployed();
      engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
      engine.addLog({
        type: "node_completed",
        node_id: ENGINE_A,
        trace_id: "t1",
      });
      engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
      flush();
      expect(engine.state.nodeRuns).toHaveLength(1);
      expect(engine.liveLogs()).toHaveLength(3);

      engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t2" });
      flush();
      expect(engine.state.nodeRuns).toEqual([]);
      expect(engine.liveLogs()).toHaveLength(1);
    });

    it("sends execution_changed to the cache only", () => {
      const seen: string[] = [];
      const { engine } = createRoot((dispose) => {
        disposers.push(dispose);
        const engine = createEngineState({
          setNodeStatus: () => {},
          resetAllNodeStatus: () => {},
          canvasNodes: () => [],
          flowId: () => FLOW_ID,
          onEvent: (e) => seen.push(e.type),
        });
        return { engine };
      });
      engine.addLog({
        type: "execution_changed",
        flow_id: FLOW_ID,
        trace_id: "t1",
      });
      expect(seen).toEqual(["execution_changed"]);
      expect(engine.state.logs).toEqual([]);
    });

    it("clears a busy UI only from a terminal saved record of the same run", () => {
      vi.useFakeTimers();
      const { engine } = loadDeployed();
      engine.addLog({ type: "flow_started", flow_id: FLOW_ID, trace_id: "t1" });
      flush();
      expect(engine.state.trace).toBe("t1");
      const rec = (trace_id: string, status: string, flow_id = FLOW_ID) =>
        ({
          id: `${trace_id}-${status}`,
          flow_id,
          trace_id,
          status,
          started_at: "2026-12-20T10:00:00Z",
        }) as never;

      engine.reconcileExecutionHistory([
        rec("t1", "running"),
        rec("t2", "completed"),
        rec("t1", "completed", OTHER_FLOW),
      ]);
      expect(engine.state.running).toBe(true);

      const interrupted = rec("t1", "interrupted");
      engine.reconcileExecutionHistory([interrupted]);
      flush();
      expect(engine.state.running).toBe(false);
      expect(engine.state.replay).toBeNull();
      vi.runOnlyPendingTimers();
    });
  });
});
