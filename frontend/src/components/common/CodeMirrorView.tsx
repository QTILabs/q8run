import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, type Extension } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as placeholderExtension,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { createEffect, onSettled, untrack } from "solid-js";
import type { CodeLanguage } from "./CodeEditor";

function languageExtension(lang: CodeLanguage): Extension {
  switch (lang) {
    case "javascript":
      return javascript();
    case "typescript":
      return javascript({ typescript: true });
    case "python":
      return python();
    case "sql":
      return sql();
    case "json":
      return json();
    case "rust":
      return rust();
    case "bash":
    case "shell":
      return StreamLanguage.define(shell);
    default:
      return [];
  }
}

/** Colors come from CSS variables so one theme covers light and dark. */
const highlightStyle = HighlightStyle.define([
  {
    tag: [t.keyword, t.operatorKeyword, t.modifier],
    color: "var(--cm-keyword)",
  },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--cm-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--cm-number)" },
  {
    tag: [t.comment, t.lineComment, t.blockComment],
    color: "var(--cm-comment)",
    fontStyle: "italic",
  },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.definition(t.variableName),
    ],
    color: "var(--cm-function)",
  },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--cm-type)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--cm-property)" },
  { tag: [t.operator, t.punctuation], color: "var(--cm-punctuation)" },
]);

function theme(opts: {
  minHeight?: string;
  maxHeight?: string;
  fullscreen: boolean;
}) {
  return EditorView.theme({
    "&": {
      backgroundColor: "var(--background)",
      color: "var(--foreground)",
      fontSize: opts.fullscreen ? "14px" : "12px",
      ...(opts.fullscreen ? { height: "100%" } : {}),
    },
    "&.cm-focused": { outline: "none" },
    ".cm-content": {
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      caretColor: "var(--foreground)",
      padding: "8px 0",
    },
    ".cm-cursor": { borderLeftColor: "var(--foreground)" },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in oklab, var(--muted) 60%, transparent)",
    },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
      backgroundColor:
        "color-mix(in oklab, var(--primary) 30%, transparent) !important",
    },
    ".cm-gutters": {
      backgroundColor: "var(--muted)",
      color: "var(--muted-foreground)",
      border: "none",
      borderRight: "1px solid var(--border)",
    },
    ".cm-activeLineGutter": { backgroundColor: "var(--accent)" },
    ".cm-scroller": {
      overflow: "auto",
      ...(opts.minHeight ? { minHeight: opts.minHeight } : {}),
      ...(opts.maxHeight ? { maxHeight: opts.maxHeight } : {}),
    },
    ".cm-placeholder": { color: "var(--muted-foreground)" },
  });
}

interface EditorViewProps {
  value: string;
  language: CodeLanguage;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  minHeight?: string;
  maxHeight?: string;
  fullscreen?: boolean;
}

/** A CodeMirror 6 view bound to a string value. */
export default function CodeMirrorView(props: EditorViewProps) {
  let host: HTMLDivElement | undefined;
  let view: EditorView | undefined;
  const languageSlot = new Compartment();
  // Read once here: props can be expression getters, which must not run inside onSettled.
  const initialDoc = untrack(() => props.value);
  const initialLanguage = untrack(() => props.language);
  const initial = untrack(() => ({
    minHeight: props.minHeight,
    maxHeight: props.maxHeight,
    fullscreen: Boolean(props.fullscreen),
    placeholder: props.placeholder,
    ariaLabel: props.ariaLabel,
  }));

  onSettled(() => {
    if (!host) return;
    view = new EditorView({
      parent: host,
      doc: initialDoc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        foldGutter(),
        history(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        syntaxHighlighting(highlightStyle),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          indentWithTab,
        ]),
        EditorView.lineWrapping,
        theme({
          minHeight: initial.minHeight,
          maxHeight: initial.maxHeight,
          fullscreen: initial.fullscreen,
        }),
        ...(initial.placeholder
          ? [placeholderExtension(initial.placeholder)]
          : []),
        ...(initial.ariaLabel
          ? [
              EditorView.contentAttributes.of({
                "aria-label": initial.ariaLabel,
              }),
            ]
          : []),
        languageSlot.of(languageExtension(initialLanguage)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) props.onChange(update.state.doc.toString());
        }),
      ],
    });
    return () => {
      view?.destroy();
      view = undefined;
    };
  });

  // External value changes (undo of the node data, selecting another node).
  createEffect(
    () => props.value,
    (next) => {
      if (view && view.state.doc.toString() !== next) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: next },
        });
      }
    },
  );

  createEffect(
    () => props.language,
    (lang) => {
      view?.dispatch({
        effects: languageSlot.reconfigure(languageExtension(lang)),
      });
    },
  );

  return (
    <div
      ref={(el) => {
        host = el;
      }}
      class={props.fullscreen ? "h-full overflow-hidden" : "overflow-hidden"}
    />
  );
}
