import {
  KeyRound,
  LogOut,
  Moon,
  Settings,
  Shield,
  Sun,
  UserRound,
  Workflow,
} from "@lucide/solid";
import { useNavigate } from "@solidjs/router";
import { For, Show, createSignal } from "solid-js";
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
import { canEdit, canManage } from "~/lib/returnTo";
import { useFlows } from "~/queries/hooks";
import { useAuth } from "~/state/auth";
import { theme, toggleTheme } from "~/state/theme";

const MAX_FLOWS = 50;

/** Ctrl/⌘ K palette: jump to a page or flow, or run a quick action. */
export function GlobalSearch(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const auth = useAuth();
  const navigate = useNavigate();
  const flows = useFlows();
  const [query, setQuery] = createSignal("");

  const pages = () => [
    { href: "/", label: "Flows", icon: Workflow, show: true },
    {
      href: "/vault",
      label: "Vault",
      icon: KeyRound,
      show: canEdit(auth.activeRole()),
    },
    {
      href: "/workspace/settings",
      label: "Workspace settings",
      icon: Settings,
      show: true,
    },
    {
      href: "/workspace/settings?tab=members",
      label: "Admin",
      icon: Shield,
      show: !!auth.activeSlug() && canManage(auth.activeRole()),
    },
    { href: "/account", label: "Account", icon: UserRound, show: true },
  ];
  const flowList = () =>
    flows.status === "success" ? flows.data.flows.slice(0, MAX_FLOWS) : [];

  const close = () => {
    props.onOpenChange(false);
    setQuery("");
  };
  const run = (value: string) => {
    close();
    if (value === "action:theme") toggleTheme();
    else if (value === "action:signout") auth.logout.mutate();
    else if (value.startsWith("page:")) navigate(value.slice(5));
    else if (value.startsWith("flow:")) navigate(`/flow/${value.slice(5)}`);
  };

  return (
    <CommandDialog
      open={props.open}
      onOpenChange={(open) => (open ? props.onOpenChange(true) : close())}
      title="Search"
      description="Jump to a flow or page, or run an action"
    >
      <Command
        autoHighlight
        query={query()}
        onQueryChange={setQuery}
        onAction={run}
      >
        <CommandInput
          aria-label="Search flows and pages"
          placeholder="Search flows, pages and actions…"
        />
        <CommandEmpty>Nothing matches.</CommandEmpty>
        <CommandList class="max-h-80">
          <CommandGroup>
            <CommandGroupLabel>Pages</CommandGroupLabel>
            <For each={pages().filter((p) => p.show)}>
              {(page) => (
                <CommandItem value={`page:${page.href}`}>
                  <page.icon />
                  <span>{page.label}</span>
                </CommandItem>
              )}
            </For>
          </CommandGroup>
          <Show when={flowList().length > 0}>
            <CommandGroup>
              <CommandGroupLabel>Flows</CommandGroupLabel>
              <For each={flowList()}>
                {(flow) => (
                  <CommandItem value={`flow:${flow.id}`}>
                    <Workflow />
                    <span>{flow.name}</span>
                    <span class="truncate text-muted-foreground">
                      {flow.status}
                    </span>
                  </CommandItem>
                )}
              </For>
            </CommandGroup>
          </Show>
          <CommandGroup>
            <CommandGroupLabel>Actions</CommandGroupLabel>
            <CommandItem value="action:theme">
              {theme() === "dark" ? <Sun /> : <Moon />}
              <span>
                Switch to {theme() === "dark" ? "light" : "dark"} theme
              </span>
            </CommandItem>
            <CommandItem value="action:signout">
              <LogOut />
              <span>Sign out</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
