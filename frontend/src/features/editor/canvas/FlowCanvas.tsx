import {
  Background,
  ControlButton,
  Controls,
  MiniMap,
  SolidFlow,
  type XYPosition,
  useSolidFlow,
} from "@dschz/solid-flow";
import {
  Copy,
  LayoutGrid,
  Map as MapIcon,
  Pencil,
  Plus,
  Power,
  PowerOff,
  StickyNote as StickyNoteIcon,
  Trash2,
  WandSparkles,
} from "@lucide/solid";
import { Show, createSignal, onSettled } from "solid-js";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "~/components/ui/context-menu";
import { Q8Node } from "~/features/editor/nodes/Q8Node";
import { StickyNote } from "~/features/editor/nodes/StickyNote";
import { canEdit } from "~/lib/returnTo";
import { isNodeDisabled, isStickyNote } from "~/lib/stickyNote";
import { useAuth } from "~/state/auth";
import { type Viewport, useEditor } from "~/state/editor";
import {
  autoArrange,
  minimap,
  setAutoArrange,
  setMinimap,
} from "~/state/preferences";
import { theme } from "~/state/theme";
import { CONNECTION_RADIUS_PX } from "../nodes/handleHit";
import { Q8Edge } from "./Q8Edge";
import { hoveredEdge } from "./canvasHover";
import { deleteEdges, deleteNodes } from "./deleteActions";

/** What the page needs from the running canvas. */
/**
 * Fit-to-view framing. A node's title sits below its 64 px tile, outside the
 * node's bounds, and the Test button floats at the bottom centre, so the
 * bottom edge needs more room than the others.
 */
const FIT_VIEW = {
  padding: { top: "60px", right: "80px", bottom: "130px", left: "80px" },
  maxZoom: 1,
} as const;

export interface CanvasApi {
  screenToFlowPosition: (point: XYPosition) => XYPosition;
  getViewport: () => Viewport;
  fitView: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
}

/** MIME type the palette puts on a dragged node type. */
export const NODE_DRAG_TYPE = "application/q8run-node";

const nodeTypes = { q8node: Q8Node, sticky: StickyNote };
const edgeTypes = { q8edge: Q8Edge };

/** What a right-click landed on. */
type ContextTarget =
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string }
  | { kind: "pane" };

const isMultiKey = (e: MouseEvent | TouchEvent) =>
  "shiftKey" in e && (e.shiftKey || e.metaKey || e.ctrlKey);

/** Lives inside <SolidFlow> to reach its commands and publish them upward. */
function CanvasBridge(props: { onApi: (api: CanvasApi | null) => void }) {
  const { flow, commands } = useSolidFlow();
  onSettled(() => {
    props.onApi({
      screenToFlowPosition: (point) => commands.screenToFlowPosition(point),
      getViewport: () => ({
        x: flow.viewport.x,
        y: flow.viewport.y,
        zoom: flow.viewport.zoom,
      }),
      fitView: () => void commands.fitView(FIT_VIEW),
      zoomIn: () => void commands.zoomIn(),
      zoomOut: () => void commands.zoomOut(),
    });
    return () => props.onApi(null);
  });
  return null;
}

