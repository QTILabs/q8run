import {
  BaseEdge,
  EdgeLabel,
  type EdgeProps,
  EdgeReconnectAnchor,
  EdgeToolbar,
  getBezierPath,
} from "@dschz/solid-flow";
import { Plus, Trash2 } from "@lucide/solid";
import { Show, createMemo } from "solid-js";
import { canEdit } from "~/lib/returnTo";
import { useAuth } from "~/state/auth";
import { useEditor } from "~/state/editor";
import { useEngine } from "~/state/engine";
import { hoveredEdge } from "./canvasHover";
import { deleteEdges } from "./deleteActions";

/** Width of the invisible hit area around an edge (px): easy to point at, cheap to render. */
const INTERACTION_WIDTH = 20;

/**
 * A connection. Hover and selection styling is CSS (`.q8-edge` in globals.css);
 * the toolbar (insert a node / remove) and the end grips only exist for the one
 * edge that is hovered or selected.
 */
export function Q8Edge(props: EdgeProps) {
  const auth = useAuth();
  const editor = useEditor();
  const { engine } = useEngine();
  const editable = () => canEdit(auth.activeRole());

  const geometry = createMemo(() =>
    getBezierPath({
      sourceX: props.sourceX,
      sourceY: props.sourceY,
      sourcePosition: props.sourcePosition,
      targetX: props.targetX,
      targetY: props.targetY,
      targetPosition: props.targetPosition,
    }),
  );
  /** Messages the last run sent over this connection (n8n shows "1 item"). */
  const items = () =>
    engine.state.edgeItems[`${props.source}>${props.target}`] ?? 0;
  const hovered = createMemo(() => hoveredEdge.id() === props.id);
  const active = () => editable() && (hovered() || Boolean(props.selected));

  return (
    <>
      <BaseEdge
        id={props.id}
        path={geometry()[0]}
        markerEnd={props.markerEnd}
        markerStart={props.markerStart}
        interactionWidth={INTERACTION_WIDTH}
        class="q8-edge-path"
        style={props.style}
      />
      <Show when={items() > 0 && !active()}>
        <EdgeLabel
          x={geometry()[1]}
          y={geometry()[2]}
          transparent
          class="q8-edge-count"
        >
          {items() === 1 ? "1 item" : `${items()} items`}
        </EdgeLabel>
      </Show>
      <Show when={active()}>
        <EdgeToolbar
          x={geometry()[1]}
          y={geometry()[2]}
          isVisible
          onPointerEnter={() => hoveredEdge.enter(props.id)}
          onPointerLeave={() => hoveredEdge.leave()}
          class="q8-edge-toolbar"
        >
          <button
            type="button"
            class="q8-edge-action"
            aria-label="Insert node on connection"
            title="Insert node"
            onClick={(e) => {
              e.stopPropagation();
              editor.requestInsertOn(props.id);
            }}
          >
            <Plus class="size-3.5" />
          </button>
          <button
            type="button"
            class="q8-edge-action q8-edge-action-danger"
            aria-label="Delete connection"
            title="Delete connection (Del)"
            onClick={(e) => {
              e.stopPropagation();
              hoveredEdge.clear();
              deleteEdges(editor, [props.id]);
            }}
          >
            <Trash2 class="size-3.5" />
          </button>
        </EdgeToolbar>
      </Show>
      <Show when={editable() && props.selected}>
        <EdgeReconnectAnchor
          type="source"
          position={{ x: props.sourceX, y: props.sourceY }}
          class="q8-edge-grip"
        />
        <EdgeReconnectAnchor
          type="target"
          position={{ x: props.targetX, y: props.targetY }}
          class="q8-edge-grip"
        />
      </Show>
    </>
  );
}
