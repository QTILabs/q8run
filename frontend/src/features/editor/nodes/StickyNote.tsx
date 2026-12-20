import { type NodeProps, NodeResizer } from "@dschz/solid-flow";
import { Show, createSignal } from "solid-js";
import { canEdit } from "~/lib/returnTo";
import {
  STICKY_COLORS,
  STICKY_MIN,
  type StickyColor,
  stickyColor,
} from "~/lib/stickyNote";
import { cn } from "~/lib/utils";
import { useAuth } from "~/state/auth";
import { useEditor } from "~/state/editor";
import type { Q8NodeData } from "~/types/flow";

const COLOR_CLASS: Record<StickyColor, string> = {
  neutral: "border-border bg-muted",
  info: "border-info bg-info/15",
  success: "border-success bg-success/15",
  warning: "border-warning bg-warning/15",
};

const SWATCH_CLASS: Record<StickyColor, string> = {
  neutral: "bg-muted-foreground",
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
};

/**
 * A canvas annotation: resizable text on a coloured card. It has no ports and
 * the server never runs it, so it is only there to explain the flow.
 */
export function StickyNote(props: NodeProps<Q8NodeData, "sticky">) {
  const auth = useAuth();
  const editor = useEditor();
  const editable = () => canEdit(auth.activeRole());
  const [editing, setEditing] = createSignal(false);

  const config = () => props.data?.config ?? {};
  const content = () =>
    typeof config().content === "string" ? (config().content as string) : "";
  const color = () => stickyColor(config());

  const update = (patch: Record<string, unknown>) =>
    editor.updateNodeData(props.id, { config: { ...config(), ...patch } });

  const commit = (value: string) => {
    setEditing(false);
    if (value !== content()) update({ content: value });
  };

  return (
    <div
      class={cn(
        "relative flex size-full flex-col rounded-lg border-2 p-3 text-sm text-foreground",
        COLOR_CLASS[color()],
        props.selected &&
          "ring-2 ring-primary ring-offset-1 ring-offset-background",
      )}
      data-testid={`note-${props.id}`}
      onDblClick={() => editable() && setEditing(true)}
    >
      <Show when={editable()}>
        <NodeResizer
          visible={props.selected}
          minWidth={STICKY_MIN.width}
          minHeight={STICKY_MIN.height}
          onResizeStart={() => editor.beginMove()}
          onResizeEnd={() => editor.endMove()}
        />
      </Show>
      <Show when={editable() && props.selected}>
        <div
          role="toolbar"
          aria-label="Note colour"
          class="nodrag absolute -top-9 right-0 z-20 flex gap-1.5 rounded-lg border bg-popover p-1.5 shadow-md"
        >
          {STICKY_COLORS.map((name) => (
            <button
              type="button"
              aria-label={`Note colour: ${name}`}
              aria-pressed={color() === name ? "true" : "false"}
              class={cn(
                "size-4 rounded-full border-2 border-popover outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
                SWATCH_CLASS[name],
                color() === name && "ring-2 ring-foreground",
              )}
              onClick={(e) => {
                e.stopPropagation();
                update({ color: name });
              }}
            />
          ))}
        </div>
      </Show>
      <Show
        when={editing()}
        fallback={
          <p class="size-full overflow-hidden whitespace-pre-wrap wrap-break-word">
            {content() || (
              <span class="text-muted-foreground">
                {editable() ? "Double-click to write a note" : "Empty note"}
              </span>
            )}
          </p>
        }
      >
        <textarea
          class="nodrag nowheel nopan size-full resize-none bg-transparent outline-none"
          aria-label="Note text"
          value={content()}
          ref={(el: HTMLTextAreaElement) =>
            queueMicrotask(() => {
              el.focus();
              el.setSelectionRange(el.value.length, el.value.length);
            })
          }
          onBlur={(e) => commit(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") commit(e.currentTarget.value);
          }}
        />
      </Show>
    </div>
  );
}
