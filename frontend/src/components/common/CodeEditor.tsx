import { Maximize2, X } from "@lucide/solid";
import type { JSX } from "@solidjs/web";
import { Loading, Show, createSignal, lazy } from "solid-js";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import type { InputSample } from "~/features/editor/panels/inputSample";
import { OptionSelect } from "./OptionSelect";

// CodeMirror is large; it loads the first time a code field is shown.
const CodeMirrorView = lazy(() => import("./CodeMirrorView"));

function EditorFallback(props: { ariaLabel?: string; minHeight?: string }) {
  return (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a skeleton placeholder, not form output
      role="status"
      aria-label={props.ariaLabel}
      aria-busy="true"
      class="animate-pulse rounded-md border bg-muted/40"
      style={{ "min-height": props.minHeight ?? "120px" }}
    />
  );
}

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
  /** Path completions and inserts for a template field (node dialog only). */
  inputSample?: InputSample | null;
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
      <Loading
        fallback={
          <EditorFallback
            ariaLabel={props.ariaLabel}
            minHeight={props.minHeight}
          />
        }
      >
        <CodeMirrorView
          value={props.code}
          language={props.language}
          onChange={props.onCodeChange}
          placeholder={props.placeholder ?? "// Write your code here..."}
          ariaLabel={props.ariaLabel}
          inputSample={props.inputSample}
          minHeight={props.minHeight ?? "120px"}
          maxHeight={props.maxHeight ?? "300px"}
        />
      </Loading>
      <Dialog open={fullscreen()} onOpenChange={setFullscreen}>
        <DialogContent class="flex h-5/6 w-11/12 max-w-none flex-col gap-0 p-0 sm:max-w-none">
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
            <Loading fallback={<EditorFallback minHeight="100%" />}>
              <CodeMirrorView
                fullscreen
                value={props.code}
                language={props.language}
                onChange={props.onCodeChange}
                placeholder={props.placeholder ?? "// Write your code here..."}
                ariaLabel={props.ariaLabel}
                inputSample={props.inputSample}
              />
            </Loading>
          </div>
          <div class="flex items-center justify-between border-t px-4 py-1 text-xs text-muted-foreground">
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