/** The node graph. Drop a palette node on it, drag to connect, double-click to configure. */
export function FlowCanvas(props: {
  onApi: (api: CanvasApi | null) => void;
  /** Called after "Tidy up" moved the nodes, so the view can re-fit. */
  onTidied: () => void;
  /** Opens the node picker (the pane context menu's "Add node"). */
  onAddNode: () => void;
  /** Adds a sticky note at the middle of the view. */
  onAddNote: () => void;
  /** Called with the node type and flow position of a palette drop. */
  onDropNode: (type: string, screen: XYPosition) => void;
}) {
  const auth = useAuth();
  const editor = useEditor();
  const editable = () => canEdit(auth.activeRole());
  /** Right-clicking one of several selected nodes acts on the whole selection. */
  const selectedNodeIds = (t: ContextTarget): string[] => {
    if (t.kind !== "node") return [];
    const picked = editor.nodes.filter((n) => n.selected).map((n) => n.id);
    return picked.includes(t.id) ? picked : [t.id];
  };
  const targetNode = () => {
    const t = target();
    return t.kind === "node"
      ? editor.nodes.find((n) => n.id === t.id)
      : undefined;
  };
  const targetIsNote = () => {
    const node = targetNode();
    return node ? isStickyNote(node) : false;
  };
  /** Every picked node is already off, so the item offers to turn them on. */
  const targetIsOff = () => {
    const t = target();
    const ids = new Set(selectedNodeIds(t));
    const picked = editor.nodes.filter((n) => ids.has(n.id));
    return picked.length > 0 && picked.every(isNodeDisabled);
  };
  let justDragged = false;
  const [target, setTarget] = createSignal<ContextTarget>({ kind: "pane" });

  /** Finds the node or connection under a right-click from the DOM. */
  const targetOf = (el: EventTarget | null): ContextTarget => {
    const node = (el as Element | null)?.closest?.(".solid-flow__node");
    const nodeId = node?.getAttribute("data-id");
    if (nodeId) return { kind: "node", id: nodeId };
    const edge = (el as Element | null)?.closest?.(".solid-flow__edge");
    const edgeId = edge?.getAttribute("data-id");
    if (edgeId) return { kind: "edge", id: edgeId };
    return { kind: "pane" };
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger
        disabled={!editable()}
        class="relative block h-full min-w-0 flex-1 select-none"
        onContextMenu={(e) => {
          const next = targetOf(e.target);
          setTarget(next);
          // Right-click selects what it lands on, like every file manager.
          if (next.kind === "node") editor.selectNode(next.id);
        }}
        onDragOver={(e) => {
          if (!editable() || !e.dataTransfer?.types.includes(NODE_DRAG_TYPE))
            return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }}
        onDrop={(e) => {
          if (!editable()) return;
          const type = e.dataTransfer?.getData(NODE_DRAG_TYPE);
          if (!type) return;
          e.preventDefault();
          props.onDropNode(type, { x: e.clientX, y: e.clientY });
        }}
      >
        <SolidFlow
          nodes={editor.nodes}
          edges={editor.edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          // MIT-licensed library; the corner credit costs canvas room.
          proOptions={{ hideAttribution: true }}
          fitViewOptions={FIT_VIEW}
          minZoom={0.1}
          // A drop this close to a handle connects to it.
          connectionRadius={CONNECTION_RADIUS_PX}
          snapGrid={[20, 20]}
          forceColorMode={theme()}
          // Delete/Backspace is handled by the page so undo history stays in one place.
          deleteKey={null}
          // Off-screen nodes and edges are not mounted: large flows stay responsive.
          onlyRenderVisibleElements
          nodesDraggable={editable()}
          nodesConnectable={editable()}
          elementsSelectable={true}
          // Animated dashes cost a CSS animation per edge; keep them for small graphs.
          defaultEdgeOptions={{
            type: "q8edge",
            animated: editor.edges.length <= 40,
          }}
          // Shift (or Ctrl/Cmd) click adds to the selection; Shift-drag boxes nodes.
          multiSelectionKey={["Shift", "Meta", "Control"]}
          onConnect={(connection) => editor.connect(connection)}
          onConnectEnd={(_event, state) => {
            // Dropped on empty canvas from an output: choose the next node there.
            if (
              editable() &&
              state.fromHandle &&
              state.fromHandle.type === "source" &&
              state.isValid !== true &&
              state.toHandle === null
            ) {
              editor.requestAddAfter(
                state.fromNode.id,
                state.fromHandle.id ?? "",
              );
            }
          }}
          onReconnect={(oldEdge, connection) =>
            editor.reconnectEdge(oldEdge.id, connection)
          }
          onReconnectEnd={(_event, edge, _type, state) => {
            // An end dragged off its handle and dropped on empty canvas disconnects.
            if (state.isValid !== true && state.toHandle === null) {
              deleteEdges(editor, [edge.id]);
            }
          }}
          onEdgePointerEnter={({ edge }) => hoveredEdge.enter(edge.id)}
          onEdgePointerLeave={() => hoveredEdge.leave()}
          onNodeDragStart={() => {
            justDragged = true;
            editor.beginMove();
          }}
          onNodeDragStop={() => {
            editor.endMove();
            // The click that follows a drag arrives right after the pointer is released.
            setTimeout(() => {
              justDragged = false;
            }, 80);
          }}
          onNodeClick={({ node, event }) => {
            // Modifier clicks build a multi-selection; the canvas owns that.
            if (isMultiKey(event)) return;
            // A click on the node that is already selected opens it — unless it
            // ended a drag, which also lands here.
            const open =
              editable() &&
              !justDragged &&
              editor.meta.selectedNodeId === node.id &&
              !editor.meta.configOpen;
            editor.selectNode(node.id);
            if (open) editor.openConfig(node.id);
          }}
          onNodeDoubleClick={({ node }) => {
            if (editable()) editor.openConfig(node.id);
          }}
          onPaneClick={() => editor.selectNode(null)}
        >
          <CanvasBridge onApi={props.onApi} />
          <Background gap={20} size={1} />
          <Controls position="bottom-left">
            <Show when={editable()}>
              <ControlButton
                aria-label="Auto-arrange"
                aria-pressed={autoArrange() ? "true" : "false"}
                title={
                  autoArrange()
                    ? "Auto-arrange is on: the flow tidies itself when you connect or delete nodes"
                    : "Auto-arrange is off"
                }
                onClick={() => {
                  setAutoArrange(!autoArrange());
                  if (autoArrange()) {
                    editor.tidyUp();
                    queueMicrotask(() => props.onTidied());
                  }
                }}
              >
                <WandSparkles class="q8-control-icon" />
              </ControlButton>
              <ControlButton
                aria-label="Tidy up"
                title="Tidy up: arrange nodes in columns"
                onClick={() => {
                  editor.tidyUp();
                  queueMicrotask(() => props.onTidied());
                }}
              >
                <LayoutGrid class="q8-control-icon" />
              </ControlButton>
            </Show>
            <ControlButton
              aria-label={minimap() ? "Hide mini-map" : "Show mini-map"}
              aria-pressed={minimap() ? "true" : "false"}
              title={minimap() ? "Hide mini-map" : "Show mini-map"}
              onClick={() => setMinimap(!minimap())}
            >
              <MapIcon class="q8-control-icon" />
            </ControlButton>
          </Controls>
          <Show when={minimap()}>
            <MiniMap pannable zoomable />
          </Show>
        </SolidFlow>
      </ContextMenuTrigger>
      <ContextMenuContent class="w-56">
        <Show when={target().kind === "node"}>
          <Show when={!targetIsNote()}>
            <ContextMenuItem
              onClick={() => editor.openConfig((target() as { id: string }).id)}
            >
              <Pencil /> Open
              <ContextMenuShortcut>Enter</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => editor.toggleDisabled(selectedNodeIds(target()))}
            >
              {targetIsOff() ? <Power /> : <PowerOff />}
              {targetIsOff() ? "Activate" : "Deactivate"}
              <ContextMenuShortcut>D</ContextMenuShortcut>
            </ContextMenuItem>
          </Show>
          <ContextMenuItem
            onClick={() =>
              editor.duplicateNodes([(target() as { id: string }).id])
            }
          >
            <Copy /> Duplicate
            <ContextMenuShortcut>Ctrl+D</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            variant="destructive"
            onClick={() => deleteNodes(editor, selectedNodeIds(target()))}
          >
            <Trash2 /> Delete
            <ContextMenuShortcut>Del</ContextMenuShortcut>
          </ContextMenuItem>
        </Show>
        <Show when={target().kind === "edge"}>
          <ContextMenuItem
            onClick={() =>
              editor.requestInsertOn((target() as { id: string }).id)
            }
          >
            <Plus /> Insert node
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            variant="destructive"
            onClick={() =>
              deleteEdges(editor, [(target() as { id: string }).id])
            }
          >
            <Trash2 /> Delete connection
            <ContextMenuShortcut>Del</ContextMenuShortcut>
          </ContextMenuItem>
        </Show>
        <Show when={target().kind === "pane"}>
          <ContextMenuItem onClick={() => props.onAddNode()}>
            <Plus /> Add node
            <ContextMenuShortcut>Ctrl+K</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onClick={() => props.onAddNote()}>
            <StickyNoteIcon /> Add sticky note
            <ContextMenuShortcut>Shift+S</ContextMenuShortcut>
          </ContextMenuItem>
        </Show>
      </ContextMenuContent>
    </ContextMenu>
  );
}
