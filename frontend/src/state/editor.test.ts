// @vitest-environment happy-dom
import { HTTPError } from "ky";
import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NodeDefinition } from "~/lib/nodeDefinitions";
import type { FlowDetail } from "~/lib/schemas";
import { setAutoArrange } from "~/state/preferences";
import { type EditorDeps, createEditorState } from "./editor";

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

const persist = vi.fn<EditorDeps["persist"]>();

/** An editor with `flow-id` at revision 1 and an unsaved rename. */
function dirtyEditor() {
  const editor = createRoot((dispose) => {
    disposers.push(dispose);
    return createEditorState({
      persist,
      fetchRevision: async () => 1,
      findDefinition: () => undefined,
    });
  });
  editor.loadFlow({
    id: "flow-id",
    name: "Flow",
    revision: 1,
    canvas_nodes: [],
    canvas_edges: [],
  } as unknown as FlowDetail);
  editor.setFlowName("Renamed");
  flush();
  return editor;
}

describe("flow revision saves", () => {
  it("sends the loaded revision and advances it after a save", async () => {
    persist.mockReset();
    persist.mockResolvedValue({ revision: 2 });
    const editor = dirtyEditor();
    expect(editor.meta.dirty).toBe(true);

    await editor.save({ x: 0, y: 0, zoom: 1 });

    expect(persist).toHaveBeenCalledWith(
      "flow-id",
      expect.objectContaining({ expected_version: 1, name: "Renamed" }),
    );
    expect(editor.meta).toMatchObject({ revision: 2, dirty: false });
  });

  it("keeps edits dirty and exposes a 409 conflict", async () => {
    persist.mockReset();
    const updatedBy = "018f8d7e-8b4a-7c11-9ab2-123456789abc";
    const response = new Response(
      JSON.stringify({
        error: "Flow was changed by someone else",
        current_revision: 2,
        updated_by: updatedBy,
      }),
      { status: 409, headers: { "content-type": "application/json" } },
    );
    persist.mockRejectedValue(
      new HTTPError(
        response,
        new Request("http://localhost/flows/flow-id"),
        {} as never,
      ),
    );
    const editor = dirtyEditor();

    await editor.save({ x: 0, y: 0, zoom: 1 });

    expect(editor.meta).toMatchObject({
      dirty: true,
      revision: 1,
      saveError: null,
      saveConflict: {
        error: "Flow was changed by someone else",
        current_revision: 2,
        updated_by: updatedBy,
      },
    });
  });

  it("overwrites by adopting the server revision and saving again", async () => {
    persist.mockReset();
    persist.mockResolvedValue({ revision: 6 });
    const editor = createRoot((dispose) => {
      disposers.push(dispose);
      return createEditorState({
        persist,
        fetchRevision: async () => 5,
        findDefinition: () => undefined,
      });
    });
    editor.loadFlow({
      id: "flow-id",
      name: "Flow",
      revision: 1,
      canvas_nodes: [],
      canvas_edges: [],
    } as unknown as FlowDetail);
    editor.setFlowName("Renamed");
    flush();
    editor.setSaveConflict({
      error: "Flow was changed by someone else",
      current_revision: 5,
      updated_by: null,
    });
    flush();

    await editor.overwrite({ x: 0, y: 0, zoom: 1 });

    expect(persist).toHaveBeenCalledWith(
      "flow-id",
      expect.objectContaining({ expected_version: 5 }),
    );
    expect(editor.meta).toMatchObject({
      revision: 6,
      dirty: false,
      saveConflict: null,
    });
  });
});

