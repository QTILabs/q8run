import { Search } from "@lucide/solid";
import { For, Show, createMemo, createSignal } from "solid-js";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { NODE_DRAG_TYPE } from "~/features/editor/canvas/FlowCanvas";
import { NODE_ICON_MAP, type NodeDefinition } from "~/lib/nodeDefinitions";
import { groupDefinitions, rankDefinitions } from "~/lib/paletteGroups";
import { useNodeDefinitions } from "~/queries/hooks";
import { CATEGORY_COLORS } from "~/types/flow";

/** One palette entry: drag it onto the canvas or click to add it. */
export function PaletteNode(props: {
  def: NodeDefinition;
  onAdd: (def: NodeDefinition) => void;
}) {
  const color = () => CATEGORY_COLORS[props.def.category];
  const Icon = () => NODE_ICON_MAP[props.def.icon];
  return (
    <button
      type="button"
      draggable="true"
      class="flex w-full cursor-grab items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent active:cursor-grabbing"
      title={props.def.description}
      onDragStart={(e) => {
        e.dataTransfer?.setData(NODE_DRAG_TYPE, props.def.type);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => props.onAdd(props.def)}
    >
      <span
        class="flex size-7 shrink-0 items-center justify-center rounded"
        style={{ "background-color": `${color()}22`, color: color() }}
      >
        {(() => {
          const I = Icon();
          return I ? <I size={14} /> : null;
        })()}
      </span>
      <span class="min-w-0">
        <span class="block truncate text-xs font-medium">
          {props.def.label}
        </span>
        <span class="block truncate text-[10px] text-muted-foreground">
          {props.def.description}
        </span>
      </span>
    </button>
  );
}

/** Left sidebar: searchable, grouped node list (drag or click to add). */
export function NodePalette(props: { onAdd: (def: NodeDefinition) => void }) {
  const [query, setQuery] = createSignal("");
  const { definitions, pluginStatus, retryPlugins } = useNodeDefinitions();
  const searching = () => query().trim() !== "";
  // Searching lists matches by relevance; otherwise nodes sit in their sections.
  const ranked = createMemo(() => rankDefinitions(definitions(), query()));
  const groups = createMemo(() => groupDefinitions(definitions(), ""));

  return (
    <aside
      class="flex h-full w-64 shrink-0 flex-col border-r bg-card"
      aria-label="Node palette"
    >
      <div class="border-b p-2">
        <div class="relative">
          <Search class="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search nodes"
            placeholder="Search nodes…"
            class="pl-7"
            value={query()}
            onValueChange={setQuery}
          />
        </div>
        <p class="mt-1.5 px-0.5 text-[10px] text-muted-foreground">
          Drag onto the canvas, click to add, or press Ctrl/⌘ K.
        </p>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto p-2">
        <Show when={pluginStatus() === "error"}>
          <div
            role="alert"
            class="mb-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-[11px]"
          >
            Plugin nodes could not be loaded.
            <Button
              size="xs"
              variant="outline"
              class="ml-2"
              onClick={retryPlugins}
            >
              Retry
            </Button>
          </div>
        </Show>
        <Show
          when={searching() ? ranked().length > 0 : groups().length > 0}
          fallback={
            <p class="px-2 py-6 text-center text-xs text-muted-foreground">
              No nodes match “{query()}”.
            </p>
          }
        >
          <Show
            when={searching()}
            fallback={
              <For each={groups()}>
                {(group) => (
                  <section class="mb-3">
                    <h3 class="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {group.label}
                    </h3>
                    <For each={group.nodes}>
                      {(def) => <PaletteNode def={def} onAdd={props.onAdd} />}
                    </For>
                  </section>
                )}
              </For>
            }
          >
            <section class="mb-3">
              <h3 class="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Best matches
              </h3>
              <For each={ranked()}>
                {(def) => <PaletteNode def={def} onAdd={props.onAdd} />}
              </For>
            </section>
          </Show>
        </Show>
      </div>
    </aside>
  );
}
