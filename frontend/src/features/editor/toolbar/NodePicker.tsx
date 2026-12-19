import { For, Show, createMemo, createSignal } from "solid-js";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "~/components/ui/command";
import { NODE_ICON_MAP, type NodeDefinition } from "~/lib/nodeDefinitions";
import { groupDefinitions, rankDefinitions } from "~/lib/paletteGroups";
import { useNodeDefinitions } from "~/queries/hooks";
import { CATEGORY_COLORS } from "~/types/flow";

/**
 * Command-palette style node picker (Ctrl/⌘ K, and the "+" on an output
 * handle). Picking a node reports it through `onPick`.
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

  const item = (def: NodeDefinition) => {
    const Icon = NODE_ICON_MAP[def.icon];
    return (
      <CommandItem value={def.type}>
        <span style={{ color: CATEGORY_COLORS[def.category] }}>
          {Icon ? <Icon size={14} /> : null}
        </span>
        <span class="font-medium">{def.label}</span>
        <span class="truncate text-muted-foreground">{def.description}</span>
      </CommandItem>
    );
  };

  return (
    <CommandDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.title ?? "Add node"}
      description="Search for a node to add to the flow"
    >
      <Command
        filter={false}
        autoHighlight
        query={query()}
        onQueryChange={setQuery}
        onAction={(value: string) => {
          const def = byType().get(value);
          if (def) props.onPick(def);
        }}
      >
        <CommandInput
          aria-label="Search nodes"
          placeholder="Search nodes by name or description…"
        />
        <CommandEmpty>No matching nodes.</CommandEmpty>
        <CommandList class="max-h-80">
          <Show
            when={query().trim() === ""}
            fallback={<For each={ranked()}>{(def) => item(def)}</For>}
          >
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
    </CommandDialog>
  );
}
