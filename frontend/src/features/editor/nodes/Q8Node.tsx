import { Handle, type NodeProps, Position } from "@dschz/solid-flow";
import { Copy, Pencil, Plus, Power, PowerOff, Trash2 } from "@lucide/solid";
import type { JSX } from "@solidjs/web";
import { For, Show, createMemo } from "solid-js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { hoveredNode } from "~/features/editor/canvas/canvasHover";
import { deleteNodes } from "~/features/editor/canvas/deleteActions";
import { NODE_ICON_MAP } from "~/lib/nodeDefinitions";
import { nodeSubtitle } from "~/lib/nodeSubtitle";
import { canEdit } from "~/lib/returnTo";
import { cn } from "~/lib/utils";
import { useAuth } from "~/state/auth";
import { useEditor } from "~/state/editor";
import {
  CATEGORY_COLORS,
  ERROR_PORT_COLOR,
  type NodeStatus,
  PORT_COLORS,
  type PortDefinition,
  type Q8NodeData,
} from "~/types/flow";

/*
 * Layout (px): an n8n-style tile, 64 wide and at least 64 tall; it grows by
 * PORT_STEP per port beyond two so the dots stay apart. The title sits below
 * the tile and port names beside their dots (only when there are several).
 */
const TILE = 64;
const PORT_STEP = 24;

const tileHeight = (ports: number) => Math.max(TILE, ports * PORT_STEP + 16);

/** Vertical position of port `index` of `count`, evenly spaced. */
const portTop = (index: number, count: number) =>
  `${((index + 1) / (count + 1)) * 100}%`;

const STATUS_RING: Record<NodeStatus, string> = {
  idle: "border-border",
  running: "border-info q8-node-running",
  success: "border-success",
  error: "border-error",
  disabled: "border-border opacity-50",
  waiting_external: "border-warning",
};

const STATUS_BADGE: Record<
  NodeStatus,
  { label: string; class: string } | null
> = {
  idle: null,
  disabled: null,
  running: { label: "Running", class: "bg-info text-info-foreground" },
  success: { label: "Done", class: "bg-success text-success-foreground" },
  error: { label: "Error", class: "bg-error text-error-foreground" },
  waiting_external: {
    label: "Waiting",
    class: "bg-warning text-warning-foreground",
  },
};

function portColor(port: PortDefinition): string {
  if (port.id === "error" || port.id === "reject") return ERROR_PORT_COLOR;
  return (PORT_COLORS as Record<string, string>)[port.type] ?? PORT_COLORS.any;
}

const handleStyle = (port: PortDefinition, index: number, count: number) => ({
  top: portTop(index, count),
  background: portColor(port),
  width: "10px",
  height: "10px",
  border: "2px solid var(--card)",
});

