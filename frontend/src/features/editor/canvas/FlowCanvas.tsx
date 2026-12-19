import {
  Background,
  Controls,
  MiniMap,
  SolidFlow,
  type XYPosition,
  useSolidFlow,
} from "@dschz/solid-flow";
import { onSettled } from "solid-js";
import { Q8Node } from "~/features/editor/nodes/Q8Node";
import { canEdit } from "~/lib/returnTo";
import { useAuth } from "~/state/auth";
import { type Viewport, useEditor } from "~/state/editor";
import { theme } from "~/state/theme";

/** What the page needs from the running canvas. */
export interface CanvasApi {
  screenToFlowPosition: (point: XYPosition) => XYPosition;
  getViewport: () => Viewport;
  fitView: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
}

/** MIME type the palette puts on a dragged node type. */
export const NODE_DRAG_TYPE = "application/q8run-node";

const nodeTypes = { q8node: Q8Node };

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
      fitView: () => void commands.fitView({ padding: 0.2, maxZoom: 1 }),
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
  /** Called with the node type and flow position of a palette drop. */
  onDropNode: (type: string, screen: XYPosition) => void;
}) {
  const auth = useAuth();
  const editor = useEditor();
  const editable = () => canEdit(auth.activeRole());

  return (
    <div
      class="relative h-full min-w-0 flex-1"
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
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        minZoom={0.1}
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
        defaultEdgeOptions={{ animated: editor.edges.length <= 40 }}
        onConnect={(connection) => editor.connect(connection)}
        onNodeDragStart={() => editor.beginMove()}
        onNodeDragStop={() => editor.endMove()}
        onNodeClick={({ node }) => editor.selectNode(node.id)}
        onNodeDoubleClick={({ node }) => {
          if (editable()) editor.openConfig(node.id);
        }}
        onPaneClick={() => editor.selectNode(null)}
      >
        <CanvasBridge onApi={props.onApi} />
        <Background gap={20} size={1} />
        <Controls showLock={false} />
        <MiniMap pannable zoomable />
      </SolidFlow>
    </div>
  );
}
