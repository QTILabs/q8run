import { type QueryClient, useQueryClient } from "@tanstack/solid-query";
import {
  type Accessor,
  type ParentProps,
  createContext,
  createEffect,
  createSignal,
  createStore,
  useContext,
} from "solid-js";
import { type NodeRun, nodeStatusFromLog, parseNodeLogs } from "~/lib/runLog";
import type {
  EngineEvent,
  ExecutionRecord,
  FlowPresenceUser,
} from "~/lib/schemas";
import { uuidV5 } from "~/lib/uuidV5";
import { parseEngineEvent, parseFlowPresenceEvent } from "~/lib/validation";
import { qk } from "~/queries/keys";
import type { NodeStatus } from "~/types/flow";
import { useAuth } from "./auth";
import { useEditor } from "./editor";

export type { EngineEvent } from "~/lib/schemas";

export interface EngineLogEntry {
  id: number;
  timestamp: Date;
  event: EngineEvent;
}

/** Info about a canvas node, resolved for log display. */
export interface NodeInfo {
  canvasId: string;
  label: string;
  nodeType: string;
}

type NodeMap = Record<string, string>;

/** A past run shown on the canvas and in the output panel. */
export interface ReplayInfo {
  executionId: string;
  status: string;
  startedAt: string;
  durationMs: number | null;
  error: string | null;
  /** Events of an overlapping run of the same flow may be missing. */
  partial: boolean;
  /** The log was too large to keep the output previews. */
  outputsDropped: boolean;
  /** Logged nodes that are no longer on the canvas. */
  unplaced: number;
}

/** Finished-run statuses stay visible this long before nodes go idle. */
export const STATUS_RESET_MS = 4000;
const MAX_LOG_ENTRIES = 200;

export interface EngineDeps {
  setNodeStatus: (canvasId: string, status: NodeStatus) => void;
  resetAllNodeStatus: () => void;
  /** Canvas nodes, to give engine UUIDs readable names in the log. */
  canvasNodes: () => { id: string; label: string; type: string }[];
  /** The open flow. The server derives each node's engine id from it. */
  flowId: () => string | null;
  /** Called for every logged event (flow list / history cache upkeep). */
  onEvent?: (event: EngineEvent) => void;
}

const FLOW_END_EVENTS = [
  "flow_completed",
  "flow_error",
  "flow_stopped",
  "flow_queue_stopped",
];

/** Maps an engine event to the status badge its node should show. */
function statusFor(type: string): NodeStatus | null {
  switch (type) {
    case "node_started":
      return "running";
    case "node_completed":
    case "node_external_resolved":
      return "success";
    case "node_waiting_external":
      return "waiting_external";
    case "node_skipped":
      return "disabled";
    case "node_error":
      return "error";
    default:
      return null;
  }
}

/**
 * Engine event log and run state. Pure client state: the socket lives in
 * `createEngineSocket`, so this can be driven directly in tests.
 */
