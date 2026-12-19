import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Play,
  Sparkles,
} from "@lucide/solid";
import { Show, createMemo, createSignal } from "solid-js";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { findNodeDefinitionIn } from "~/lib/nodeDefinitions";
import { useNodeDefinitions } from "~/queries/hooks";
import {
  MOCK_EVALUATORS,
  type MockResult,
  generateSampleInput,
} from "./nodeTestMock";

/** Runs a node against sample JSON locally (no server call). */
export function NodeTestPanel(props: {
  nodeType: string;
  config: Record<string, unknown>;
}) {
  const { definitions } = useNodeDefinitions();
  const definition = () => findNodeDefinitionIn(props.nodeType, definitions());
  const sample = () =>
    JSON.stringify(
      generateSampleInput(
        props.nodeType,
        props.config,
        definition()?.category === "input",
      ),
      null,
      2,
    );
  const [inputText, setInputText] = createSignal(sample());
  const [result, setResult] = createSignal<MockResult | null>(null);
  const [parseError, setParseError] = createSignal<string | null>(null);
  const [expanded, setExpanded] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const hasEvaluator = createMemo(() => props.nodeType in MOCK_EVALUATORS);

  const runTest = () => {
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

  const copyOutput = () => {
    const current = result();
    if (!current) return;
    void navigator.clipboard.writeText(JSON.stringify(current.output, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div class="rounded-lg border">
      <button
        type="button"
        aria-expanded={expanded() ? "true" : "false"}
        class="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium hover:bg-muted/50"
        onClick={() => setExpanded(!expanded())}
      >
        <Play class="size-3 text-emerald-500" />
        <span class="flex-1">Test / Mock</span>
        <Show when={hasEvaluator()}>
          <Sparkles class="size-3 text-amber-500" />
        </Show>
        {expanded() ? (
          <ChevronUp class="size-3.5" />
        ) : (
          <ChevronDown class="size-3.5" />
        )}
      </button>
      <Show when={expanded()}>
        <div class="flex flex-col gap-2 border-t p-3">
          <div class="flex flex-col gap-1">
            <div class="flex items-center justify-between">
              <span class="text-[10px] font-medium text-muted-foreground">
                Input data (JSON)
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setInputText(sample())}
              >
                Reset sample
              </Button>
            </div>
            <Textarea
              value={inputText()}
              rows={6}
              spellcheck={false}
              class="resize-y font-mono leading-relaxed"
              placeholder='{ "payload": { ... } }'
              aria-label="Test input JSON"
              onInput={(e) => {
                setInputText(e.currentTarget.value);
                setParseError(null);
              }}
            />
            <Show when={parseError()}>
              <div
                class="flex items-center gap-1 text-[10px] text-destructive"
                role="alert"
              >
                <AlertTriangle class="size-3" />
                <span>{parseError()}</span>
              </div>
            </Show>
          </div>
          <Button type="button" onClick={runTest} class="w-full">
            <Play /> Run test
          </Button>
          <Show when={result()}>
            {(current) => (
              <div class="flex flex-col gap-1">
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-2 text-[10px]">
                    <span class="font-medium text-muted-foreground">
                      Output
                    </span>
                    <Show when={current().port}>
                      <span class="font-mono text-emerald-500">
                        → {current().port}
                      </span>
                    </Show>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={copyOutput}
                  >
                    {copied() ? <Check /> : <Copy />}
                    {copied() ? "Copied" : "Copy"}
                  </Button>
                </div>
                <Show when={current().error}>
                  <div class="flex items-center gap-1 text-[10px] text-amber-500">
                    <AlertTriangle class="size-3" />
                    <span>{current().error}</span>
                  </div>
                </Show>
                <pre class="max-h-[200px] overflow-auto rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs leading-relaxed">
                  {JSON.stringify(current().output, null, 2)}
                </pre>
              </div>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );
}