function ToolbarButton(props: {
  label: string;
  shortcut: string;
  danger?: boolean;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={(p) => (
          <button
            {...p}
            type="button"
            aria-label={props.label}
            class={cn(
              "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none",
              props.danger &&
                "hover:bg-error hover:text-error-foreground focus-visible:bg-error focus-visible:text-error-foreground",
            )}
            onClick={(e) => {
              e.stopPropagation();
              props.onClick();
            }}
          />
        )}
      >
        {props.children}
      </TooltipTrigger>
      <TooltipContent>
        {props.label} ({props.shortcut})
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * One flow node, n8n style: an icon tile with the title and a one-line summary
 * below it, port dots on its sides, run status as the border and a badge, and a
 * "+" next to an unconnected output to chain the next node. A node with no
 * input (a trigger) has the half-round left side.
 */
export function Q8Node(props: NodeProps<Q8NodeData, "q8node">) {
  const auth = useAuth();
  const editor = useEditor();
  const editable = () => canEdit(auth.activeRole());

  const inputs = () =>
    Array.isArray(props.data?.inputs) ? props.data.inputs : [];
  const outputs = () =>
    Array.isArray(props.data?.outputs) ? props.data.outputs : [];
  const height = () => tileHeight(Math.max(inputs().length, outputs().length));
  const color = () =>
    (CATEGORY_COLORS as Record<string, string>)[
      props.data?.category ?? "process"
    ] ?? CATEGORY_COLORS.plugin;
  const Icon = () => NODE_ICON_MAP[props.data?.icon ?? "Code"];
  const status = (): NodeStatus => editor.meta.nodeStatus[props.id] ?? "idle";
  const off = () => props.data?.disabled === true;
  const badge = () =>
    off()
      ? { label: "Off", class: "bg-muted text-muted-foreground" }
      : STATUS_BADGE[status()];
  const subtitle = createMemo(() =>
    nodeSubtitle(props.data?.type ?? "node", props.data?.config),
  );
  /** Triggers (no inputs) are half-round on the left, like n8n's. */
  const trigger = () => inputs().length === 0 && outputs().length > 0;
  const toolbarVisible = createMemo(
    () =>
      hoveredNode.id() === props.id || editor.meta.selectedNodeId === props.id,
  );
  const connectedSources = (portId: string) =>
    editor.connectedOutputs().has(`${props.id}:${portId}`);

  return (
    <div
      class={cn(
        "group/node relative w-16 cursor-pointer border-2 bg-card text-card-foreground shadow-sm transition-shadow",
        trigger() ? "q8-trigger-tile" : "rounded-lg",
        STATUS_RING[status()],
        off() && "border-dashed opacity-60",
        props.selected &&
          "ring-2 ring-primary ring-offset-1 ring-offset-background",
      )}
      style={{ height: `${height()}px` }}
      data-testid={`node-${props.id}`}
      onPointerEnter={() => hoveredNode.enter(props.id)}
      onPointerLeave={() => hoveredNode.leave()}
      data-status={status()}
      data-disabled={off() ? "true" : undefined}
    >
      <Show when={badge()}>
        {(b) => (
          <span
            class={cn(
              "absolute -top-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full px-2 py-px text-xs font-semibold uppercase tracking-wide shadow",
              b().class,
            )}
          >
            {b().label}
          </span>
        )}
      </Show>
      <Show when={editable() && toolbarVisible()}>
        <div
          role="toolbar"
          aria-label={`${props.data?.label ?? "Node"} actions`}
          class="nodrag absolute -top-10 left-1/2 z-20 flex -translate-x-1/2 gap-0.5 rounded-lg border bg-popover p-0.5 text-popover-foreground shadow-md"
          onPointerEnter={() => hoveredNode.enter(props.id)}
          onPointerLeave={() => hoveredNode.leave()}
        >
          <ToolbarButton
            label="Open"
            shortcut="Enter"
            onClick={() => editor.openConfig(props.id)}
          >
            <Pencil class="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            label={off() ? "Activate" : "Deactivate"}
            shortcut="D"
            onClick={() => editor.toggleDisabled([props.id])}
          >
            {off() ? <Power class="size-3.5" /> : <PowerOff class="size-3.5" />}
          </ToolbarButton>
          <ToolbarButton
            label="Duplicate"
            shortcut="Ctrl+D"
            onClick={() => editor.duplicateNodes([props.id])}
          >
            <Copy class="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            label="Delete"
            shortcut="Del"
            danger
            onClick={() => {
              hoveredNode.clear();
              deleteNodes(editor, [props.id]);
            }}
          >
            <Trash2 class="size-3.5" />
          </ToolbarButton>
        </div>
      </Show>

      <div
        class={cn(
          "flex size-full items-center justify-center",
          trigger() ? "q8-trigger-tile-inner" : "rounded-md",
        )}
        style={{ color: color() }}
      >
        {(() => {
          const I = Icon();
          return I ? <I size={28} /> : null;
        })()}
      </div>
      <div class="pointer-events-none absolute top-full left-1/2 mt-2 w-40 -translate-x-1/2 text-center">
        <p class="line-clamp-2 text-sm font-medium">
          {props.data?.label ?? props.data?.type ?? "Node"}
        </p>
        <p class="truncate text-xs text-muted-foreground" title={subtitle()}>
          {subtitle()}
        </p>
      </div>

      <For each={inputs()}>
        {(port, i) => (
          <>
            <Handle
              type="target"
              position={Position.Left}
              id={port.id}
              title={port.name}
              style={handleStyle(port, i(), inputs().length)}
            />
            <Show when={inputs().length > 1}>
              <span
                class="pointer-events-none absolute right-full mr-3 -translate-y-1/2 text-xs text-muted-foreground"
                style={{ top: portTop(i(), inputs().length) }}
              >
                {port.name}
              </span>
            </Show>
          </>
        )}
      </For>
      <For each={outputs()}>
        {(port, i) => (
          <>
            <Handle
              type="source"
              position={Position.Right}
              id={port.id}
              title={port.name}
              style={handleStyle(port, i(), outputs().length)}
            />
            {/* Port name, and "+" next to an unconnected output to add the next node. */}
            <div
              class="absolute left-full flex -translate-y-1/2 items-center gap-1.5 pl-3"
              style={{ top: portTop(i(), outputs().length) }}
            >
              <Show when={outputs().length > 1}>
                <span
                  class={cn(
                    "pointer-events-none text-xs",
                    port.id === "error" || port.id === "reject"
                      ? "text-error"
                      : "text-muted-foreground",
                  )}
                >
                  {port.name}
                </span>
              </Show>
              <Show when={editable() && !connectedSources(port.id)}>
                <button
                  type="button"
                  aria-label={`Add node after ${port.name}`}
                  title={`Add node after ${port.name}`}
                  class="nodrag flex size-4 items-center justify-center rounded-full border bg-card text-muted-foreground opacity-0 shadow transition-opacity hover:bg-primary hover:text-primary-foreground focus-visible:opacity-100 group-hover/node:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation();
                    editor.requestAddAfter(props.id, port.id);
                  }}
                >
                  <Plus class="size-3" />
                </button>
              </Show>
            </div>
          </>
        )}
      </For>
    </div>
  );
}
