import { Handle, type NodeProps, Position } from "@dschz/solid-flow";
import { Plus, X } from "@lucide/solid";
import { For, Show } from "solid-js";
import { NODE_ICON_MAP } from "~/lib/nodeDefinitions";
import { canEdit } from "~/lib/returnTo";
import { cn } from "~/lib/utils";
import { useAuth } from "~/state/auth";
import { useEditor } from "~/state/editor";
import {
  CATEGORY_COLORS,
  type NodeStatus,
  PORT_COLORS,
  type PortDefinition,
  type Q8NodeData,
} from "~/types/flow";

/*
 * Layout (px): header 40 | type label 22 | one 22px row per port | pad 6.
 * Handle top = 40 + 22 + i * 22 + 11.
 */
const HEADER_H = 40;
const TYPE_H = 22;
const ROW_H = 22;
const PAD_BOTTOM = 6;

const STATUS_RING: Record<NodeStatus, string> = {
  idle: "border-border",
  running: "border-blue-500 q8-node-running",
  success: "border-emerald-500",
  error: "border-red-500",
  disabled: "border-border opacity-50",
  waiting_external: "border-amber-500",
};

const STATUS_BADGE: Record<
  NodeStatus,
  { label: string; class: string } | null
> = {
  idle: null,
  disabled: null,
  running: { label: "Running", class: "bg-blue-500 text-white" },
  success: { label: "Done", class: "bg-emerald-500 text-white" },
  error: { label: "Error", class: "bg-red-500 text-white" },
  waiting_external: { label: "Waiting", class: "bg-amber-500 text-black" },
};

function portColor(port: PortDefinition): string {
  if (port.id === "error" || port.id === "reject") return "#EF4444";
  return (PORT_COLORS as Record<string, string>)[port.type] ?? "#94A3B8";
}

const handleStyle = (port: PortDefinition, index: number) => ({
  top: `${HEADER_H + TYPE_H + index * ROW_H + ROW_H / 2}px`,
  background: portColor(port),
  width: "10px",
  height: "10px",
  border: "2px solid var(--card)",
});

/** One flow node: category header, typed port rows, run status, "+" to chain. */
export function Q8Node(props: NodeProps<Q8NodeData, "q8node">) {
  const auth = useAuth();
  const editor = useEditor();
  const editable = () => canEdit(auth.activeRole());

  const inputs = () =>
    Array.isArray(props.data?.inputs) ? props.data.inputs : [];
  const outputs = () =>
    Array.isArray(props.data?.outputs) ? props.data.outputs : [];
  const rows = () => Math.max(inputs().length, outputs().length);
  const color = () =>
    (CATEGORY_COLORS as Record<string, string>)[
      props.data?.category ?? "process"
    ] ?? "#6366f1";
  const Icon = () => NODE_ICON_MAP[props.data?.icon ?? "Code"];
  const status = (): NodeStatus => editor.meta.nodeStatus[props.id] ?? "idle";
  const badge = () => STATUS_BADGE[status()];
  const connectedSources = (portId: string) =>
    editor.edges.some(
      (e) => e.source === props.id && (e.sourceHandle ?? "") === portId,
    );

  return (
    <div
      class={cn(
        "group/node relative min-w-[190px] cursor-pointer rounded-lg border-2 bg-card text-card-foreground shadow-sm transition-shadow",
        STATUS_RING[status()],
        props.selected &&
          "ring-2 ring-primary ring-offset-1 ring-offset-background",
      )}
      data-testid={`node-${props.id}`}
      data-status={status()}
    >
      <Show when={badge()}>
        {(b) => (
          <span
            class={cn(
              "absolute -top-2.5 left-3 z-10 rounded-full px-2 py-px text-[9px] font-semibold uppercase tracking-wide shadow",
              b().class,
            )}
          >
            {b().label}
          </span>
        )}
      </Show>
      <Show when={editable()}>
        <button
          type="button"
          aria-label={`Delete ${props.data?.label ?? "node"}`}
          class="nodrag absolute -right-2 -top-2 z-10 flex size-5 items-center justify-center rounded-full bg-destructive text-white opacity-0 shadow transition-opacity focus-visible:opacity-100 group-hover/node:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            editor.removeNodes([props.id]);
          }}
        >
          <X class="size-3" />
        </button>
      </Show>

      <div
        class="flex items-center gap-2 rounded-t-md px-3"
        style={{ height: `${HEADER_H}px`, "background-color": `${color()}1f` }}
      >
        <div
          class="flex size-6 shrink-0 items-center justify-center rounded"
          style={{ "background-color": `${color()}33`, color: color() }}
        >
          {(() => {
            const I = Icon();
            return I ? <I size={14} /> : null;
          })()}
        </div>
        <span class="truncate text-xs font-medium">
          {props.data?.label ?? props.data?.type ?? "Node"}
        </span>
      </div>

      <div style={{ "padding-bottom": `${PAD_BOTTOM}px` }}>
        <div class="flex items-center px-3" style={{ height: `${TYPE_H}px` }}>
          <span class="font-mono text-[10px] text-muted-foreground">
            {props.data?.type ?? "node"}
          </span>
        </div>
        <For each={Array.from({ length: rows() }, (_, i) => i)}>
          {(i) => (
            <div
              class="flex items-center justify-between gap-4 px-3"
              style={{ height: `${ROW_H}px` }}
            >
              <span
                class="truncate font-mono text-[9px]"
                style={{
                  color: inputs()[i]
                    ? portColor(inputs()[i] as PortDefinition)
                    : "transparent",
                }}
              >
                {inputs()[i]?.name ?? ""}
              </span>
              <span
                class="truncate text-right font-mono text-[9px]"
                style={{
                  color: outputs()[i]
                    ? portColor(outputs()[i] as PortDefinition)
                    : "transparent",
                }}
              >
                {outputs()[i]?.name ?? ""}
              </span>
            </div>
          )}
        </For>
      </div>

      <For each={inputs()}>
        {(port, i) => (
          <Handle
            type="target"
            position={Position.Left}
            id={port.id}
            title={port.name}
            style={handleStyle(port, i())}
          />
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
              style={handleStyle(port, i())}
            />
            {/* "+" next to an unconnected output: add the next node here. */}
            <Show when={editable() && !connectedSources(port.id)}>
              <button
                type="button"
                aria-label={`Add node after ${port.name}`}
                title={`Add node after ${port.name}`}
                class="nodrag absolute z-10 flex size-4 items-center justify-center rounded-full border bg-card text-muted-foreground opacity-0 shadow transition-opacity hover:bg-primary hover:text-primary-foreground focus-visible:opacity-100 group-hover/node:opacity-100"
                style={{
                  top: `${HEADER_H + TYPE_H + i() * ROW_H + ROW_H / 2 - 8}px`,
                  right: "-30px",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  editor.requestAddAfter(props.id, port.id);
                }}
              >
                <Plus class="size-3" />
              </button>
            </Show>
          </>
        )}
      </For>
    </div>
  );
}
