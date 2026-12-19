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
