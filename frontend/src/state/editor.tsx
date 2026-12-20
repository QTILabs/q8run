import {
  type EdgeConnection,
  type Node,
  type NodeProps,
  type SolidFlowEdge,
  type XYPosition,
  createEdgeStore,
  createNodeStore,
} from "@dschz/solid-flow";
import type { JSX } from "@solidjs/web";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { HTTPError } from "ky";
import {
  type ParentProps,
  createContext,
  createMemo,
  createStore,
  flush,
  snapshot,
  useContext,
} from "solid-js";
import * as v from "valibot";
import { getActiveWorkspaceSlug } from "~/api/client";
import { type SaveFlowRequest, flowsApi } from "~/api/flows";
import { tidyLayout, tileHeight } from "~/lib/autoLayout";
import { type NodeDefinition, createNodeData } from "~/lib/nodeDefinitions";
import {
  type FlowConflict,
  FlowConflictSchema,
  type FlowDetail,
} from "~/lib/schemas";
import {
  STICKY_DEFAULT,
  createStickyData,
  isNodeDisabled,
  isStickyNote,
} from "~/lib/stickyNote";
import { qk } from "~/queries/keys";
import { autoArrange } from "~/state/preferences";
import type { NodeStatus, Q8NodeData } from "~/types/flow";

/** The one custom node type the canvas renders. */
export type Q8NodeTypes = {
  q8node: (props: NodeProps<Q8NodeData, "q8node">) => JSX.Element;
  sticky: (props: NodeProps<Q8NodeData, "sticky">) => JSX.Element;
};
export type Q8Node = Node<Q8NodeData, "q8node" | "sticky">;

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface SaveResponse {
  revision: number;
}

export interface EditorDeps {
  /** Sends one save to the server (optimistic revision). */
  persist: (flowId: string, request: SaveFlowRequest) => Promise<SaveResponse>;
  /** Fetches the server's current revision for the overwrite path. */
  fetchRevision: (flowId: string) => Promise<number>;
  /** Looks up a built-in or plugin node definition by type. */
  findDefinition: (type: string) => NodeDefinition | undefined;
}

type Q8Edge = SolidFlowEdge;

interface Snapshot {
  nodes: Q8Node[];
  edges: Q8Edge[];
  flowName: string;
}

const HISTORY_LIMIT = 100;
/** Edits to the same key within this window share one undo step. */
const COALESCE_MS = 800;
/** Horizontal gap between a node and the one added after it. */
/** Ports on a node's busiest side (drives its tile height). */
const portCount = (n: { data?: unknown }) => {
  const d = n.data as { inputs?: unknown[]; outputs?: unknown[] } | undefined;
  return Math.max(d?.inputs?.length ?? 0, d?.outputs?.length ?? 0);
};
const NEXT_NODE_DX = 220;
const NEXT_NODE_DY = 130;

let idCounter = 0;
function newNodeId(): string {
  idCounter++;
  return `node_${Date.now()}_${idCounter}`;
}

/** Fills a saved node's ports/category/icon from its definition when absent. */
function enrichNode(
  raw: Q8Node,
  findDefinition: EditorDeps["findDefinition"],
): Q8Node {
  // Every node carries `disabled`, so switching it is an edit of an existing
  // key: the canvas does not pick up a key that appears later.
  const data = { ...raw.data, disabled: raw.data.disabled === true };
  raw = { ...raw, data };
  const nodeType =
    data.type ?? ((data as Record<string, unknown>).nodeType as string);
  if (nodeType && (!data.inputs?.length || !data.outputs?.length)) {
    const def = findDefinition(nodeType);
    if (def) {
      return {
        ...raw,
        data: {
          ...data,
          inputs: data.inputs?.length ? data.inputs : def.inputs,
          outputs: data.outputs?.length ? data.outputs : def.outputs,
          category: data.category ?? def.category,
          icon: data.icon ?? def.icon,
        },
      };
    }
  }
  return raw;
}