export function createEngineState(deps: EngineDeps) {
  const [state, setState] = createStore({
    connected: false,
    running: false,
    logs: [] as EngineLogEntry[],
    /** Accumulated streaming text by engine node id. */
    streamingNodes: {} as Record<string, string>,
    /** Editors per flow, from presence frames. */
    presence: {} as Record<string, FlowPresenceUser[]>,
    /** Messages the last run sent along each connection, `source>target` canvas ids. */
    edgeItems: {} as Record<string, number>,
    /** What each node did in the current run (or the past run on show), in order. */
    nodeRuns: [] as NodeRun[],
    /** Set while a past run is on the canvas instead of the live one. */
    replay: null as ReplayInfo | null,
  });

  // Bookkeeping that must read its own writes immediately is kept in plain
  // variables; the store mirrors it for display.
  let logCounter = 0;
  let logs: EngineLogEntry[] = [];
  let streaming: Record<string, string> = {};
  /** Engine id → canvas id from the last start response (a supplement). */
  let startedMap: NodeMap = {};
  /** Node events that arrived before any mapping could place them. */
  let pendingNodeEvents: EngineEvent[] = [];
  let resetTimer: ReturnType<typeof setTimeout> | null = null;
  /** Trace of the last `flow_started`: a resumed run (after an external wait) reuses it. */
  let lastTrace: string | null = null;

  // The server gives each canvas node the engine id `uuid_v5(flow id, canvas
  // id)` (`canvas_to_flow`), so the mapping needs no start response: it holds
  // for a deployed flow loaded from scratch and follows every canvas edit.
  let derived: { key: string; map: Map<string, NodeInfo> } = {
    key: "",
    map: new Map(),
  };
  const derivedNodes = () => {
    const flowId = deps.flowId();
    const nodes = deps.canvasNodes();
    const key = `${flowId}|${nodes.map((n) => `${n.id}:${n.label}:${n.type}`).join("|")}`;
    if (derived.key !== key) {
      const map = new Map<string, NodeInfo>();
      for (const node of nodes) {
        const engineId = flowId ? uuidV5(node.id, flowId) : null;
        if (engineId) {
          map.set(engineId, {
            canvasId: node.id,
            label: node.label,
            nodeType: node.type,
          });
        }
      }
      derived = { key, map };
    }
    return derived.map;
  };

  /** Canvas node for an engine node id, for status badges and log names. */
  const resolveNode = (engineId: string): NodeInfo | undefined => {
    const known = derivedNodes().get(engineId);
    if (known) return known;
    const canvasId = startedMap[engineId];
    const node = canvasId
      ? deps.canvasNodes().find((n) => n.id === canvasId)
      : undefined;
    return node
      ? { canvasId: node.id, label: node.label, nodeType: node.type }
      : undefined;
  };

  const applyNodeEvent = (event: EngineEvent): boolean => {
    if (!event.node_id) return true;
    const node = resolveNode(event.node_id);
    if (!node) return false;
    const status = statusFor(event.type);
    if (status) deps.setNodeStatus(node.canvasId, status);
    recordNodeRun(node.canvasId, event, status);
    return true;
  };

  /** Keeps the per-node result the output panel lists. */
  const recordNodeRun = (
    canvasId: string,
    event: EngineEvent,
    status: NodeStatus | null,
  ) => {
    if (!status || !event.node_id) return;
    const engineId = event.node_id;
    setState((s) => {
      let run = s.nodeRuns.find((r) => r.canvasId === canvasId);
      if (!run) {
        run = { canvasId, engineId, status };
        s.nodeRuns.push(run);
      }
      run.status = status;
      if (event.type === "node_completed") {
        run.durationUs = event.duration_us;
        run.output = event.output ?? undefined;
      } else if (event.type === "node_error") {
        run.error = event.error ?? "Unknown error";
      }
    });
  };

  /** Records the start response's mapping; replays events that waited for it. */
  const setNodeMap = (forwardMap: Record<string, string>) => {
    startedMap = {};
    for (const [canvasId, uuid] of Object.entries(forwardMap)) {
      startedMap[uuid] = canvasId;
    }
    const queued = pendingNodeEvents;
    pendingNodeEvents = [];
    for (const evt of queued) {
      if (!applyNodeEvent(evt)) pendingNodeEvents.push(evt);
    }
  };

  const addLog = (event: EngineEvent) => {
    // Stream chunks accumulate per node instead of creating a log row each.
    if (event.type === "stream_chunk") {
      const nodeId = event.node_id;
      if (nodeId) {
        if (event.done) {
          const { [nodeId]: _done, ...rest } = streaming;
          streaming = rest;
        } else if (event.chunk) {
          streaming = {
            ...streaming,
            [nodeId]: (streaming[nodeId] ?? "") + event.chunk,
          };
          const node = resolveNode(nodeId);
          if (node) deps.setNodeStatus(node.canvasId, "running");
        }
        const next = streaming;
        setState((s) => {
          s.streamingNodes = next;
        });
      }
      return;
    }

    logCounter++;
    const entry: EngineLogEntry = {
      id: logCounter,
      timestamp: new Date(),
      event,
    };
    logs = [...logs, entry].slice(-MAX_LOG_ENTRIES);
    const nextLogs = logs;
    setState((s) => {
      s.logs = nextLogs;
    });

    if (event.type === "message_sent" && event.from_node && event.to_node) {
      const from = resolveNode(event.from_node);
      const to = resolveNode(event.to_node);
      if (from && to) {
        const key = `${from.canvasId}>${to.canvasId}`;
        setState((s) => {
          s.edgeItems[key] = (s.edgeItems[key] ?? 0) + 1;
        });
      }
    }

    if (event.type === "flow_started") {
      // A run that waited on something external resumes under the same trace.
      // It carries on from what the run already did instead of starting over.
      const resumed = !!event.trace_id && event.trace_id === lastTrace;
      lastTrace = event.trace_id ?? null;
      setState((s) => {
        s.running = true;
        s.replay = null;
        if (!resumed) {
          s.edgeItems = {};
          s.nodeRuns = [];
        }
      });
      if (resumed) {
        if (resetTimer) {
          clearTimeout(resetTimer);
          resetTimer = null;
        }
      } else {
        pendingNodeEvents = []; // clear any stale queue
        deps.resetAllNodeStatus();
      }
    } else if (FLOW_END_EVENTS.includes(event.type)) {
      setState((s) => {
        s.running = false;
      });
      // Keep success/error visible for a moment, then reset to idle.
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        deps.resetAllNodeStatus();
        resetTimer = null;
      }, STATUS_RESET_MS);
    }

    // Unplaced events (start response still in flight, or another flow's)
    // wait for `setNodeMap`; the next flow_started drops them.
    if (event.node_id && !applyNodeEvent(event)) {
      pendingNodeEvents = [...pendingNodeEvents, event].slice(-MAX_LOG_ENTRIES);
    }
    deps.onEvent?.(event);
  };

  const clearLogs = () => {
    logs = [];
    setState((s) => {
      s.logs = [];
    });
  };

  /** Drops everything bound to the current socket/workspace. */
  const reset = () => {
    lastTrace = null;
    logs = [];
    startedMap = {};
    streaming = {};
    pendingNodeEvents = [];
    if (resetTimer) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
    setState((s) => {
      s.logs = [];
      s.running = false;
      s.streamingNodes = {};
      s.presence = {};
      s.edgeItems = {};
      s.nodeRuns = [];
      s.replay = null;
    });
  };

  /**
   * Puts a past run on the canvas: node badges, connection counts and the
   * output panel's node list all come from its stored node log. Returns false
   * when the run has no node log (it ran before logs were kept).
   */
  const showRun = (record: ExecutionRecord): boolean => {
    const logs = parseNodeLogs(record.node_logs);
    if (!logs) return false;
    if (resetTimer) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
    deps.resetAllNodeStatus();
    const runs: NodeRun[] = [];
    let unplaced = 0;
    for (const [engineId, entry] of Object.entries(logs.nodes ?? {})) {
      const node = resolveNode(engineId);
      if (!node) {
        unplaced++;
        continue;
      }
      // Runs recorded before node errors were reported can show the failing
      // node as still running; in a failed run that node is the one that failed.
      const unfinished =
        entry.status === "running" && record.status === "error";
      const status = unfinished ? "error" : nodeStatusFromLog(entry.status);
      deps.setNodeStatus(node.canvasId, status);
      runs.push({
        canvasId: node.canvasId,
        engineId,
        status,
        durationUs: entry.duration_us,
        output: entry.output,
        error:
          entry.error ?? (unfinished ? (record.error ?? undefined) : undefined),
      });
    }
    const items: Record<string, number> = {};
    for (const [key, count] of Object.entries(logs.edges ?? {})) {
      const [from, to] = key.split(">");
      const source = from ? resolveNode(from) : undefined;
      const target = to ? resolveNode(to) : undefined;
      if (source && target)
        items[`${source.canvasId}>${target.canvasId}`] = count;
    }
    setState((s) => {
      s.nodeRuns = runs;
      s.edgeItems = items;
      s.replay = {
        executionId: record.id,
        status: record.status,
        startedAt: record.started_at,
        durationMs: record.duration_ms ?? null,
        error: record.error ?? null,
        partial: logs.partial === true,
        outputsDropped: logs.outputs_dropped === true,
        unplaced,
      };
    });
    return true;
  };

  /** Takes the past run off the canvas. */
  const clearReplay = () => {
    if (!state.replay) return;
    deps.resetAllNodeStatus();
    setState((s) => {
      s.nodeRuns = [];
      s.edgeItems = {};
      s.replay = null;
    });
  };

  const setPresence = (flowId: string, users: FlowPresenceUser[]) =>
    setState((s) => {
      if (users.length === 0) delete s.presence[flowId];
      else s.presence[flowId] = users;
    });

  const clearPresence = () =>
    setState((s) => {
      s.presence = {};
    });

  return {
    state,
    addLog,
    clearPresence,
    clearLogs,
    showRun,
    clearReplay,
    setNodeMap,
    resolveNode,
    reset,
    setPresence,
    setConnected: (connected: boolean) =>
      setState((s) => {
        s.connected = connected;
      }),
    setRunning: (running: boolean) =>
      setState((s) => {
        s.running = running;
      }),
  };
}

