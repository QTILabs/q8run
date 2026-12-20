import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Play,
  Sparkles,
} from "@lucide/solid";
import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { findNodeDefinitionIn } from "~/lib/nodeDefinitions";
import { useNodeDefinitions } from "~/queries/hooks";
import {
  MOCK_EVALUATORS,
  type MockResult,
  generateSampleInput,
} from "./nodeTestMock";

/** State of one local test run (no server call); shared by the panel and the details dialog. */
export function createNodeTest(props: {
  nodeType: string;
  config: Record<string, unknown>;
  /** A real output of an upstream node, preferred over a generated sample. */
  upstreamSample?: () => unknown;
}) {
  const { definitions } = useNodeDefinitions();
  const definition = () => findNodeDefinitionIn(props.nodeType, definitions());
  const sample = () =>
    JSON.stringify(
      props.upstreamSample?.() ??
        generateSampleInput(
          props.nodeType,
          props.config,
          definition()?.category === "input",
        ),
      null,
      2,
    );
  const [inputText, setText] = createSignal(sample());
  // A sample the user typed is kept; an untouched one follows real data that
  // arrives later (a run finishing, the run history loading).
  let edited = false;
  const setInputText = (text: string) => {
    edited = true;
    setText(text);
  };
  const resetSample = () => {
    edited = false;
    setText(sample());
  };
  createEffect(sample, (next) => {
    if (!edited) setText(next);
  });
  const [result, setResult] = createSignal<MockResult | null>(null);
  const [parseError, setParseError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  const hasEvaluator = createMemo(() => props.nodeType in MOCK_EVALUATORS);

  const run = () => {
    try {
      const parsed = JSON.parse(inputText());
      setParseError(null);
      const evaluator = MOCK_EVALUATORS[props.nodeType];
      if (evaluator) {
        setResult(evaluator(parsed, props.config));
      } else {
        // Generic pass-through for nodes without a specific evaluator.
        const firstOutput = definition()?.outputs[0]?.id ?? "output";
        setResult({
          port: firstOutput,
          output: {
            ...parsed,
            _mock: true,
            _nodeType: props.nodeType,
            _note: `No specific mock for "${props.nodeType}" - showing pass-through`,
          },
        });
      }
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "Invalid JSON");
      setResult(null);
    }
  };

  // The function node's result is cheap and local: keep it live while the
  // sample or the template is edited.
  if (props.nodeType === "function") {
    createEffect(
      () => [inputText(), JSON.stringify(props.config)] as const,
      () => run(),
    );
  }

  const copyOutput = () => {
    const current = result();
    if (!current) return;
    void navigator.clipboard.writeText(JSON.stringify(current.output, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return {
    inputText,
    setInputText,
    resetSample,
    result,
    parseError,
    setParseError,
    copied,
    hasEvaluator,
    sample,
    run,
    copyOutput,
  };
}

export type NodeTest = ReturnType<typeof createNodeTest>;

/** The sample-input editor. */
export function NodeTestInput(props: { test: NodeTest; rows?: number }) {
  const t = props.test;
  return (
    <div class="flex flex-col gap-1">
      <div class="flex items-center justify-between">
        <span class="text-xs font-medium text-muted-foreground">
          Input data (JSON)
        </span>
        <Button type="button" variant="ghost" size="xs" onClick={t.resetSample}>
          Reset sample
        </Button>
      </div>
      <Textarea
        value={t.inputText()}
        rows={props.rows ?? 6}
        spellcheck={false}
        class="resize-y font-mono leading-relaxed"
        placeholder='{ "payload": { ... } }'
        aria-label="Test input JSON"
        onInput={(e) => {
          t.setInputText(e.currentTarget.value);
          t.setParseError(null);
        }}
      />
      <Show when={t.parseError()}>
        <div
          class="flex items-center gap-1 text-xs text-destructive"
          role="alert"
        >
          <AlertTriangle class="size-3" />
          <span>{t.parseError()}</span>
        </div>
      </Show>
    </div>
  );
}

/** The result of the last run, or nothing before the first one. */
export function NodeTestOutput(props: { test: NodeTest; empty?: string }) {
  const t = props.test;
  return (
    <Show
      when={t.result()}
      fallback={
        <Show when={props.empty}>
          <p class="text-xs text-muted-foreground">{props.empty}</p>
        </Show>
      }
    >
      {(current) => (
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2 text-xs">
              <span class="font-medium text-muted-foreground">Output</span>
              <Show when={current().port}>
                <span class="font-mono text-success">→ {current().port}</span>
              </Show>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={t.copyOutput}
            >
              {t.copied() ? <Check /> : <Copy />}
              {t.copied() ? "Copied" : "Copy"}
            </Button>
          </div>
          <Show when={current().error}>
            <div class="flex items-center gap-1 text-xs text-warning">
              <AlertTriangle class="size-3" />
              <span>{current().error}</span>
            </div>
          </Show>
          <pre class="max-h-80 overflow-auto rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs leading-relaxed">
            {JSON.stringify(current().output, null, 2)}
          </pre>
        </div>
      )}
    </Show>
  );
}

/** Collapsible test box used in the narrow form. */
export function NodeTestPanel(props: {
  nodeType: string;
  config: Record<string, unknown>;
}) {
  const test = createNodeTest(props);
  const [expanded, setExpanded] = createSignal(false);
  return (
    <div class="rounded-lg border">
      <button
        type="button"
        aria-expanded={expanded() ? "true" : "false"}
        class="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium hover:bg-muted/50"
        onClick={() => setExpanded(!expanded())}
      >
        <Play class="size-3 text-success" />
        <span class="flex-1">Test / Mock</span>
        <Show when={test.hasEvaluator()}>
          <Sparkles class="size-3 text-warning" />
        </Show>
        {expanded() ? (
          <ChevronUp class="size-3.5" />
        ) : (
          <ChevronDown class="size-3.5" />
        )}
      </button>
      <Show when={expanded()}>
        <div class="flex flex-col gap-2 border-t p-3">
          <NodeTestInput test={test} />
          <Button type="button" onClick={test.run} class="w-full">
            <Play /> Run test
          </Button>
          <NodeTestOutput test={test} />
        </div>
      </Show>
    </div>
  );
}
