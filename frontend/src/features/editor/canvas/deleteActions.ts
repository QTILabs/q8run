import { notifyUndo } from "~/components/common/notify";
import type { EditorState } from "~/state/editor";

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Removes connections as one undo step and offers "Undo" in a toast. */
export function deleteEdges(editor: EditorState, ids: string[]) {
  if (ids.length === 0) return;
  editor.removeEdges(ids);
  notifyUndo(
    ids.length === 1
      ? "Connection removed"
      : `${plural(ids.length, "connection", "connections")} removed`,
    () => editor.undo(),
  );
}

/** Removes nodes (and their connections) as one undo step. */
export function deleteNodes(editor: EditorState, ids: string[]) {
  if (ids.length === 0) return;
  editor.removeNodes(ids);
  notifyUndo(
    ids.length === 1
      ? "Node removed"
      : `${plural(ids.length, "node", "nodes")} removed`,
    () => editor.undo(),
  );
}

/** Delete/Backspace: removes everything selected on the canvas in one step. */
export function deleteSelection(editor: EditorState) {
  const nodes = editor.nodes.filter((n) => n.selected).length;
  const edges = editor.edges.filter((e) => e.selected).length;
  if (nodes + edges === 0) return;
  editor.removeSelected();
  const parts = [
    nodes ? plural(nodes, "node", "nodes") : "",
    edges ? plural(edges, "connection", "connections") : "",
  ].filter(Boolean);
  notifyUndo(`${parts.join(" and ")} removed`, () => editor.undo());
}
