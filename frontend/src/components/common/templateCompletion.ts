// Autocomplete and click-to-insert of `{path}` placeholders in a template
// editor. Imported only by CodeMirrorView, so it stays in the lazy chunk.

import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import type { TemplatePath } from "~/lib/templatePaths";

/** True when an unescaped quote count before `pos` on its line is odd. */
function insideString(lineBefore: string): boolean {
  let open = false;
  for (let i = 0; i < lineBefore.length; i++) {
    const ch = lineBefore[i];
    if (ch === "\\") i++;
    else if (ch === '"') open = !open;
  }
  return open;
}

/**
 * Offers the input's paths after a `{`. In a JSON template the `{` must sit
 * inside a string (the JSON braces of the template itself get no popup).
 */
export function templateCompletion(
  paths: () => readonly TemplatePath[],
): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    const word = context.matchBefore(/\{[\w.-]*/);
    if (!word) return null;
    const line = context.state.doc.lineAt(word.from);
    const jsonShaped = /^\s*[{[]/.test(context.state.doc.toString());
    if (
      jsonShaped &&
      !context.explicit &&
      !insideString(context.state.sliceDoc(line.from, word.from))
    ) {
      return null;
    }
    const options: Completion[] = paths().map((p) => ({
      label: p.path,
      type:
        p.type === "object" || p.type === "array" ? "namespace" : "property",
      detail: p.type,
      info: p.preview || undefined,
      apply: (view: EditorView, _c: Completion, from: number, to: number) => {
        const closes = view.state.sliceDoc(to, to + 1) === "}";
        view.dispatch({
          changes: { from, to, insert: closes ? p.path : `${p.path}}` },
          selection: { anchor: from + p.path.length + 1 },
        });
      },
    }));
    return { from: word.from + 1, options, validFor: /^[\w.-]*$/ };
  };
}

/** Inserts `{path}` at the main selection of `view`. */
export function insertPlaceholder(view: EditorView, path: string): void {
  const text = `{${path}}`;
  const range = view.state.selection.main;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: text },
    selection: { anchor: range.from + text.length },
    scrollIntoView: true,
  });
  view.focus();
}
