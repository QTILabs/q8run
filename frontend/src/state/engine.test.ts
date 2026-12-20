// @vitest-environment happy-dom
import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowDetail } from "~/lib/schemas";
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
    engine.setNodeMap({ [CANVAS_ID]: ENGINE_ID });

    engine.addLog({ type: "node_waiting_external", node_id: ENGINE_ID });
    flush();
    expect(editor.meta.nodeStatus[CANVAS_ID]).toBe("waiting_external");

    engine.addLog({ type: "node_external_resolved", node_id: ENGINE_ID });
    flush();
    expect(editor.meta.nodeStatus[CANVAS_ID]).toBe("success");
  });

  it("clears running state when a queued external job is stopped", () => {
    vi.useFakeTimers();
    const { engine } = setup();
    engine.setRunning(true);
    flush();

    engine.addLog({ type: "flow_queue_stopped", flow_id: "flow-1" });
    flush();

    expect(engine.state.running).toBe(false);
    vi.runOnlyPendingTimers();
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

    engine.addLog({ type: "flow_started", flow_id: FLOW_ID });
    engine.addLog({ type: "node_started", node_id: ENGINE_A });
    flush();
    expect(editor.meta.nodeStatus.node_a).toBe("running");

    engine.addLog({ type: "node_completed", node_id: ENGINE_A });
    engine.addLog({ type: "node_error", node_id: ENGINE_B });
    flush();
    expect(editor.meta.nodeStatus.node_a).toBe("success");
    expect(editor.meta.nodeStatus.node_b).toBe("error");
  });

  it("counts the messages a run sends over each connection, reset by the next run", () => {
    const { engine } = loadDeployed();
    engine.addLog({ type: "flow_started", flow_id: FLOW_ID });
    const send = () =>
      engine.addLog({
        type: "message_sent",
        from_node: ENGINE_A,
        to_node: ENGINE_B,
      });
    send();
    flush();
    expect(engine.state.edgeItems["node_a>node_b"]).toBe(1);
    send();
    flush();
    expect(engine.state.edgeItems["node_a>node_b"]).toBe(2);

    engine.addLog({ type: "flow_started", flow_id: FLOW_ID });
    flush();
    expect(engine.state.edgeItems["node_a>node_b"]).toBeUndefined();
  });

  it("follows canvas edits instead of a stale start mapping", () => {
    const { editor, engine } = loadDeployed();
    // First start: mapping covers only node_a.
    engine.setNodeMap({ node_a: ENGINE_A });

    editor.updateNodeData("node_a", { label: "Parse order v2" });
    flush();
    expect(engine.resolveNode(ENGINE_A)?.label).toBe("Parse order v2");

    // node_b was added after that start; its events still land on the canvas.
    engine.addLog({ type: "node_started", node_id: ENGINE_B });
    flush();
    expect(editor.meta.nodeStatus.node_b).toBe("running");
  });

  it("ignores events of nodes that are not on this canvas", () => {
    const { editor, engine } = loadDeployed();
    engine.addLog({
      type: "node_started",
      node_id: "00000000-0000-5000-8000-000000000000",
    });
    flush();
    expect(editor.meta.nodeStatus).toEqual({});
  });
});
