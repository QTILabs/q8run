import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Clock3,
  Loader,
  Play,
  Settings,
  X,
} from "@lucide/solid";
import type { Component } from "solid-js";
import { For, Match, Show, Switch, createMemo } from "solid-js";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Switch as ToggleSwitch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { lookupField } from "~/lib/fieldRegistry";
import { findNodeDefinitionIn } from "~/lib/nodeDefinitions";
import {
  extractPaths,
  pickUpstreamSample,
  type TemplatePath,
} from "~/lib/templatePaths";
import { cn } from "~/lib/utils";
import { useExecutions, useNodeDefinitions } from "~/queries/hooks";
import { type Q8Node, useEditor } from "~/state/editor";
import { useEngine } from "~/state/engine";
import {
  CATEGORY_COLORS,
  type NodeStatus,
  PORT_COLORS,
  type PortDefinition,
  type Q8NodeData,
} from "~/types/flow";
import {
  NodeTestInput,
  NodeTestOutput,
  NodeTestPanel,
  createNodeTest,
} from "./NodeTestPanel";
import {
  SmartConfigField,
  type SwitchRule,
  SwitchRulesEditor,
  hasSmartField,
} from "./SmartConfigField";
import { Hint, humanizeKey } from "./fields";
import { InputSampleContext, createInputSample } from "./inputSample";

const STATUS_BADGES: Record<
  NodeStatus,
  { label: string; color: string; Icon: Component<{ class?: string }> }
> = {
  idle: { label: "Idle", color: "text-muted-foreground", Icon: Circle },
  running: { label: "Running", color: "text-info", Icon: Loader },
  waiting_external: {
    label: "Waiting for external task",
    color: "text-warning",
    Icon: Clock3,
  },
  success: { label: "Success", color: "text-success", Icon: CheckCircle2 },
  error: { label: "Error", color: "text-error", Icon: AlertCircle },
  disabled: { label: "Disabled", color: "text-muted-foreground", Icon: Circle },
};

/** Whether a config key is hidden for this node (it is folded into another control). */
function isHidden(
  key: string,
  nodeType: string,
  config: Record<string, unknown>,
): boolean {
  if (nodeType === "resonate") {
    const hidden =
      config.action === "resolve"
        ? ["function", "group", "args", "mode"]
        : ["promiseId", "value", "resolution"];
    if (hidden.includes(key)) return true;
  }
  if (nodeType === "duckle" && config.transport === "mcp" && key === "params")
    return true;
  if (nodeType === "mcp" && key === "arguments") return true;
  if (nodeType === "openapi" && (key === "baseUrl" || key === "params"))
    return true;
  // The language selector lives inside the code editor.
  if (
    key === "language" &&
    (config.code !== undefined ||
      (nodeType === "script" && config.source !== undefined))
  ) {
    return true;
  }
  if (nodeType === "script" && key === "parameters") return true;
  return false;
}

function SectionTitle(props: {
  children: string;
  icon?: Component<{ class?: string }>;
}) {
  return (
    <div class="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
      {props.icon ? <props.icon class="size-3" /> : null}
      {props.children}
    </div>
  );
}

function PortList(props: { title: string; ports: PortDefinition[] }) {
  return (
    <Show when={props.ports.length > 0}>
      <div class="mb-2">
        <div class="mb-1 text-xs text-muted-foreground">{props.title}</div>
        <ul class="flex flex-col gap-1">
          <For each={props.ports}>
            {(p) => (
              <li class="flex items-center gap-2 rounded-md bg-muted/40 px-2 py-1">
                <span
                  class="size-2 rounded-full"
                  style={{
                    "background-color": PORT_COLORS[p.type] ?? PORT_COLORS.any,
                  }}
                />
                <span class="flex-1 truncate text-xs">{p.name}</span>
                <span class="font-mono text-xs text-muted-foreground">
                  {p.type}
                </span>
              </li>
            )}
          </For>
        </ul>
      </div>
    </Show>
  );
}

