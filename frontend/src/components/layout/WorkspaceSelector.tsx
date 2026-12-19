import { ChevronsUpDown } from "@lucide/solid";
import { useLocation, useNavigate } from "@solidjs/router";
import { For, Show } from "solid-js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";
import { useAuth } from "~/state/auth";
import { useEditor } from "~/state/editor";

/** First letters of a workspace name, for its square badge. */
export function workspaceInitials(name: string | undefined): string {
  const words = (name ?? "").split(/[\s_-]+/).filter(Boolean);
  const letters =
    words.length > 1
      ? words.slice(0, 2).map((w) => w[0])
      : [(words[0] ?? "?").slice(0, 2)];
  return letters.join("").toUpperCase();
}

/**
 * Workspace switcher at the top of the sidebar. Every request names its
 * workspace slug, so switching drops any open flow and returns to the list.
 */
export function WorkspaceSelector() {
  const auth = useAuth();
  const editor = useEditor();
  const navigate = useNavigate();
  const location = useLocation();

  const switchTo = (slug: string) => {
    if (slug === auth.activeSlug()) return;
    if (
      editor.meta.dirty &&
      !window.confirm("Discard unsaved changes and switch workspace?")
    ) {
      return;
    }
    auth.switchWorkspace(slug);
    if (location.pathname.startsWith("/flow/")) navigate("/");
  };

  return (
    <Show when={auth.workspaces().length > 0}>
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={(p) => (
                <SidebarMenuButton
                  {...p}
                  size="lg"
                  tooltip="Switch workspace"
                  aria-label="Workspace"
                >
                  <span class="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-[10px] font-bold text-primary-foreground">
                    {workspaceInitials(auth.activeWorkspace()?.name)}
                  </span>
                  <span class="grid min-w-0 flex-1 text-left leading-tight">
                    <span class="truncate text-sm font-medium">
                      {auth.activeWorkspace()?.name ?? "No access"}
                    </span>
                    <span class="truncate text-xs capitalize text-muted-foreground">
                      {auth.activeRole() ?? ""}
                    </span>
                  </span>
                  <ChevronsUpDown class="ml-auto size-4 shrink-0 opacity-60" />
                </SidebarMenuButton>
              )}
            />
            <DropdownMenuContent
              align="start"
              class="w-(--anchor-width) min-w-56"
            >
              <DropdownMenuGroup>
                <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
                <For each={auth.workspaces()}>
                  {(w) => (
                    <DropdownMenuItem
                      class={cn(w.slug === auth.activeSlug() && "bg-accent")}
                      aria-current={
                        w.slug === auth.activeSlug() ? "true" : undefined
                      }
                      onClick={() => switchTo(w.slug)}
                    >
                      <span class="flex size-5 items-center justify-center rounded bg-muted text-[9px] font-semibold">
                        {workspaceInitials(w.name)}
                      </span>
                      <span class="flex-1 truncate">{w.name}</span>
                      <span class="text-muted-foreground capitalize">
                        {w.role}
                      </span>
                    </DropdownMenuItem>
                  )}
                </For>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
    </Show>
  );
}
