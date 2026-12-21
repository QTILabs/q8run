import { Plus } from "@lucide/solid";
import { Show } from "solid-js";
import { cn } from "~/lib/utils";

/**
 * The port name and the "+" button beside an output handle. The box starts at
 * the node's edge, so it lies over the right half of the handle: it must not
 * take pointer events itself, or a drag that starts on the handle's right side
 * lands here and moves the node instead of drawing an edge.
 */
export function OutputAddon(props: {
  top: string;
  name: string;
  showName: boolean;
  isError: boolean;
  showAdd: boolean;
  onAdd: () => void;
}) {
  return (
    <div
      data-testid="output-addon"
      class="pointer-events-none absolute left-full flex -translate-y-1/2 items-center gap-1.5 pl-3"
      style={{ top: props.top }}
    >
      <Show when={props.showName}>
        <span
          class={cn(
            "whitespace-nowrap text-xs",
            props.isError ? "text-error" : "text-muted-foreground",
          )}
        >
          {props.name}
        </span>
      </Show>
      <Show when={props.showAdd}>
        <button
          type="button"
          aria-label={`Add node after ${props.name}`}
          title={`Add node after ${props.name}`}
          class="nodrag pointer-events-auto flex size-4 items-center justify-center rounded-full border bg-card text-muted-foreground opacity-0 shadow transition-opacity hover:bg-primary hover:text-primary-foreground focus-visible:opacity-100 group-hover/node:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            props.onAdd();
          }}
        >
          <Plus class="size-3" />
        </button>
      </Show>
    </div>
  );
}
