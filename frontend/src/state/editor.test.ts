// @vitest-environment happy-dom
import { HTTPError } from "ky";
import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowDetail } from "~/lib/schemas";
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
