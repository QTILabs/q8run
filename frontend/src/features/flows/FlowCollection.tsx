import {
  Clock,
  Download,
  EllipsisVertical,
  ExternalLink,
  Play,
  Square,
  Trash2,
} from "@lucide/solid";
import { For, Show } from "solid-js";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import type { FlowSummary } from "~/lib/schemas";
import { cn } from "~/lib/utils";

/** Badge colors per (last-execution) status. */
const STATUS_BADGE: Record<string, string> = {
  running: "bg-info/12 text-info",
  completed: "bg-success/12 text-success",
  error: "bg-error/12 text-error",
  interrupted: "bg-error/12 text-error",
};

export interface FlowActions {
  run: (flow: FlowSummary) => void;
  stop: (flow: FlowSummary) => void;
  export: (flow: FlowSummary) => void;
  remove: (flow: FlowSummary) => void;
}

interface CollectionProps {
  flows: FlowSummary[];
  view: "table" | "cards";
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onToggleAll: (all: boolean) => void;
  editable: boolean;
  isQueued: (id: string) => boolean;
  actions: FlowActions;
}

// One compact format for every timestamp in the list: "Dec 18, 2026".
const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const DATE_TIME = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const date = (iso: string) => DATE.format(new Date(iso));
const dateTime = (iso: string | null) =>
  iso ? DATE_TIME.format(new Date(iso)) : "Never";

function StatusBadges(props: { flow: FlowSummary; queued: boolean }) {
  return (
    <span class="flex items-center gap-1">
      <Show when={props.queued}>
        <Badge class="bg-warning/12 text-warning">queued</Badge>
      </Show>
      <Show when={props.flow.deployed}>
        <Badge class="bg-success/12 text-success">live</Badge>
      </Show>
      <Badge
        class={cn(
          "bg-muted text-muted-foreground",
          STATUS_BADGE[props.flow.status],
        )}
      >
        {props.flow.status}
      </Badge>
    </span>
  );
}

/** Per-row actions in a menu, so every row stays one tab stop. */
function RowMenu(props: {
  flow: FlowSummary;
  editable: boolean;
  actions: FlowActions;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(p) => (
          <Button
            {...p}
            size="icon"
            variant="ghost"
            aria-label={`Actions for ${props.flow.name}`}
          >
            <EllipsisVertical />
          </Button>
        )}
      />
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          render={(p) => (
            <a href={`/flow/${props.flow.id}`} {...p}>
              <ExternalLink /> Open
            </a>
          )}
        />
        <DropdownMenuItem
          disabled={!props.editable}
          onClick={() => props.actions.run(props.flow)}
        >
          <Play /> Run
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!props.editable}
          onClick={() => props.actions.stop(props.flow)}
        >
          <Square /> Stop
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => props.actions.export(props.flow)}>
          <Download /> Export
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={!props.editable}
          onClick={() => props.actions.remove(props.flow)}
        >
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The flow list as a table or as cards; selection, status and row actions in both. */
export function FlowCollection(props: CollectionProps) {
  const allSelected = () =>
    props.flows.length > 0 &&
    props.flows.every((f) => props.selected.has(f.id));
  const someSelected = () => props.flows.some((f) => props.selected.has(f.id));

  return (
    <Show
      when={props.view === "table"}
      fallback={
        <ul class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <For each={props.flows}>
            {(flow) => (
              <li class="group relative flex flex-col gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-ring/50 focus-within:border-ring/50">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-2">
                    <Checkbox
                      aria-label={`Select ${flow.name}`}
                      checked={props.selected.has(flow.id)}
                      onCheckedChange={() => props.onToggle(flow.id)}
                    />
                    <a
                      href={`/flow/${flow.id}`}
                      class="truncate text-sm font-medium outline-none after:absolute after:inset-0 focus-visible:underline"
                    >
                      {flow.name}
                      <span class="sr-only"> (open flow)</span>
                    </a>
                  </div>
                  <div class="relative">
                    <RowMenu
                      flow={flow}
                      editable={props.editable}
                      actions={props.actions}
                    />
                  </div>
                </div>
                <Show when={flow.description}>
                  <p class="line-clamp-2 text-xs text-muted-foreground">
                    {flow.description}
                  </p>
                </Show>
                <div class="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <StatusBadges flow={flow} queued={props.isQueued(flow.id)} />
                  <span class="flex items-center gap-1">
                    <Clock class="size-3" /> {date(flow.updated_at)}
                  </span>
                </div>
              </li>
            )}
          </For>
        </ul>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead class="w-8">
              <Checkbox
                aria-label="Select all flows"
                checked={
                  allSelected()
                    ? true
                    : someSelected()
                      ? "indeterminate"
                      : false
                }
                onCheckedChange={() => props.onToggleAll(!allSelected())}
              />
            </TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Status</TableHead>
            <TableHead class="hidden md:table-cell">Nodes</TableHead>
            <TableHead class="hidden lg:table-cell">Last run</TableHead>
            <TableHead>Updated</TableHead>
            <TableHead class="w-10">
              <span class="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <For each={props.flows}>
            {(flow) => (
              <TableRow
                data-state={
                  props.selected.has(flow.id) ? "selected" : undefined
                }
              >
                <TableCell>
                  <Checkbox
                    aria-label={`Select ${flow.name}`}
                    checked={props.selected.has(flow.id)}
                    onCheckedChange={() => props.onToggle(flow.id)}
                  />
                </TableCell>
                <TableCell class="max-w-64">
                  <a
                    href={`/flow/${flow.id}`}
                    class="block truncate font-medium underline-offset-4 outline-none hover:underline focus-visible:underline"
                  >
                    {flow.name}
                    <span class="sr-only"> (open flow)</span>
                  </a>
                  <Show when={flow.description}>
                    <span class="block truncate text-xs text-muted-foreground">
                      {flow.description}
                    </span>
                  </Show>
                </TableCell>
                <TableCell>
                  <StatusBadges flow={flow} queued={props.isQueued(flow.id)} />
                </TableCell>
                <TableCell class="hidden text-muted-foreground md:table-cell">
                  {flow.nodes}
                </TableCell>
                <TableCell class="hidden text-muted-foreground lg:table-cell">
                  {dateTime(flow.last_run_at)}
                </TableCell>
                <TableCell class="text-muted-foreground">
                  {date(flow.updated_at)}
                </TableCell>
                <TableCell class="text-right">
                  <RowMenu
                    flow={flow}
                    editable={props.editable}
                    actions={props.actions}
                  />
                </TableCell>
              </TableRow>
            )}
          </For>
        </TableBody>
      </Table>
    </Show>
  );
}