/**
 * The working copy of one flow: graph, selection, unsaved-change tracking,
 * undo/redo and optimistic-revision saves. Server I/O is injected, so the
 * revision/conflict rules can be exercised without a network.
 */
export function createEditorState(deps: EditorDeps) {
  const [nodes, setNodes] = createNodeStore<Q8NodeTypes>([]);
  const [edges, setEdges] = createEdgeStore([]);
  const [meta, setMeta] = createStore({
    flowId: null as string | null,
    flowName: "Untitled Flow",
    revision: null as number | null,
    saving: false,
    dirty: false,
    saveError: null as string | null,
    saveConflict: null as FlowConflict | null,
    loadError: null as string | null,
    /** True while the flow's public hooks are live on the server. */
    deployed: false,
    selectedNodeId: null as string | null,
    configOpen: false,
    /** Output handle whose "+" asked for a next node (opens the picker). */
    addAfter: null as { nodeId: string; handle: string } | null,
    /** Edge whose "insert node" asked for a node in its middle (opens the picker). */
    insertOn: null as string | null,
    /** Run status per canvas node; engine events write here. */
    nodeStatus: {} as Record<string, NodeStatus>,
    canUndo: false,
    canRedo: false,
  });

  /** Bumped on every edit, so a save can tell whether newer edits exist. */
  let version = 0;
  let past: Snapshot[] = [];
  let future: Snapshot[] = [];
  let lastPush = { key: "", at: 0 };
  /** True inside `batch`: nested edits share the one history step it took. */
  let batching = false;

  const syncHistoryFlags = () =>
    setMeta((m) => {
      m.canUndo = past.length > 0;
      m.canRedo = future.length > 0;
    });

  const takeSnapshot = (): Snapshot => ({
    nodes: snapshot(nodes) as Q8Node[],
    edges: snapshot(edges) as Q8Edge[],
    flowName: meta.flowName,
  });

  /** Records the state before an edit. Same-key edits in quick succession
   *  (typing in one field) collapse into one step. */
  const pushHistory = (key = "") => {
    if (batching) return;
    const now = Date.now();
    if (key && lastPush.key === key && now - lastPush.at < COALESCE_MS) {
      lastPush.at = now;
      return;
    }
    lastPush = { key, at: now };
    flush();
    past.push(takeSnapshot());
    if (past.length > HISTORY_LIMIT) past.shift();
    future = [];
    syncHistoryFlags();
  };

  /** Runs several edits as one undo step. */
  const batch = <T,>(edit: () => T): T => {
    flush();
    pushHistory();
    batching = true;
    try {
      return edit();
    } finally {
      batching = false;
    }
  };

  const markDirty = () => {
    version++;
    setMeta((m) => {
      m.dirty = true;
    });
  };

  const restore = (snap: Snapshot) => {
    setNodes(() => structuredClone(snap.nodes));
    setEdges(() => structuredClone(snap.edges));
    setMeta((m) => {
      m.flowName = snap.flowName;
      if (
        m.selectedNodeId &&
        !snap.nodes.some((n) => n.id === m.selectedNodeId)
      ) {
        m.selectedNodeId = null;
        m.configOpen = false;
      }
    });
    markDirty();
  };

  const undo = () => {
    const previous = past.pop();
    if (!previous) return;
    flush();
    future.push(takeSnapshot());
    lastPush = { key: "", at: 0 };
    restore(previous);
    syncHistoryFlags();
  };

  const redo = () => {
    const next = future.pop();
    if (!next) return;
    flush();
    past.push(takeSnapshot());
    lastPush = { key: "", at: 0 };
    restore(next);
    syncHistoryFlags();
  };

  // ── Loading ────────────────────────────────────────────

  const loadFlow = (flow: FlowDetail) => {
    const raw = (flow.canvas_nodes ?? []) as Q8Node[];
    const loadedNodes = raw.map((n) => enrichNode(n, deps.findDefinition));
    const loadedEdges = (flow.canvas_edges ?? []) as Q8Edge[];
    setNodes(() => loadedNodes);
    setEdges(() => loadedEdges);
    past = [];
    future = [];
    lastPush = { key: "", at: 0 };
    setMeta((m) => {
      m.flowId = flow.id;
      m.flowName = flow.name;
      m.revision = flow.revision;
      m.dirty = false;
      m.saving = false;
      m.saveError = null;
      m.saveConflict = null;
      m.loadError = null;
      m.deployed = flow.deployed === true;
      m.selectedNodeId = null;
      m.configOpen = false;
      m.addAfter = null;
      m.insertOn = null;
      m.nodeStatus = {};
      m.canUndo = false;
      m.canRedo = false;
    });
  };

  const clear = () => {
    setNodes(() => []);
    setEdges(() => []);
    past = [];
    future = [];
    version++;
    setMeta((m) => {
      m.flowId = null;
      m.flowName = "Untitled Flow";
      m.revision = null;
      m.dirty = false;
      m.saving = false;
      m.deployed = false;
      m.saveError = null;
      m.saveConflict = null;
      m.loadError = null;
      m.selectedNodeId = null;
      m.configOpen = false;
      m.nodeStatus = {};
      m.canUndo = false;
      m.canRedo = false;
    });
  };

  // ── Graph edits ────────────────────────────────────────

  /** Adds a sticky note (a canvas-only annotation) and selects it. */
  const addNote = (position: XYPosition): string => {
    pushHistory();
    const id = newNodeId();
    const note: Q8Node = {
      id,
      type: "sticky",
      position,
      width: STICKY_DEFAULT.width,
      height: STICKY_DEFAULT.height,
      data: createStickyData(),
    };
    setNodes((draft) => {
      for (const n of draft) n.selected = false;
      draft.push({ ...note, selected: true });
    });
    setMeta((m) => {
      m.selectedNodeId = id;
    });
    markDirty();
    return id;
  };

  /**
   * Switches nodes off or on. If any of them is still on they all go off;
   * only when every one is already off do they come back. Notes are skipped.
   */
  const toggleDisabled = (ids: string[]) => {
    flush();
    const wanted = new Set(ids);
    const targets = nodes.filter((n) => wanted.has(n.id) && !isStickyNote(n));
    if (targets.length === 0) return;
    const disable = targets.some((n) => !isNodeDisabled(n));
    pushHistory();
    const changing = new Set(targets.map((n) => n.id));
    setNodes((draft) => {
      for (const id of changing) {
        const node = draft.find((n) => n.id === id);
        if (node) Object.assign(node.data, { disabled: disable });
      }
    });
    markDirty();
  };

  const addNode = (def: NodeDefinition, position: XYPosition): string => {
    pushHistory();
    const id = newNodeId();
    const node: Q8Node = {
      id,
      type: "q8node",
      position,
      data: createNodeData(def),
    };
    setNodes((draft) => {
      draft.push(node);
    });
    markDirty();
    return id;
  };

  /**
   * With auto-arrange on, re-lays the graph out after a structural edit
   * (connect, insert, remove) inside that edit's own undo step. Dragging a
   * node moves only that node; the next structural edit tidies again.
   */
  const relayout = () => {
    if (!autoArrange()) return;
    flush();
    // Notes stay where the user put them.
    const flowNodes = nodes.filter((n) => !isStickyNote(n));
    if (flowNodes.length === 0) return;
    const layout = tidyLayout(
      flowNodes.map((n) => ({
        id: n.id,
        position: n.position,
        height: tileHeight(portCount(n)),
      })),
      edges.map((e) => ({ source: e.source, target: e.target })),
    );
    setNodes((draft) => {
      for (const n of draft) {
        const next = layout.get(n.id);
        if (next) n.position = next;
      }
    });
  };

  const connect = (
    connection: Omit<EdgeConnection, "id"> & { id?: string },
  ) => {
    flush();
    const { source, target } = connection;
    if (!source || !target || source === target) return;
    const duplicate = edges.some(
      (e) =>
        e.source === source &&
        e.target === target &&
        (e.sourceHandle ?? null) === (connection.sourceHandle ?? null) &&
        (e.targetHandle ?? null) === (connection.targetHandle ?? null),
    );
    if (duplicate) return;
    pushHistory();
    const handle = connection.sourceHandle ?? "out";
    const edge: Q8Edge = {
      id: `e_${source}_${handle}_${target}_${connection.targetHandle ?? "in"}`,
      source,
      target,
      sourceHandle: connection.sourceHandle ?? undefined,
      targetHandle: connection.targetHandle ?? undefined,
      animated: true,
    };
    setEdges((draft) => {
      draft.push(edge);
    });
    relayout();
    markDirty();
  };

  /** Adds `def` to the right of `sourceId` and wires `sourceHandle` into its
   *  first input — the "+" on an output handle. */
  const addNodeAfter = (
    sourceId: string,
    sourceHandle: string | null,
    def: NodeDefinition,
  ): string | null => {
    flush();
    const source = nodes.find((n) => n.id === sourceId);
    if (!source) return null;
    const siblings = edges.filter(
      (e) => e.source === sourceId && (e.sourceHandle ?? null) === sourceHandle,
    ).length;
    const position = {
      x: source.position.x + NEXT_NODE_DX,
      y: source.position.y + siblings * NEXT_NODE_DY,
    };
    const id = addNode(def, position);
    const target = def.inputs[0];
    connect({
      source: sourceId,
      sourceHandle,
      target: id,
      targetHandle: target?.id ?? null,
    });
    // A new node is opened for configuration straight away.
    setMeta((m) => {
      m.selectedNodeId = id;
      m.configOpen = true;
      m.addAfter = null;
    });
    return id;
  };

  /** Copies nodes (and the edges between them) a little down-right, selects the copies. */
  const duplicateNodes = (ids: string[]): string[] => {
    flush();
    const wanted = new Set(ids);
    const sources = nodes.filter((n) => wanted.has(n.id));
    if (sources.length === 0) return [];
    return batch(() => {
      const renamed = new Map<string, string>();
      const copies = sources.map((n) => {
        const id = newNodeId();
        renamed.set(n.id, id);
        return {
          ...(structuredClone(snapshot(n)) as Q8Node),
          id,
          position: { x: n.position.x + 40, y: n.position.y + 40 },
          selected: true,
        };
      });
      const edgeCopies = edges
        .filter((e) => renamed.has(e.source) && renamed.has(e.target))
        .map((e) => {
          const source = renamed.get(e.source) as string;
          const target = renamed.get(e.target) as string;
          return {
            ...(structuredClone(snapshot(e)) as Q8Edge),
            id: `e_${source}_${e.sourceHandle ?? "out"}_${target}_${e.targetHandle ?? "in"}`,
            source,
            target,
            selected: false,
          };
        });
      setNodes((draft) => {
        for (const n of draft) n.selected = false;
        draft.push(...copies);
      });
      setEdges((draft) => {
        draft.push(...edgeCopies);
      });
      setMeta((m) => {
        m.selectedNodeId = copies[0]?.id ?? null;
      });
      markDirty();
      return copies.map((c) => c.id);
    });
  };

  /** Puts a new node in the middle of an edge: source → node → target, one undo step. */
  const insertNodeOnEdge = (
    edgeId: string,
    def: NodeDefinition,
  ): string | null => {
    flush();
    const edge = edges.find((e) => e.id === edgeId);
    const from = nodes.find((n) => n.id === edge?.source);
    const to = nodes.find((n) => n.id === edge?.target);
    if (!edge || !from || !to) return null;
    return batch(() => {
      setEdges((draft) => draft.filter((e) => e.id !== edgeId));
      const id = addNode(def, {
        x: Math.round((from.position.x + to.position.x) / 2),
        y: Math.round((from.position.y + to.position.y) / 2),
      });
      connect({
        source: edge.source,
        sourceHandle: edge.sourceHandle ?? null,
        target: id,
        targetHandle: def.inputs[0]?.id ?? null,
      });
      connect({
        source: id,
        sourceHandle: def.outputs[0]?.id ?? null,
        target: edge.target,
        targetHandle: edge.targetHandle ?? null,
      });
      setMeta((m) => {
        m.selectedNodeId = id;
        m.configOpen = true;
        m.insertOn = null;
      });
      return id;
    });
  };

  /** Moves an edge end to another handle (dragged from its old one). */
  const reconnectEdge = (
    edgeId: string,
    connection: Omit<EdgeConnection, "id">,
  ) => {
    flush();
    if (!edges.some((e) => e.id === edgeId)) return;
    batch(() => {
      setEdges((draft) => draft.filter((e) => e.id !== edgeId));
      connect(connection);
    });
  };

  const requestInsertOn = (edgeId: string) =>
    setMeta((m) => {
      m.insertOn = edgeId;
    });

  const cancelInsertOn = () =>
    setMeta((m) => {
      m.insertOn = null;
    });

  /** Re-lays the graph out in tidy columns, as one undo step. */
  const tidyUp = () => {
    flush();
    // Notes stay where the user put them.
    const flowNodes = nodes.filter((n) => !isStickyNote(n));
    if (flowNodes.length === 0) return;
    const layout = tidyLayout(
      flowNodes.map((n) => ({
        id: n.id,
        position: n.position,
        height: tileHeight(portCount(n)),
      })),
      edges.map((e) => ({ source: e.source, target: e.target })),
    );
    batch(() => {
      setNodes((draft) => {
        for (const n of draft) {
          const next = layout.get(n.id);
          if (next) n.position = next;
        }
      });
      markDirty();
    });
  };

  /** First output of a node that has nothing connected yet, or null. */
  const firstFreeOutput = (nodeId: string): string | null => {
    const node = nodes.find((n) => n.id === nodeId);
    const data = node?.data as Partial<Q8NodeData> | undefined;
    const outputs = Array.isArray(data?.outputs) ? data.outputs : [];
    const used = connectedOutputs();
    const free = outputs.find((o) => !used.has(`${nodeId}:${o.id}`));
    return free ? free.id : null;
  };

  const requestAddAfter = (nodeId: string, handle: string) =>
    setMeta((m) => {
      m.addAfter = { nodeId, handle };
    });

  const cancelAddAfter = () =>
    setMeta((m) => {
      m.addAfter = null;
    });

  const removeNodes = (ids: string[]) => {
    flush();
    if (ids.length === 0) return;
    pushHistory();
    const gone = new Set(ids);
    setNodes((draft) => draft.filter((n) => !gone.has(n.id)));
    setEdges((draft) =>
      draft.filter((e) => !gone.has(e.source) && !gone.has(e.target)),
    );
    setMeta((m) => {
      if (m.selectedNodeId && gone.has(m.selectedNodeId)) {
        m.selectedNodeId = null;
        m.configOpen = false;
      }
    });
    relayout();
    markDirty();
  };

  const removeEdges = (ids: string[]) => {
    flush();
    if (ids.length === 0) return;
    pushHistory();
    const gone = new Set(ids);
    setEdges((draft) => draft.filter((e) => !gone.has(e.id)));
    markDirty();
  };

  /** Deletes the current canvas selection (nodes and edges). */
  const removeSelected = () => {
    flush();
    const nodeIds = nodes.filter((n) => n.selected).map((n) => n.id);
    const edgeIds = edges.filter((e) => e.selected).map((e) => e.id);
    if (nodeIds.length === 0 && edgeIds.length === 0) return;
    pushHistory();
    const goneNodes = new Set(nodeIds);
    const goneEdges = new Set(edgeIds);
    setNodes((draft) => draft.filter((n) => !goneNodes.has(n.id)));
    setEdges((draft) =>
      draft.filter(
        (e) =>
          !goneEdges.has(e.id) &&
          !goneNodes.has(e.source) &&
          !goneNodes.has(e.target),
      ),
    );
    setMeta((m) => {
      if (m.selectedNodeId && goneNodes.has(m.selectedNodeId)) {
        m.selectedNodeId = null;
        m.configOpen = false;
      }
    });
    relayout();
    markDirty();
  };

  const updateNodeData = (id: string, data: Partial<Q8NodeData>) => {
    pushHistory(`data:${id}`);
    setNodes((draft) => {
      const node = draft.find((n) => n.id === id);
      if (node) Object.assign(node.data, data);
    });
    markDirty();
  };

  const setFlowName = (name: string) => {
    pushHistory("name");
    setMeta((m) => {
      m.flowName = name;
    });
    markDirty();
  };

  /** Called when a node drag begins/ends: positions are the flow's own
   *  writes, so history and the dirty flag are taken here. */
  const beginMove = () => pushHistory("move");
  const endMove = () => markDirty();

  // ── Selection & run status ─────────────────────────────

  const selectNode = (id: string | null) => {
    setMeta((m) => {
      m.selectedNodeId = id;
      if (!id) m.configOpen = false;
    });
    // Keep the canvas highlight in step when selection comes from the page.
    if (nodes.some((n) => (n.id === id) !== Boolean(n.selected))) {
      setNodes((draft) => {
        for (const n of draft) n.selected = n.id === id;
      });
    }
  };

  const openConfig = (id: string) => {
    // A note has no settings to open; it is edited in place.
    const node = nodes.find((n) => n.id === id);
    if (node && isStickyNote(node)) return;
    setMeta((m) => {
      m.selectedNodeId = id;
      m.configOpen = true;
    });
  };

  const closeConfig = () =>
    setMeta((m) => {
      m.configOpen = false;
    });

  const setNodeStatus = (id: string, status: NodeStatus) =>
    setMeta((m) => {
      m.nodeStatus[id] = status;
    });

  const resetAllNodeStatus = () =>
    setMeta((m) => {
      m.nodeStatus = {};
    });

  const describeNodes = () =>
    nodes
      .filter((n) => !isStickyNote(n))
      .map((n) => ({
        id: n.id,
        label: String(n.data.label ?? "Node"),
        type: String(
          (n.data as Record<string, unknown>).type ??
            (n.data as Record<string, unknown>).nodeType ??
            "unknown",
        ),
      }));

  /** `nodeId:handle` for every connected output; one pass over the edges
   *  instead of one per port per node. */
  const connectedOutputs = createMemo(
    () => new Set(edges.map((e) => `${e.source}:${e.sourceHandle ?? ""}`)),
  );

  const selectedNode = createMemo(
    () => nodes.find((n) => n.id === meta.selectedNodeId) as Q8Node | undefined,
  );

  const setLoadError = (message: string | null) =>
    setMeta((m) => {
      m.loadError = message;
    });
  const setDeployed = (deployed: boolean) =>
    setMeta((m) => {
      m.deployed = deployed;
    });
  const setSaveError = (message: string | null) =>
    setMeta((m) => {
      m.saveError = message;
    });
  const setSaveConflict = (conflict: FlowConflict | null) =>
    setMeta((m) => {
      m.saveConflict = conflict;
    });
  const setRevision = (revision: number) =>
    setMeta((m) => {
      m.revision = revision;
    });

  // ── Saving ─────────────────────────────────────────────

  /** Saves the canvas against the loaded revision. A stale revision leaves the
   *  edits dirty and exposes the server's conflict instead of overwriting. */
  const save = async (viewport: Viewport) => {
    flush();
    const flowId = meta.flowId;
    const revision = meta.revision;
    if (!flowId || revision === null || meta.saving || meta.saveConflict)
      return;

    const started = version;
    const request: SaveFlowRequest = {
      expected_version: revision,
      name: meta.flowName,
      canvas_nodes: snapshot(nodes) as unknown[],
      canvas_edges: snapshot(edges) as unknown[],
      viewport,
    };
    setMeta((m) => {
      m.saving = true;
      m.saveError = null;
    });
    try {
      const response = await deps.persist(flowId, request);
      flush();
      if (meta.flowId !== flowId) return;
      setMeta((m) => {
        m.revision = response.revision;
        m.dirty = version !== started ? m.dirty : false;
        m.saveError = null;
        m.saveConflict = null;
      });
    } catch (err) {
      flush();
      if (meta.flowId !== flowId) return;
      if (err instanceof HTTPError && err.response.status === 409) {
        let body: unknown = null;
        try {
          body = await err.response.json();
        } catch {
          body = null;
        }
        const conflict = v.safeParse(FlowConflictSchema, body);
        if (conflict.success) {
          setMeta((m) => {
            m.dirty = true;
            m.saveError = null;
            m.saveConflict = conflict.output;
          });
          return;
        }
      }
      console.error("Save failed:", err);
      const message =
        err instanceof Error ? err.message : "Failed to save flow";
      setMeta((m) => {
        m.dirty = true;
        m.saveError = message;
      });
    } finally {
      flush();
      if (meta.flowId === flowId) {
        setMeta((m) => {
          m.saving = false;
        });
      }
    }
  };

  /** Resolves a conflict in favor of this canvas: adopt the server's current
   *  revision, then save again. */
  const overwrite = async (viewport: Viewport) => {
    flush();
    const flowId = meta.flowId;
    if (!flowId) return;
    try {
      const latest = await deps.fetchRevision(flowId);
      flush();
      if (meta.flowId !== flowId) return;
      setMeta((m) => {
        m.revision = latest;
        m.saveConflict = null;
        m.saveError = null;
      });
      await save(viewport);
    } catch (err) {
      flush();
      if (meta.flowId === flowId) {
        setSaveError(
          err instanceof Error
            ? err.message
            : "Failed to refresh flow revision",
        );
      }
    }
  };

  /** Keeps the edits but dismisses the dialog; saving stays blocked until the
   *  user reloads or overwrites. */
  const dismissConflict = () => {
    setSaveConflict(null);
    setSaveError("Your changes remain unsaved until you reload or overwrite.");
  };

  return {
    nodes,
    edges,
    setNodes,
    setEdges,
    meta,
    selectedNode,
    connectedOutputs,
    loadFlow,
    clear,
    addNode,
    addNote,
    toggleDisabled,
    addNodeAfter,
    duplicateNodes,
    firstFreeOutput,
    tidyUp,
    insertNodeOnEdge,
    reconnectEdge,
    requestInsertOn,
    cancelInsertOn,
    requestAddAfter,
    cancelAddAfter,
    connect,
    removeNodes,
    removeEdges,
    removeSelected,
    updateNodeData,
    setFlowName,
    beginMove,
    endMove,
    undo,
    redo,
    selectNode,
    openConfig,
    closeConfig,
    setNodeStatus,
    resetAllNodeStatus,
    describeNodes,
    setLoadError,
    setDeployed,
    setSaveError,
    setSaveConflict,
    setRevision,
    save,
    overwrite,
    dismissConflict,
  };
}

export type EditorState = ReturnType<typeof createEditorState>;

const EditorContext = createContext<EditorState>();

export function EditorProvider(
  props: ParentProps<{
    findDefinition: EditorDeps["findDefinition"];
  }>,
) {
  const queryClient = useQueryClient();
  const saveMutation = useMutation(() => ({
    mutationFn: (input: { id: string; request: SaveFlowRequest }) =>
      flowsApi.update(input.id, input.request),
    // The flow list shows names and node counts.
    onSuccess: () => {
      const slug = getActiveWorkspaceSlug();
      if (slug)
        void queryClient.invalidateQueries({ queryKey: qk.flows(slug) });
    },
  }));
  const state = createEditorState({
    persist: (id, request) => saveMutation.mutate({ id, request }),
    fetchRevision: async (id) =>
      (
        await queryClient.fetchQuery({
          queryKey: qk.flow(getActiveWorkspaceSlug() ?? "", id),
          queryFn: () => flowsApi.get(id),
          staleTime: 0,
        })
      ).revision,
    findDefinition: (type) => props.findDefinition(type),
  });
  return <EditorContext value={state}>{props.children}</EditorContext>;
}

export function useEditor(): EditorState {
  return useContext(EditorContext);
}
