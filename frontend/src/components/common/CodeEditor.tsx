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
import { Maximize2, X } from "@lucide/solid";
import type { JSX } from "@solidjs/web";
import { Show, createEffect, createSignal, onSettled, untrack } from "solid-js";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { OptionSelect } from "./OptionSelect";

/** Supported languages for the code editor */
export const CODE_LANGUAGES = [
  { value: "javascript", label: "JavaScript" },
  { value: "typescript", label: "TypeScript" },
  { value: "python", label: "Python" },
  { value: "sql", label: "SQL" },
  { value: "json", label: "JSON" },
  { value: "rust", label: "Rust" },
  { value: "shell", label: "Shell" },
  { value: "bash", label: "Bash" },
  { value: "text", label: "Plain Text" },
] as const;

export type CodeLanguage = (typeof CODE_LANGUAGES)[number]["value"];

/** Auto-detect language from code content */
export function detectLanguage(code: string): CodeLanguage {
  const trimmed = code.trim();

  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
      // not valid JSON
    }
  }
  if (
    /^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|WITH)\s/i.test(trimmed)
  ) {
    return "sql";
  }
  if (
    /^(def |class |import |from |print\(|if __name__|#!.*python)/m.test(trimmed)
  ) {
    return "python";
  }
  if (/^(#!\/bin\/(ba)?sh|curl |wget |echo |export |source )/m.test(trimmed)) {
    return "shell";
  }
  if (/^(fn |let |use |mod |pub |struct |impl |enum )/m.test(trimmed)) {
    return "rust";
  }
  // TypeScript before JS: type annotations are the tell.
  if (
    /:\s*(string|number|boolean|any|void|never|Record|Promise)\b/.test(
      trimmed,
    ) ||
    /interface\s+\w+/.test(trimmed) ||
    /type\s+\w+\s*=/.test(trimmed)
  ) {
    return "typescript";
  }
  return "javascript";
}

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
function CodeMirrorView(props: EditorViewProps) {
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

export interface CodeEditorProps {
  code: string;
  language: CodeLanguage;
  onCodeChange: (code: string) => void;
  onLanguageChange: (lang: CodeLanguage) => void;
  minHeight?: string;
  maxHeight?: string;
  placeholder?: string;
  /** Optional node label shown in the fullscreen header */
  nodeLabel?: string;
  ariaLabel?: string;
  availableLanguages?: readonly CodeLanguage[];
}

const ALL_LANGUAGES = CODE_LANGUAGES.map((l) => l.value);

function LanguageBar(props: {
  language: CodeLanguage;
  code: string;
  available: readonly CodeLanguage[];
  onLanguageChange: (lang: CodeLanguage) => void;
  right?: JSX.Element;
}) {
  const options = () =>
    props.available.flatMap((value) => {
      const found = CODE_LANGUAGES.find((l) => l.value === value);
      return found ? [{ value: found.value, label: found.label }] : [];
    });
  const detect = () => {
    const detected = detectLanguage(props.code);
    const target =
      detected === "shell" && props.available.includes("bash")
        ? "bash"
        : detected;
    if (props.available.includes(target)) props.onLanguageChange(target);
  };
  return (
    <div class="flex items-center justify-between gap-2 border-b bg-muted/40 px-2 py-1">
      <OptionSelect
        class="h-6 w-32 border-0 bg-transparent text-xs"
        aria-label="Language"
        value={props.language}
        options={options()}
        onChange={(v) => props.onLanguageChange(v as CodeLanguage)}
      />
      <div class="flex items-center gap-1">
        <Show when={props.available.length > 1}>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={detect}
            title="Auto-detect language"
          >
            detect
          </Button>
        </Show>
        {props.right}
      </div>
    </div>
  );
}

/** Code editor with a language bar and a fullscreen mode. */
export function CodeEditor(props: CodeEditorProps) {
  const [fullscreen, setFullscreen] = createSignal(false);
  const available = () => props.availableLanguages ?? ALL_LANGUAGES;
  const lines = () => props.code.split("\n").length;

  return (
    <div class="overflow-hidden rounded-md border">
      <LanguageBar
        language={props.language}
        code={props.code}
        available={available()}
        onLanguageChange={props.onLanguageChange}
        right={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Expand editor"
            title="Expand editor"
            onClick={() => setFullscreen(true)}
          >
            <Maximize2 />
          </Button>
        }
      />
      <CodeMirrorView
        value={props.code}
        language={props.language}
        onChange={props.onCodeChange}
        placeholder={props.placeholder ?? "// Write your code here..."}
        ariaLabel={props.ariaLabel}
        minHeight={props.minHeight ?? "120px"}
        maxHeight={props.maxHeight ?? "300px"}
      />
      <Dialog open={fullscreen()} onOpenChange={setFullscreen}>
        <DialogContent class="flex h-[90vh] w-[90vw] max-w-none flex-col gap-0 p-0 sm:max-w-none">
          <div class="flex items-center justify-between border-b px-4 py-2">
            <DialogTitle class="text-sm">
              {props.nodeLabel ?? "Code editor"}
            </DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close editor"
              onClick={() => setFullscreen(false)}
            >
              <X />
            </Button>
          </div>
          <LanguageBar
            language={props.language}
            code={props.code}
            available={available()}
            onLanguageChange={props.onLanguageChange}
          />
          <div class="min-h-0 flex-1">
            <CodeMirrorView
              fullscreen
              value={props.code}
              language={props.language}
              onChange={props.onCodeChange}
              placeholder={props.placeholder ?? "// Write your code here..."}
              ariaLabel={props.ariaLabel}
            />
          </div>
          <div class="flex items-center justify-between border-t px-4 py-1 text-[10px] text-muted-foreground">
            <span>
              {lines()} {lines() === 1 ? "line" : "lines"} · {props.code.length}{" "}
              chars
            </span>
            <span>Ctrl+F to search · Esc to close</span>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