export type EngineState = ReturnType<typeof createEngineState>;

function socketUrl(slug: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  // Always same-origin so the HttpOnly session cookie is sent on the handshake
  // (SEC-009). In dev the vite server proxies /ws to the backend. The server
  // binds the socket to `workspace` after checking membership.
  return `${protocol}//${window.location.host}/ws/engine?workspace=${encodeURIComponent(slug)}`;
}

const RECONNECT_MS = 3000;
/** Retries back off up to this, so a server that is down isn't hammered. */
const RECONNECT_MAX_MS = 30_000;

/**
 * Keeps one `/ws/engine` socket open for the active workspace. A workspace
 * change closes it, drops its logs and opens a new one, so the server
 * re-checks membership for the new slug.
 */
function createEngineSocket(
  engine: EngineState,
  slug: Accessor<string | null>,
  enabled: Accessor<boolean>,
) {
  const [socket, setSocket] = createSignal<WebSocket | null>(null);

  createEffect(
    () => (enabled() ? slug() : null),
    (workspace) => {
      if (!workspace) return;
      let disposed = false;
      let current: WebSocket | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let delay = RECONNECT_MS;

      const open = () => {
        const ws = new WebSocket(socketUrl(workspace));
        current = ws;
        ws.onopen = () => {
          if (current !== ws) return;
          delay = RECONNECT_MS;
          setSocket(ws);
          engine.setConnected(true);
        };
        ws.onmessage = (e) => {
          if (current !== ws) return;
          const presence = parseFlowPresenceEvent(e.data);
          if (presence) {
            engine.setPresence(presence.flow_id, presence.users);
            return;
          }
          const event = parseEngineEvent(e.data);
          if (event) engine.addLog(event);
          else console.warn("Ignored malformed engine event");
        };
        ws.onclose = () => {
          if (current !== ws) return;
          current = null;
          setSocket(null);
          engine.setConnected(false);
          engine.clearPresence();
          if (!disposed) {
            timer = setTimeout(open, delay);
            delay = Math.min(delay * 2, RECONNECT_MAX_MS);
          }
        };
      };
      open();

      return () => {
        disposed = true;
        if (timer) clearTimeout(timer);
        const ws = current;
        current = null;
        if (ws) {
          ws.onclose = null;
          ws.close();
        }
        setSocket(null);
        engine.setConnected(false);
        engine.reset();
      };
    },
  );

  return (type: "join" | "leave", flowId: string) => {
    const ws = socket();
    if (ws?.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: `presence.${type}`, flow_id: flowId }));
  };
}

