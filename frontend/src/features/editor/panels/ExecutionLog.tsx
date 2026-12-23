import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Clock3,
  Globe,
  LoaderCircle,
  MessageSquare,
  Play,
  SkipForward,
  Trash2,
  XCircle,
  Zap,
} from "@lucide/solid";
import type { Component } from "solid-js";
import { For, Show, createEffect, createSignal } from "solid-js";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { type NodeRun, formatDuration, parseNodeLogs } from "~/lib/runLog";
import { cn } from "~/lib/utils";
import { useExecutions } from "~/queries/hooks";
import { useEditor } from "~/state/editor";
import {
  type EngineEvent,
  type EngineLogEntry,
  type NodeInfo,
  useEngine,
} from "~/state/engine";
import { logPanel } from "~/state/logPanel";
import type { NodeStatus } from "~/types/flow";

type ResolveFn = (id: string) => NodeInfo | undefined;

interface EventDisplay {
  icon: Component<{ class?: string }>;
  color: string;
  label: string;
  detail: (event: EngineEvent, resolve: ResolveFn) => string;
}

/** Payload data carried by an event, if any. */
function getEventPayload(event: EngineEvent): unknown | undefined {
  if (event.type === "node_completed" && event.output != null)
    return event.output;
  if (event.type === "message_sent" && event.payload != null)
    return event.payload;
  return undefined;
}

/** Compact single-line preview of a JSON value (max ~120 chars). */
function formatPreview(value: unknown): string {
  if (value == null) return "";
  try {
    const s = JSON.stringify(value);
    return s.length > 120 ? `${s.substring(0, 117)}...` : s;
  } catch {
    return String(value);
  }
}

const shortId = (id: string | undefined) => id?.substring(0, 8) ?? "?";
const nodeName = (e: EngineEvent, resolve: ResolveFn) => {
  const info = e.node_id ? resolve(e.node_id) : undefined;
  return info ? `"${info.label}"` : `Node ${shortId(e.node_id)}`;
};

const EVENT_CONFIG: Record<string, EventDisplay> = {
  routes_registered: {
    icon: Globe,
    color: "text-cat-logic",
    label: "ROUTES",
    detail: (e) => {
      const routes = (e as unknown as Record<string, unknown>).routes as
        | string
        | undefined;
      return routes
        ? `Registered endpoints:\n${routes}`
        : "No routes registered";
    },
  },
  flow_started: {
    icon: Play,
    color: "text-info",
    label: "FLOW START",
    detail: () => "Flow execution started",
  },
  flow_completed: {
    icon: CheckCircle2,
    color: "text-success",
    label: "FLOW DONE",
    detail: (e) =>
      `Flow completed successfully${e.duration_ms != null ? ` in ${e.duration_ms}ms` : ""}`,
  },
  flow_error: {
    icon: XCircle,
    color: "text-error",
    label: "FLOW ERROR",
    detail: (e) => `Flow failed: ${e.error ?? "Unknown error"}`,
  },
  flow_stopped: {
    icon: XCircle,
    color: "text-warning",
    label: "FLOW STOPPED",
    detail: (e) =>
      `Flow stopped${e.duration_ms != null ? ` after ${e.duration_ms}ms` : ""}`,
  },
  flow_queued: {
    icon: Play,
    color: "text-warning",
    label: "FLOW QUEUED",
    detail: (e) => `Queued job ${e.trace_id ?? "?"}`,
  },
  flow_queue_stopped: {
    icon: XCircle,
    color: "text-warning",
    label: "QUEUE STOPPED",
    detail: () => "Queued flow jobs stopped",
  },
  node_waiting_external: {
    icon: Clock3,
    color: "text-warning",
    label: "EXTERNAL WAIT",
    detail: (e, resolve) =>
      `${nodeName(e, resolve)} is waiting for an external task`,
  },
  node_external_resolved: {
    icon: CheckCircle2,
    color: "text-success",
    label: "EXTERNAL RESUMED",
    detail: (e, resolve) => `${nodeName(e, resolve)} resolved; flow resumed`,
  },
  node_started: {
    icon: Zap,
    color: "text-cat-data",
    label: "NODE START",
    detail: (e, resolve) => {
      const info = e.node_id ? resolve(e.node_id) : undefined;
      return info
        ? `Executing "${info.label}" (${info.nodeType})`
        : `Executing node ${shortId(e.node_id)}`;
    },
  },
  node_completed: {
    icon: CheckCircle2,
    color: "text-success",
    label: "NODE DONE",
    detail: (e, resolve) => {
      const dur =
        e.duration_us != null
          ? ` - ${(e.duration_us / 1000).toFixed(1)}ms`
          : "";
      return `${nodeName(e, resolve)} completed${dur}`;
    },
  },
  node_skipped: {
    icon: SkipForward,
    color: "text-muted-foreground",
    label: "SKIPPED",
    detail: (e, resolve) => {
      const info = e.node_id ? resolve(e.node_id) : undefined;
      return info
        ? `"${info.label}" skipped (inactive branch)`
        : `Node ${shortId(e.node_id)} skipped`;
    },
  },
  node_error: {
    icon: XCircle,
    color: "text-error",
    label: "NODE ERROR",
    detail: (e, resolve) =>
      `${nodeName(e, resolve)} failed: ${e.error ?? "Unknown error"}`,
  },
  message_sent: {
    icon: ArrowRight,
    color: "text-muted-foreground",
    label: "MSG SENT",
    detail: (e, resolve) => {
      const from = e.from_node ? resolve(e.from_node) : undefined;
      const to = e.to_node ? resolve(e.to_node) : undefined;
      return `${from?.label ?? shortId(e.from_node)} → ${to?.label ?? shortId(e.to_node)}`;
    },
  },
  stream_chunk: {
    icon: MessageSquare,
    color: "text-cat-logic",
    label: "STREAM",
    detail: (e, resolve) => {
      const info = e.node_id ? resolve(e.node_id) : undefined;
      if (e.done)
        return info
          ? `"${info.label}" finished streaming`
          : "Streaming finished";
      return info ? `"${info.label}" streaming...` : "Streaming...";
    },
  },
};

