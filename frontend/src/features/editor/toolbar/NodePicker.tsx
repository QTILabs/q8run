import { For, Show, createMemo, createSignal } from "solid-js";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "~/components/ui/command";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { NODE_ICON_MAP, type NodeDefinition } from "~/lib/nodeDefinitions";
import { groupDefinitions, rankDefinitions } from "~/lib/paletteGroups";
import { readRecentNodes, rememberNode } from "~/lib/recentNodes";
import { useNodeDefinitions } from "~/queries/hooks";
import { CATEGORY_COLORS } from "~/types/flow";

/**
 * The node creator: a panel that slides in from the right (Ctrl/⌘ K, the "+"
 * buttons, a connection dropped on empty canvas). Search ranks by relevance,
 * arrow keys move, Enter adds; with no query, recently used nodes come first.
 * Picking a node reports it through `onPick`.
 */
export function NodePicker(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (def: NodeDefinition) => void;
  title?: string;
}) {
  const { definitions } = useNodeDefinitions();
  const [query, setQuery] = createSignal("");
  // Ranked by relevance while searching (the list's own fuzzy filter would put
  // weak matches first); grouped by section when the search is empty.
  const ranked = createMemo(() => rankDefinitions(definitions(), query()));
  const groups = createMemo(() => groupDefinitions(definitions(), ""));
  const byType = () => new Map(definitions().map((d) => [d.type, d]));
  // Re-read each time the panel opens so a node picked a moment ago shows up.
  const recent = createMemo(() => {
    if (!props.open) return [];
    const known = byType();
    return readRecentNodes()
      .map((t) => known.get(t))
      .filter((d): d is NodeDefinition => d !== undefined);
  });

  const item = (def: NodeDefinition, prefix = "") => {
    const Icon = NODE_ICON_MAP[def.icon];
    return (
      <CommandItem value={`${prefix}${def.type}`}>
        <span style={{ color: CATEGORY_COLORS[def.category] }}>
          {Icon ? <Icon size={14} /> : null}
        </span>
        <span class="font-medium">{def.label}</span>
        <span class="truncate text-muted-foreground">{def.description}</span>
      </CommandItem>
    );
  };

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent class="gap-0 p-0 sm:max-w-md" showCloseButton={false}>
        <SheetHeader class="gap-1 border-b p-4">
          <SheetTitle>{props.title ?? "Add node"}</SheetTitle>
          <SheetDescription>
            Search for a node, or browse by group.
          </SheetDescription>
        </SheetHeader>
        <Command
          class="min-h-0 flex-1 rounded-none bg-transparent"
          filter={false}
          autoHighlight
          query={query()}
          onQueryChange={setQuery}
          onAction={(value: string) => {
            // Recent rows carry a prefix so their values stay unique in the list.
            const def = byType().get(value.replace(/^recent:/, ""));
            if (!def) return;
            rememberNode(def.type);
            props.onPick(def);
          }}
        >
          <CommandInput
            aria-label="Search nodes"
            placeholder="Search nodes by name or description…"
          />
          <CommandEmpty>No matching nodes.</CommandEmpty>
          <CommandList class="max-h-none min-h-0 flex-1">
            <Show
              when={query().trim() === ""}
              fallback={<For each={ranked()}>{(def) => item(def)}</For>}
            >
              <Show when={recent().length > 0}>
                <CommandGroup>
                  <CommandGroupLabel>Recently used</CommandGroupLabel>
                  <For each={recent()}>{(def) => item(def, "recent:")}</For>
                </CommandGroup>
              </Show>
              <For each={groups()}>
                {(group) => (
                  <CommandGroup>
                    <CommandGroupLabel>{group.label}</CommandGroupLabel>
                    <For each={group.nodes}>{(def) => item(def)}</For>
                  </CommandGroup>
                )}
              </For>
            </Show>
          </CommandList>
        </Command>
      </SheetContent>
    </Sheet>
  );
}