/** Keeps cached server data in step with engine events. */
function syncQueryCache(
  queryClient: QueryClient,
  slug: string,
  event: EngineEvent,
) {
  const flowId = event.flow_id;
  if (!flowId) return;
  if (event.type === "flow_started") {
    // Optimistically show the run in the list before the refetch lands.
    queryClient.setQueryData(
      qk.flows(slug),
      (old: { flows: { id: string; status: string }[] } | undefined) =>
        old
          ? {
              ...old,
              flows: old.flows.map((f) =>
                f.id === flowId ? { ...f, status: "running" } : f,
              ),
            }
          : old,
    );
  }
  if (event.type === "flow_started" || FLOW_END_EVENTS.includes(event.type)) {
    void queryClient.invalidateQueries({ queryKey: qk.flows(slug) });
    void queryClient.invalidateQueries({
      queryKey: qk.executions(slug, flowId),
    });
  }
  if (event.type === "flow_queued") {
    void queryClient.invalidateQueries({ queryKey: qk.flows(slug) });
  }
}

export interface EngineContextValue {
  engine: EngineState;
  /** Tells the server this user is in / left a flow (advisory presence). */
  sendPresence: (type: "join" | "leave", flowId: string) => void;
}

const EngineContext = createContext<EngineContextValue>();

export function EngineProvider(props: ParentProps) {
  const auth = useAuth();
  const editor = useEditor();
  const queryClient = useQueryClient();

  const engine = createEngineState({
    setNodeStatus: editor.setNodeStatus,
    resetAllNodeStatus: editor.resetAllNodeStatus,
    canvasNodes: editor.describeNodes,
    flowId: () => editor.meta.flowId,
    onEvent: (event) => {
      const slug = auth.activeSlug();
      if (slug) syncQueryCache(queryClient, slug, event);
    },
  });
  const sendPresence = createEngineSocket(
    engine,
    auth.activeSlug,
    () => auth.user() !== null,
  );

  return (
    <EngineContext value={{ engine, sendPresence }}>
      {props.children}
    </EngineContext>
  );
}

export function useEngine(): EngineContextValue {
  return useContext(EngineContext);
}

/** Whether a queued job for `flowId` is still waiting to start or be stopped. */
export function hasPendingFlowJob(
  logs: readonly { event: EngineEvent }[],
  flowId: string | null,
): boolean {
  if (!flowId) return false;
  return logs.some((entry, index) => {
    const event = entry.event;
    if (
      event.type !== "flow_queued" ||
      event.flow_id !== flowId ||
      !event.trace_id
    ) {
      return false;
    }
    return !logs.some((later, laterIndex) => {
      const laterEvent = later.event;
      if (laterEvent.flow_id !== flowId) return false;
      if (laterEvent.type === "flow_queue_stopped" && laterIndex > index)
        return true;
      return (
        laterEvent.trace_id === event.trace_id &&
        [
          "flow_started",
          "flow_completed",
          "flow_error",
          "flow_stopped",
        ].includes(laterEvent.type)
      );
    });
  });
}