const DEFAULT_EVENT: EventDisplay = {
  icon: AlertTriangle,
  color: "text-muted-foreground",
  label: "EVENT",
  detail: (e) => e.type,
};

/** One log row; expandable when it carries payload data. */
function LogEntry(props: { entry: EngineLogEntry; resolve: ResolveFn }) {
  const [open, setOpen] = createSignal(false);
  const cfg = () => EVENT_CONFIG[props.entry.event.type] ?? DEFAULT_EVENT;
  const payload = () => getEventPayload(props.entry.event);
  const hasPayload = () => payload() != null;
  const time = () =>
    props.entry.timestamp.toLocaleTimeString("en-US", {
      hour12: false,
      fractionalSecondDigits: 3,
    });
  const toggle = () => setOpen(!open());

  return (
    <div class="border-b border-border/50 font-mono text-xs">
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- the role is "button" with tabindex and key handling whenever a payload makes the row interactive */}
      <div
        class={cn(
          "flex items-start gap-2 px-3 py-1 hover:bg-muted/50",
          hasPayload() && "cursor-pointer",
        )}
        role={hasPayload() ? "button" : undefined}
        tabindex={hasPayload() ? 0 : undefined}
        aria-expanded={hasPayload() ? (open() ? "true" : "false") : undefined}
        onClick={() => hasPayload() && toggle()}
        onKeyDown={(e) => {
          if (hasPayload() && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <span class="shrink-0 text-muted-foreground">{time()}</span>
        <Show
          when={hasPayload()}
          fallback={(() => {
            const I = cfg().icon;
            return <I class={cn("mt-0.5 size-3 shrink-0", cfg().color)} />;
          })()}
        >
          <span class="mt-0.5 shrink-0 text-muted-foreground">
            {open() ? (
              <ChevronDown class="size-3" />
            ) : (
              <ChevronRight class="size-3" />
            )}
          </span>
        </Show>
        <span class={cn("w-28 shrink-0 font-semibold", cfg().color)}>
          {cfg().label}
        </span>
        <span class="min-w-0 flex-1 whitespace-pre-wrap break-words">
          {cfg().detail(props.entry.event, props.resolve)}
        </span>
        <Show when={hasPayload() && !open()}>
          <span class="max-w-2/5 shrink-0 truncate text-muted-foreground">
            {formatPreview(payload())}
          </span>
        </Show>
      </div>
      <Show when={hasPayload() && open()}>
        <pre class="mx-3 mb-2 max-h-48 overflow-auto rounded-md bg-muted/50 p-2">
          {JSON.stringify(payload(), null, 2)}
        </pre>
      </Show>
    </div>
  );
}

const STATUS_COLOR: Record<string, string> = {
  completed: "text-success",
  running: "text-info",
  error: "text-error",
  interrupted: "text-error",
  stopped: "text-warning",
};

const NODE_STATUS_VIEW: Record<
  NodeStatus,
  { text: string; color: string; icon: Component<{ class?: string }> }
> = {
  idle: { text: "Not run", color: "text-muted-foreground", icon: Circle },
  running: { text: "Running", color: "text-info", icon: LoaderCircle },
  waiting_external: {
    text: "Waiting",
    color: "text-warning",
    icon: Clock3,
  },
  success: { text: "Done", color: "text-success", icon: CheckCircle2 },
  error: { text: "Error", color: "text-error", icon: XCircle },
  disabled: {
    text: "Skipped",
    color: "text-muted-foreground",
    icon: SkipForward,
  },
};

const EVENTS = "events";

/** Detail of one node's result in the run on show. */
function NodeDetail(props: { run: NodeRun; label: string; type?: string }) {
  const { engine } = useEngine();
  const view = () => NODE_STATUS_VIEW[props.run.status];
  const hasOutput = () => props.run.output != null;
  const replay = () => engine.state.replay;
  return (
    <div class="space-y-3 p-3 text-xs" data-testid="node-run-detail">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 class="text-sm font-semibold">{props.label}</h3>
        <span class={cn("flex items-center gap-1 font-semibold", view().color)}>
          {(() => {
            const I = view().icon;
            return <I class="size-3" />;
          })()}
          {view().text}
        </span>
        <Show when={props.run.durationUs !== undefined}>
          <span class="text-muted-foreground">
            {formatDuration(props.run.durationUs)}
          </span>
        </Show>
        <Show when={props.type}>
          <span class="font-mono text-muted-foreground">{props.type}</span>
        </Show>
      </div>
      <Show when={props.run.error}>
        {(error) => (
          <section aria-label="Error">
            <h4 class="mb-1 font-semibold uppercase text-error">Error</h4>
            <pre class="max-h-48 overflow-auto rounded-md bg-error/10 p-2 whitespace-pre-wrap break-words text-error">
              {error()}
            </pre>
          </section>
        )}
      </Show>
      <section aria-label="Output">
        <h4 class="mb-1 font-semibold uppercase text-muted-foreground">
          Output
        </h4>
        <Show
          when={hasOutput()}
          fallback={
            <p class="text-muted-foreground">
              {replay()?.outputsDropped
                ? "This run's log was too large to keep output previews."
                : props.run.status === "success"
                  ? "No output preview for this node."
                  : "This node has no output."}
            </p>
          }
        >
          <pre class="max-h-64 overflow-auto rounded-md bg-muted/50 p-2 font-mono">
            {JSON.stringify(props.run.output, null, 2)}
          </pre>
          <p class="mt-1 text-muted-foreground">
            Preview of the first output message; large payloads are shortened.
          </p>
        </Show>
      </section>
    </div>
  );
}

/**
 * Run output: nodes of the run on the left (live, or a past run put on the
 * canvas), the picked node's result on the right. "All events" keeps the raw
 * engine log, including flow-level events no node owns.
 */
export function RunOutput(props: { resolve: ResolveFn }) {
  const { engine } = useEngine();
  const editor = useEditor();
  const [picked, setPicked] = createSignal<string | null>(null);
  let eventsScroller: HTMLDivElement | undefined;

  const runs = () => engine.state.nodeRuns;
  const info = (run: NodeRun) => props.resolve(run.engineId);
  /** The picked row; with none picked, the first failed node, else the log. */
  const selected = (): string => {
    const wanted = picked();
    if (wanted === EVENTS) return EVENTS;
    if (wanted && runs().some((r) => r.canvasId === wanted)) return wanted;
    return runs().find((r) => r.status === "error")?.canvasId ?? EVENTS;
  };
  const selectedRun = () => runs().find((r) => r.canvasId === selected());

  // Selecting a node on the canvas shows its result here.
  createEffect(
    () => editor.meta.selectedNodeId,
    (id) => {
      if (id && runs().some((r) => r.canvasId === id)) setPicked(id);
    },
  );
  // A new run starts from the default pick.
  createEffect(
    () => engine.state.running,
    (running) => {
      if (running) setPicked(null);
    },
  );
  // Follow the newest event while the raw log is on show.
  createEffect(
    () => engine.liveLogs().length,
    () => {
      if (eventsScroller && selected() === EVENTS)
        eventsScroller.scrollTop = eventsScroller.scrollHeight;
    },
  );

  const replay = () => engine.state.replay;

  return (
    <div class="flex h-full flex-col">
      <Show when={replay()}>
        {(r) => (
          <div
            class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/50 px-3 py-1.5 text-xs"
            data-testid="replay-banner"
          >
            <span class="font-semibold">Past run</span>
            <span
              class={cn("font-semibold uppercase", STATUS_COLOR[r().status])}
            >
              {r().status}
            </span>
            <span class="text-muted-foreground">
              {new Date(r().startedAt).toLocaleString()}
            </span>
            <Show when={r().durationMs != null}>
              <span class="text-muted-foreground">{r().durationMs} ms</span>
            </Show>
            <Show when={r().partial}>
              <span class="text-warning">
                Partial: some run data was not recorded.
              </span>
            </Show>
            <Show when={r().unplaced > 0}>
              <span class="text-muted-foreground">
                {r().unplaced} logged node{r().unplaced === 1 ? "" : "s"} no
                longer on the canvas.
              </span>
            </Show>
            <div class="flex-1" />
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={engine.clearReplay}
            >
              Back to live
            </Button>
          </div>
        )}
      </Show>
      <div class="grid min-h-0 flex-1 grid-cols-[16rem_1fr]">
        <ul
          class="min-h-0 overflow-y-auto border-r"
          aria-label="Nodes in this run"
        >
          <Show when={!replay()}>
            <li>
              <button
                type="button"
                class={cn(
                  "flex w-full items-center gap-2 border-b border-border/50 px-3 py-1.5 text-left text-xs hover:bg-muted/50",
                  selected() === EVENTS && "bg-muted",
                )}
                aria-current={selected() === EVENTS ? "true" : undefined}
                onClick={() => setPicked(EVENTS)}
              >
                <MessageSquare class="size-3 shrink-0 text-muted-foreground" />
                <span class="flex-1 font-medium">All events</span>
                <Show when={engine.liveLogs().length > 0}>
                  <Badge variant="secondary">{engine.liveLogs().length}</Badge>
                </Show>
              </button>
            </li>
          </Show>
          <For each={runs()}>
            {(run) => {
              const view = () => NODE_STATUS_VIEW[run.status];
              return (
                <li>
                  <button
                    type="button"
                    class={cn(
                      "flex w-full items-center gap-2 border-b border-border/50 px-3 py-1.5 text-left text-xs hover:bg-muted/50",
                      selected() === run.canvasId && "bg-muted",
                    )}
                    aria-current={
                      selected() === run.canvasId ? "true" : undefined
                    }
                    onClick={() => setPicked(run.canvasId)}
                  >
                    {(() => {
                      const I = view().icon;
                      return (
                        <I
                          class={cn(
                            "size-3 shrink-0",
                            view().color,
                            run.status === "running" && "animate-spin",
                          )}
                          aria-label={view().text}
                        />
                      );
                    })()}
                    <span class="min-w-0 flex-1 truncate font-medium">
                      {info(run)?.label ?? `Node ${shortId(run.engineId)}`}
                    </span>
                    <Show when={run.durationUs !== undefined}>
                      <span class="shrink-0 text-muted-foreground">
                        {formatDuration(run.durationUs)}
                      </span>
                    </Show>
                  </button>
                </li>
              );
            }}
          </For>
        </ul>
        <div
          ref={(el) => {
            eventsScroller = el;
          }}
          class="min-h-0 overflow-y-auto"
        >
          <Show
            when={selectedRun()}
            fallback={
              <Show
                when={engine.liveLogs().length > 0}
                fallback={
                  <p class="px-4 py-6 text-center text-xs text-muted-foreground">
                    Nothing has run yet. Press <strong>Run</strong> to start the
                    flow and watch each node here.
                  </p>
                }
              >
                <For each={engine.liveLogs()}>
                  {(entry) => (
                    <LogEntry entry={entry} resolve={props.resolve} />
                  )}
                </For>
              </Show>
            }
          >
            {(run) => (
              <NodeDetail
                run={run()}
                label={info(run())?.label ?? `Node ${shortId(run().engineId)}`}
                type={info(run())?.nodeType}
              />
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}

const MIN_HEIGHT = 80;
const DEFAULT_HEIGHT = 224;
const MAX_HEIGHT = 600;

/** Bottom output panel: live run log and persisted run history. */
export function ExecutionLog() {
  const { engine } = useEngine();
  const editor = useEditor();
  const { expanded, setExpanded, tab, setTab } = logPanel;
  const [height, setHeight] = createSignal(DEFAULT_HEIGHT);

  const history = useExecutions(() => editor.meta.flowId ?? "");
  const executions = () =>
    history.status === "success" ? history.data.executions : [];
  const resolve: ResolveFn = (uuid) => engine.resolveNode(uuid);
  // A terminal saved record clears a busy UI whose terminal frame was missed.
  createEffect(
    () => (history.status === "success" ? history.data.executions : null),
    (rows) => {
      if (rows) engine.reconcileExecutionHistory(rows);
    },
  );

  const startResize = (e: MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = height();
    const onMove = (ev: MouseEvent) => {
      // Dragging up grows the panel.
      setHeight(
        Math.min(
          MAX_HEIGHT,
          Math.max(MIN_HEIGHT, startHeight + (startY - ev.clientY)),
        ),
      );
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

  return (
    <section class="border-t bg-card" aria-label="Execution output">
      <Show when={expanded()}>
        {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- pointer-only drag handle; the panel is also toggled by a keyboard-reachable button */}
        <div
          class="h-1 cursor-row-resize bg-border/50 hover:bg-primary/50"
          title="Drag to resize"
          onMouseDown={startResize}
        />
      </Show>
      <div class="flex items-center gap-2 px-3 py-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={expanded() ? "Collapse output" : "Expand output"}
          aria-expanded={expanded() ? "true" : "false"}
          onClick={() => setExpanded(!expanded())}
        >
          {expanded() ? <ChevronDown /> : <ChevronUp />}
        </Button>
        <Tabs
          value={tab()}
          onValueChange={(v) => setTab(v === "history" ? "history" : "live")}
        >
          <TabsList variant="line">
            <TabsTrigger value="live" onClick={() => setExpanded(true)}>
              Run output
              <Show when={engine.liveLogs().length > 0}>
                <Badge variant="secondary" class="ml-1">
                  {engine.liveLogs().length}
                </Badge>
              </Show>
            </TabsTrigger>
            <TabsTrigger value="history" onClick={() => setExpanded(true)}>
              Past runs
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div class="flex-1" />
        <Show when={tab() === "live" && engine.liveLogs().length > 0}>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={engine.clearLogs}
            title="Clear output"
          >
            <Trash2 /> Clear
          </Button>
        </Show>
      </div>
      <Show when={expanded()}>
        <div style={{ height: `${height()}px` }}>
          <Show when={tab() === "live"}>
            <RunOutput resolve={resolve} />
          </Show>
          <Show when={tab() === "history"}>
            <div class="h-full overflow-y-auto">
              <Show
                when={executions().length > 0}
                fallback={
                  <p
                    role={history.status === "error" ? "alert" : "status"}
                    class="px-4 py-6 text-center text-xs text-muted-foreground"
                  >
                    {history.status === "error"
                      ? "Could not load past runs."
                      : "No runs recorded for this flow yet."}
                  </p>
                }
              >
                <ul>
                  <For each={executions()}>
                    {(run) => {
                      const hasLog = () =>
                        parseNodeLogs(run.node_logs) !== null;
                      const shown = () =>
                        engine.state.replay?.executionId === run.id;
                      return (
                        <li
                          class={cn(
                            "flex items-center gap-3 border-b border-border/50 px-3 py-1.5 text-xs",
                            shown() && "bg-muted",
                          )}
                        >
                          <span
                            class={cn(
                              "w-24 shrink-0 font-semibold uppercase",
                              STATUS_COLOR[run.status],
                            )}
                          >
                            {run.status}
                          </span>
                          <span class="shrink-0 text-muted-foreground">
                            {new Date(run.started_at).toLocaleString()}
                          </span>
                          <Show when={run.duration_ms != null}>
                            <span class="shrink-0 text-muted-foreground">
                              {run.duration_ms}ms
                            </span>
                          </Show>
                          <span class="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                            {run.error ?? run.trace_id}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={!hasLog() || engine.state.running}
                            title={
                              !hasLog()
                                ? "No per-node log was recorded for this run"
                                : engine.state.running
                                  ? "Wait for the current run to finish"
                                  : "Show this run on the canvas"
                            }
                            onClick={() => {
                              if (engine.showRun(run)) setTab("live");
                            }}
                          >
                            {shown() ? "Shown on canvas" : "Show on canvas"}
                          </Button>
                        </li>
                      );
                    }}
                  </For>
                </ul>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </section>
  );
}