describe("connections and node deletion", () => {
  const def = (type: string) =>
    ({
      type,
      label: type,
      category: "process",
      icon: "Code",
      inputs: [{ id: "in", name: "in", type: "any" }],
      outputs: [{ id: "out", name: "out", type: "any" }],
      defaultConfig: {},
    }) as unknown as NodeDefinition;

  /** a → b connected, loaded fresh. */
  function chain() {
    const editor = dirtyEditor();
    const a = editor.addNode(def("a"), { x: 0, y: 0 });
    const b = editor.addNode(def("b"), { x: 300, y: 0 });
    editor.connect({
      source: a,
      sourceHandle: "out",
      target: b,
      targetHandle: "in",
    });
    flush();
    return { editor, a, b };
  }

  it("removes a connection in one undo step", () => {
    const { editor } = chain();
    const edge = editor.edges[0]?.id as string;
    editor.removeEdges([edge]);
    flush();
    expect(editor.edges).toHaveLength(0);
    editor.undo();
    flush();
    expect(editor.edges).toHaveLength(1);
  });

  it("inserts a node on a connection and undoes it as one step", () => {
    const { editor, a, b } = chain();
    const edge = editor.edges[0]?.id as string;
    const id = editor.insertNodeOnEdge(edge, def("mid")) as string;
    flush();
    expect(editor.nodes).toHaveLength(3);
    expect(
      editor.edges
        .map(
          (e) =>
            `${e.source === a ? "a" : e.source === id ? "mid" : "b"}>${e.target === b ? "b" : e.target === id ? "mid" : "a"}`,
        )
        .sort(),
    ).toEqual(["a>mid", "mid>b"]);
    editor.undo();
    flush();
    expect(editor.nodes).toHaveLength(2);
    expect(editor.edges.map((e) => e.id)).toEqual([edge]);
  });

  it("deleting the selection removes its connections in one undo step", () => {
    const { editor, a } = chain();
    editor.selectNode(a);
    flush();
    editor.removeSelected();
    flush();
    expect(editor.nodes).toHaveLength(1);
    expect(editor.edges).toHaveLength(0);
    editor.undo();
    flush();
    expect(editor.nodes).toHaveLength(2);
    expect(editor.edges).toHaveLength(1);
  });

  it("opens a node for configuration right after it is chained or inserted", () => {
    const { editor, a } = chain();
    editor.closeConfig();
    const next = editor.addNodeAfter(a, "out", def("next")) as string;
    flush();
    expect(editor.meta).toMatchObject({
      selectedNodeId: next,
      configOpen: true,
    });

    editor.closeConfig();
    const inserted = editor.insertNodeOnEdge(
      editor.edges[0]?.id as string,
      def("mid"),
    ) as string;
    flush();
    expect(editor.meta).toMatchObject({
      selectedNodeId: inserted,
      configOpen: true,
    });
  });

  it("finds the first output with nothing connected", () => {
    const { editor, a, b } = chain();
    expect(editor.firstFreeOutput(a)).toBeNull();
    expect(editor.firstFreeOutput(b)).toBe("out");
  });

  it("tidies the graph itself when a connection is made (auto-arrange)", () => {
    const editor = dirtyEditor();
    const a = editor.addNode(def("a"), { x: 0, y: 0 });
    const b = editor.addNode(def("b"), { x: 40, y: 500 });
    editor.connect({
      source: a,
      sourceHandle: "out",
      target: b,
      targetHandle: "in",
    });
    flush();
    const at = (id: string) => editor.nodes.find((n) => n.id === id)?.position;
    expect(at(b)?.x).toBeGreaterThan(at(a)?.x ?? 0);
    expect(at(b)?.y).toBe(at(a)?.y);
    // One undo step puts both the connection and the positions back.
    editor.undo();
    flush();
    expect(editor.edges).toHaveLength(0);
    expect(at(b)).toEqual({ x: 40, y: 500 });
  });

  it("leaves positions alone when auto-arrange is off", () => {
    setAutoArrange(false);
    const editor = dirtyEditor();
    const a = editor.addNode(def("a"), { x: 0, y: 0 });
    const b = editor.addNode(def("b"), { x: 40, y: 500 });
    editor.connect({
      source: a,
      sourceHandle: "out",
      target: b,
      targetHandle: "in",
    });
    flush();
    expect(editor.nodes.find((n) => n.id === b)?.position).toEqual({
      x: 40,
      y: 500,
    });
    setAutoArrange(true);
  });

  it("duplicates nodes with the connections between them", () => {
    const { editor } = chain();
    const ids = editor.nodes.map((n) => n.id);
    const copies = editor.duplicateNodes(ids);
    flush();
    expect(copies).toHaveLength(2);
    expect(editor.nodes).toHaveLength(4);
    expect(editor.edges).toHaveLength(2);
    editor.undo();
    flush();
    expect(editor.nodes).toHaveLength(2);
  });
});

describe("disabled nodes and sticky notes", () => {
  const flowNode = (id: string, x: number) => ({
    id,
    type: "q8node",
    position: { x, y: 0 },
    data: {
      label: id,
      type: "function",
      category: "process",
      icon: "Code",
      config: {},
      inputs: [],
      outputs: [],
    },
  });

  function editorWithNodes() {
    const editor = createRoot((dispose) => {
      disposers.push(dispose);
      return createEditorState({
        persist,
        fetchRevision: async () => 1,
        findDefinition: () => undefined,
      });
    });
    editor.loadFlow({
      id: "flow-id",
      name: "Flow",
      revision: 1,
      canvas_nodes: [flowNode("a", 0), flowNode("b", 1000)],
      canvas_edges: [],
    } as unknown as FlowDetail);
    flush();
    return editor;
  }

  const disabledOf = (
    editor: ReturnType<typeof editorWithNodes>,
    id: string,
  ) => {
    const data = editor.nodes.find((n) => n.id === id)?.data as
      | { disabled?: boolean }
      | undefined;
    return data?.disabled;
  };

  it("turns nodes off together, then back on, as one undo step each", () => {
    const editor = editorWithNodes();
    editor.toggleDisabled(["a"]);
    flush();
    expect(disabledOf(editor, "a")).toBe(true);
    expect(editor.meta.dirty).toBe(true);

    // One of two is still on: both go off.
    editor.toggleDisabled(["a", "b"]);
    flush();
    expect(disabledOf(editor, "a")).toBe(true);
    expect(disabledOf(editor, "b")).toBe(true);

    editor.toggleDisabled(["a", "b"]);
    flush();
    expect(disabledOf(editor, "a")).toBe(false);
    expect(disabledOf(editor, "b")).toBe(false);

    editor.undo();
    flush();
    expect(disabledOf(editor, "a")).toBe(true);
    expect(disabledOf(editor, "b")).toBe(true);
  });

  it("adds a canvas-only note that has no settings, is not a run node and is not tidied", () => {
    const editor = editorWithNodes();
    const id = editor.addNote({ x: 5000, y: 5000 });
    flush();

    const note = editor.nodes.find((n) => n.id === id);
    expect(note).toMatchObject({
      type: "sticky",
      data: { type: "sticky_note", inputs: [], outputs: [] },
    });
    expect(editor.meta.selectedNodeId).toBe(id);

    editor.openConfig(id);
    expect(editor.meta.configOpen).toBe(false);

    expect(editor.describeNodes().map((n) => n.id)).toEqual(["a", "b"]);

    editor.toggleDisabled([id]);
    flush();
    expect(disabledOf(editor, id)).toBeUndefined();

    editor.tidyUp();
    flush();
    expect(editor.nodes.find((n) => n.id === id)?.position).toEqual({
      x: 5000,
      y: 5000,
    });
  });
});
