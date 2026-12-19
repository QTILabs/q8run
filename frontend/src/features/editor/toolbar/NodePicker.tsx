import { For, createMemo } from "solid-js";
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
import { groupDefinitions } from "~/lib/paletteGroups";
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
  // The command list filters itself; group with an empty query.
  const groups = createMemo(() => groupDefinitions(definitions(), ""));
  const byType = () => new Map(definitions().map((d) => [d.type, d]));

  return (
    <CommandDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.title ?? "Add node"}
      description="Search for a node to add to the flow"
    >
      <Command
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
          <For each={groups()}>
            {(group) => (
              <CommandGroup>
                <CommandGroupLabel>{group.label}</CommandGroupLabel>
                <For each={group.nodes}>
                  {(def) => {
                    const Icon = NODE_ICON_MAP[def.icon];
                    return (
                      <CommandItem value={def.type}>
                        <span style={{ color: CATEGORY_COLORS[def.category] }}>
                          {Icon ? <Icon size={14} /> : null}
                        </span>
                        <span class="font-medium">{def.label}</span>
                        <span class="truncate text-muted-foreground">
                          {def.description}
                        </span>
                      </CommandItem>
                    );
                  }}
                </For>
              </CommandGroup>
            )}
          </For>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
