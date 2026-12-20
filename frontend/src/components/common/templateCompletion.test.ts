import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import type { TemplatePath } from "~/lib/templatePaths";
import { insertPlaceholder, templateCompletion } from "./templateCompletion";

const paths: TemplatePath[] = [
  { path: "body", type: "object", preview: "", truncated: false },
  { path: "body.name", type: "string", preview: "Ada", truncated: false },
  { path: "method", type: "string", preview: "POST", truncated: false },
];

function complete(doc: string, explicit = false) {
  const state = EditorState.create({ doc });
  const source = templateCompletion(() => paths);
  return source(new CompletionContext(state, doc.length, explicit));
}

/** Just enough of a view to apply a completion or an insert. */
function fakeView(doc: string, at: number) {
  let state = EditorState.create({ doc, selection: { anchor: at } });
  const view = {
    get state() {
      return state;
    },
    dispatch: (spec: Parameters<EditorState["update"]>[0]) => {
      state = state.update(spec).state;
    },
    focus: () => {},
  };
  return view as unknown as EditorView & { state: EditorState };
}

describe("templateCompletion", () => {
  it("offers paths after a { inside a JSON string", () => {
    const result = complete('{"a":"{bo');
    expect(result?.options.map((o) => o.label)).toEqual([
      "body",
      "body.name",
      "method",
    ]);
    expect(result?.from).toBe('{"a":"{'.length);
  });

  it("offers nothing outside a placeholder", () => {
    expect(complete('{"a":"plain')).toBeNull();
  });

  it("does not pop up for the JSON braces of the template itself", () => {
    expect(complete("{")).toBeNull();
    expect(complete('{"a": {')).toBeNull();
  });

  it("offers paths in a plain text template", () => {
    expect(complete("Hi {")?.options.length).toBe(3);
  });

  it("adds the closing brace only when it is missing", () => {
    const apply = (doc: string, at: number) => {
      const state = EditorState.create({ doc });
      const result = templateCompletion(() => paths)(
        new CompletionContext(state, at, true),
      );
      const option = result?.options.find((o) => o.label === "body.name");
      if (!option || typeof option.apply !== "function" || !result) {
        throw new Error("no completion to apply");
      }
      const view = fakeView(doc, at);
      option.apply(view, option, result.from, at);
      return view.state.doc.toString();
    };
    expect(apply("Hi {bo", 6)).toBe("Hi {body.name}");
    expect(apply("Hi {bo}", 6)).toBe("Hi {body.name}");
  });
});

describe("insertPlaceholder", () => {
  it("inserts at the selection", () => {
    const view = fakeView('{"a":""}', 6);
    insertPlaceholder(view, "body.name");
    expect(view.state.doc.toString()).toBe('{"a":"{body.name}"}');
  });
});
