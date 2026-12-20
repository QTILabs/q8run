import {
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  StickyNote as StickyNoteIcon,
} from "@lucide/solid";
import type { JSX } from "@solidjs/web";
import type { Component } from "solid-js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

function RailButton(props: {
  label: string;
  shortcut?: string;
  pressed?: boolean;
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
            aria-pressed={
              props.pressed === undefined
                ? undefined
                : props.pressed
                  ? "true"
                  : "false"
            }
            class={cn(
              "flex size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none",
              props.pressed && "bg-accent text-accent-foreground",
            )}
            onClick={props.onClick}
          />
        )}
      >
        {props.children}
      </TooltipTrigger>
      <TooltipContent side="right">
        {props.label}
        {props.shortcut ? ` (${props.shortcut})` : ""}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The slim strip that stays at the left edge of the canvas when the node list
 * is collapsed, so the list is never hidden: open it, add a node, add a note.
 */
export const NodeRail: Component<{
  open: boolean;
  onToggle: () => void;
  onAddNode: () => void;
  onAddNote: () => void;
}> = (props) => (
  <nav
    class="flex w-12 shrink-0 flex-col items-center gap-1 border-r bg-card py-2"
    aria-label="Node tools"
  >
    <RailButton
      label={props.open ? "Hide node list" : "Show node list"}
      pressed={props.open}
      onClick={props.onToggle}
    >
      {props.open ? (
        <PanelLeftClose class="size-4" />
      ) : (
        <PanelLeftOpen class="size-4" />
      )}
    </RailButton>
    <RailButton label="Add node" shortcut="Ctrl+K" onClick={props.onAddNode}>
      <Plus class="size-4" />
    </RailButton>
    <RailButton
      label="Add sticky note"
      shortcut="Shift+S"
      onClick={props.onAddNote}
    >
      <StickyNoteIcon class="size-4" />
    </RailButton>
  </nav>
);