/** The form for one node; takes plain props so it renders without the editor. */
export function NodeConfigForm(props: {
  nodeId: string;
  data: Q8NodeData;
  status: NodeStatus;
  description?: string;
  onClose: () => void;
  onUpdate: (patch: Partial<Q8NodeData>) => void;
  /** False when the host (the details dialog) draws its own header. */
  showHeader?: boolean;
  /** False when the host shows the test input/output itself. */
  showTest?: boolean;
}) {
  const config = (): Record<string, unknown> => props.data.config ?? {};
  const inputs = () => props.data.inputs ?? [];
  const outputs = () => props.data.outputs ?? [];
  const nodeType = () =>
    String(
      (props.data as Record<string, unknown>).nodeType ??
        props.data.type ??
        "unknown",
    );
  const color = () =>
    CATEGORY_COLORS[props.data.category] ?? CATEGORY_COLORS.plugin;
  const badge = () => STATUS_BADGES[props.status] ?? STATUS_BADGES.idle;

  const change = (key: string, value: unknown) =>
    props.onUpdate({ config: { ...config(), [key]: value } });
  const changeMany = (updates: Record<string, unknown>) =>
    props.onUpdate({ config: { ...config(), ...updates } });

  const keys = () =>
    Object.keys(config()).filter((k) => !isHidden(k, nodeType(), config()));

  return (
    <div class="flex h-full flex-col">
      <Show when={props.showHeader !== false}>
        <header class="border-b">
          <div class="h-1" style={{ "background-color": color() }} />
          <div class="flex items-start justify-between gap-2 px-4 py-3">
            <div class="min-w-0">
              <h2 class="truncate text-sm font-semibold">{props.data.label}</h2>
              <p class="font-mono text-xs text-muted-foreground">
                {nodeType()}
              </p>
              <Show when={props.description}>
                <p class="mt-1 text-xs text-muted-foreground">
                  {props.description}
                </p>
              </Show>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close configuration"
              onClick={props.onClose}
            >
              <X />
            </Button>
          </div>
          <div class="px-4 pb-3">
            <Badge variant="outline" class={cn("gap-1", badge().color)}>
              {(() => {
                const I = badge().Icon;
                return (
                  <I
                    class={cn(
                      "size-3",
                      props.status === "running" && "animate-spin",
                    )}
                  />
                );
              })()}
              {badge().label}
            </Badge>
          </div>
        </header>
      </Show>

      <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        <section>
          <SectionTitle>General</SectionTitle>
          {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- Solid labels use `for`, which the rule only recognises as `htmlFor` */}
          <label for="config-node-name" class="mb-1 block text-xs font-medium">
            Node name
          </label>
          <Input
            id="config-node-name"
            value={props.data.label}
            onValueChange={(label) => props.onUpdate({ label })}
          />
          <Hint class="mt-1">Shown on the canvas and in the run log.</Hint>
        </section>

        <Show when={keys().length > 0}>
          <section>
            <SectionTitle icon={Settings}>Configuration</SectionTitle>
            <div class="flex flex-col gap-4">
              <For each={keys()}>
                {(key) => {
                  const value = () => config()[key];
                  const smart = hasSmartField(key, nodeType());
                  const help = () => lookupField(nodeType(), key)?.hint;
                  const isSwitchRules = () =>
                    key === "rules" &&
                    nodeType() === "switch" &&
                    Array.isArray(value());
                  return (
                    <div>
                      <label
                        for={smart ? undefined : `config-${key}`}
                        class="mb-1 block text-xs font-medium"
                      >
                        {isSwitchRules() ? "Rules" : humanizeKey(key)}
                      </label>
                      <Switch
                        fallback={
                          <Input
                            id={`config-${key}`}
                            value={String(value())}
                            class="font-mono"
                            onValueChange={(v) => change(key, v)}
                          />
                        }
                      >
                        <Match when={isSwitchRules()}>
                          <SwitchRulesEditor
                            rules={value() as SwitchRule[]}
                            outputs={outputs()}
                            onChange={(rules) => change("rules", rules)}
                          />
                        </Match>
                        <Match when={smart}>
                          <SmartConfigField
                            fieldKey={key}
                            value={value()}
                            nodeType={nodeType()}
                            onChange={(v) => change(key, v)}
                            allConfig={config()}
                            onConfigChange={change}
                            onBatchConfigChange={changeMany}
                            nodeLabel={props.data.label}
                          />
                        </Match>
                        <Match
                          when={
                            typeof value() === "string" &&
                            (key === "code" || (value() as string).length > 50)
                          }
                        >
                          <Textarea
                            id={`config-${key}`}
                            value={String(value())}
                            rows={key === "code" ? 6 : 3}
                            spellcheck={false}
                            class="resize-y font-mono"
                            onInput={(e) => change(key, e.currentTarget.value)}
                          />
                        </Match>
                        <Match when={typeof value() === "number"}>
                          <Input
                            id={`config-${key}`}
                            type="number"
                            value={String(Number(value()))}
                            onValueChange={(v) => change(key, Number(v))}
                          />
                        </Match>
                        <Match when={typeof value() === "boolean"}>
                          <div class="flex items-center gap-2">
                            <ToggleSwitch
                              aria-label={humanizeKey(key)}
                              checked={Boolean(value())}
                              onCheckedChange={(checked) =>
                                change(key, checked === true)
                              }
                            />
                            <span class="text-xs text-muted-foreground">
                              {value() ? "Enabled" : "Disabled"}
                            </span>
                          </div>
                        </Match>
                        <Match
                          when={typeof value() === "object" && value() !== null}
                        >
                          <Textarea
                            id={`config-${key}`}
                            value={JSON.stringify(value(), null, 2)}
                            rows={4}
                            spellcheck={false}
                            class="resize-y font-mono"
                            onInput={(e) => {
                              try {
                                change(key, JSON.parse(e.currentTarget.value));
                              } catch {
                                // Invalid JSON while typing: keep the last good value.
                              }
                            }}
                          />
                        </Match>
                      </Switch>
                      <Show when={!smart && help()}>
                        <Hint class="mt-1">{help()}</Hint>
                      </Show>
                      <Show
                        when={
                          nodeType() === "webhook-trigger" &&
                          key === "authType" &&
                          value() === "hmac-sha256-replay"
                        }
                      >
                        <p class="mt-1 text-xs leading-snug text-muted-foreground">
                          Send{" "}
                          <code class="rounded bg-muted px-1">
                            X-Q8-Timestamp
                          </code>
                          ,{" "}
                          <code class="rounded bg-muted px-1">X-Q8-Nonce</code>,
                          and{" "}
                          <code class="rounded bg-muted px-1">
                            X-Q8-Signature
                          </code>
                          . Sign{" "}
                          <code class="rounded bg-muted px-1">
                            timestamp + newline + nonce + newline + raw body
                          </code>{" "}
                          with HMAC-SHA256. Timestamps are valid within ±5
                          minutes.
                        </p>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </section>
        </Show>

        <Show when={props.showTest !== false}>
          <section>
            <SectionTitle>Test</SectionTitle>
            <NodeTestPanel nodeType={nodeType()} config={config()} />
          </section>
        </Show>

        <Show when={inputs().length > 0 || outputs().length > 0}>
          <section>
            <SectionTitle>Ports</SectionTitle>
            <PortList title="Inputs" ports={inputs()} />
            <PortList title="Outputs" ports={outputs()} />
          </section>
        </Show>
      </div>

      <footer class="border-t px-4 py-2 font-mono text-xs text-muted-foreground">
        ID: {props.nodeId}
      </footer>
    </div>
  );
}

/** Upstream nodes (canvas id and label) feeding `nodeId`, for the Input column. */
function upstreamNodes(
  nodeId: string,
  nodes: readonly { id: string; data: unknown }[],
  edges: readonly { source: string; target: string }[],
): { id: string; label: string }[] {
  const names = new Map(
    nodes.map((n) => [
      n.id,
      String((n.data as { label?: string }).label ?? n.id),
    ]),
  );
  return edges
    .filter((e) => e.target === nodeId)
    .flatMap((e) => {
      const label = names.get(e.source);
      return label === undefined ? [] : [{ id: e.source, label }];
    });
}

/** The Input's fields: click to insert `{path}` into the template, or drag it in. */
function InputFields(props: {
  paths: readonly TemplatePath[];
  onInsert: (path: string) => void;
}) {
  return (
    <Show when={props.paths.length > 0}>
      <div class="mt-3 flex flex-col gap-1">
        <span class="text-xs font-medium text-muted-foreground">
          Fields (click to insert)
        </span>
        <ul class="flex max-h-60 flex-col overflow-y-auto">
          <For each={props.paths.slice(0, 200)}>
            {(p) => (
              <li>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  draggable="true"
                  aria-label={`Insert ${p.path}`}
                  class="h-auto w-full justify-between gap-2 py-1 font-mono"
                  onDragStart={(e: DragEvent) =>
                    e.dataTransfer?.setData("text/plain", `{${p.path}}`)
                  }
                  onClick={() => props.onInsert(p.path)}
                >
                  <span class="truncate">{p.path}</span>
                  <span class="truncate text-muted-foreground">
                    {p.preview || p.type}
                  </span>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </div>
    </Show>
  );
}

/** Says where the Input sample comes from. */
function sampleCaption(
  sample: { source: "run" | "history"; nodeId: string } | null,
  upstream: readonly { id: string; label: string }[],
): string {
  if (!sample) return "Generated sample; edit it to try the step.";
  const label =
    upstream.find((u) => u.id === sample.nodeId)?.label ?? "upstream";
  return `${sample.source === "run" ? "Run" : "Last run"} of ${label} (secrets redacted, may be truncated). Edit it to try other data.`;
}

function ColumnTitle(props: { children: string }) {
  return (
    <h3 class="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
      {props.children}
    </h3>
  );
}

/** Node details: a centred dialog with INPUT | PARAMETERS | OUTPUT, opened by double-click, Enter or a click on the selected node. */
export function ConfigPanel() {
  const editor = useEditor();
  const { engine } = useEngine();
  const { definitions } = useNodeDefinitions();
  return (
    <Show
      when={editor.meta.configOpen ? editor.meta.selectedNodeId : null}
      keyed
    >
      {(nodeId) => (
        <Show
          when={editor.nodes.find((n) => n.id === nodeId) as Q8Node | undefined}
          keyed
        >
          {(node) => {
            const nodeType = () =>
              String(
                (node.data as Record<string, unknown>).nodeType ??
                  node.data.type ??
                  "unknown",
              );
            const upstream = () =>
              upstreamNodes(nodeId, editor.nodes, editor.edges);
            const flowId = () => editor.meta.flowId ?? "";
            const pastRuns = useExecutions(flowId);
            // Real data first: a run in the editor, then the newest stored run.
            const realSample = createMemo(() =>
              pickUpstreamSample(
                upstream().map((u) => u.id),
                engine.state.nodeRuns,
                pastRuns.data?.executions ?? [],
                flowId(),
              ),
            );
            const test = createNodeTest({
              upstreamSample: () => realSample()?.value,
              get nodeType() {
                return nodeType();
              },
              get config() {
                const current = editor.nodes.find((n) => n.id === nodeId);
                return ((current?.data as Partial<Q8NodeData> | undefined)
                  ?.config ?? {}) as Record<string, unknown>;
              },
            });
            const status = () => editor.meta.nodeStatus[nodeId] ?? "idle";
            const badge = () => STATUS_BADGES[status()] ?? STATUS_BADGES.idle;
            const color = () =>
              CATEGORY_COLORS[node.data.category] ?? CATEGORY_COLORS.plugin;
            // The Input sample as the template editors see it.
            const samplePaths = createMemo(() => {
              try {
                return extractPaths(JSON.parse(test.inputText()));
              } catch {
                return [];
              }
            });
            const inputSample = createInputSample(samplePaths);
            return (
              <InputSampleContext value={inputSample}>
                <Dialog
                  open
                  onOpenChange={(open: boolean) => {
                    if (!open) editor.closeConfig();
                  }}
                >
                  <DialogContent
                    showCloseButton={false}
                    aria-label="Node configuration"
                    class="flex h-5/6 max-h-200 flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl"
                  >
                    <div
                      class="h-1 shrink-0"
                      style={{ "background-color": color() }}
                    />
                    <header class="flex shrink-0 items-center gap-3 border-b px-4 py-3">
                      <div class="min-w-0 flex-1">
                        <DialogTitle class="truncate text-base font-semibold">
                          {node.data.label}
                        </DialogTitle>
                        <DialogDescription class="font-mono text-xs">
                          {nodeType()}
                        </DialogDescription>
                      </div>
                      <Badge
                        variant="outline"
                        class={cn("gap-1", badge().color)}
                      >
                        {(() => {
                          const I = badge().Icon;
                          return (
                            <I
                              class={cn(
                                "size-3",
                                status() === "running" && "animate-spin",
                              )}
                            />
                          );
                        })()}
                        {badge().label}
                      </Badge>
                      <Button type="button" onClick={test.run}>
                        <Play /> Execute step
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Close configuration"
                        onClick={editor.closeConfig}
                      >
                        <X />
                      </Button>
                    </header>
                    <div class="grid min-h-0 flex-1 grid-cols-1 divide-y overflow-y-auto lg:grid-cols-4 lg:divide-x lg:divide-y-0 lg:overflow-hidden">
                      <section class="min-h-0 p-4 lg:overflow-y-auto">
                        <ColumnTitle>Input</ColumnTitle>
                        <p class="mb-3 text-xs text-muted-foreground">
                          {upstream().length > 0
                            ? `From ${upstream()
                                .map((u) => u.label)
                                .join(", ")}. `
                            : "This node has no upstream node. "}
                          {sampleCaption(realSample(), upstream())}
                        </p>
                        <NodeTestInput test={test} rows={14} />
                        <Show when={nodeType() === "function"}>
                          <InputFields
                            paths={samplePaths()}
                            onInsert={inputSample.insert}
                          />
                        </Show>
                      </section>
                      <section class="min-h-0 lg:col-span-2 lg:overflow-hidden">
                        <div class="h-full">
                          <NodeConfigForm
                            nodeId={nodeId}
                            data={node.data}
                            status={status()}
                            description={
                              findNodeDefinitionIn(
                                String(node.data.type ?? ""),
                                definitions(),
                              )?.description
                            }
                            showHeader={false}
                            showTest={false}
                            onClose={editor.closeConfig}
                            onUpdate={(patch) =>
                              editor.updateNodeData(nodeId, patch)
                            }
                          />
                        </div>
                      </section>
                      <section class="min-h-0 p-4 lg:overflow-y-auto">
                        <ColumnTitle>Output</ColumnTitle>
                        <NodeTestOutput
                          test={test}
                          empty="Execute the step to see its output here."
                        />
                      </section>
                    </div>
                  </DialogContent>
                </Dialog>
              </InputSampleContext>
            );
          }}
        </Show>
      )}
    </Show>
  );
}
