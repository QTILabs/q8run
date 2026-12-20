import { ChevronsUpDown, LogOut, UserRound } from "@lucide/solid";
import { Show } from "solid-js";
import { Avatar, AvatarFallback } from "~/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "~/components/ui/sidebar";
import { useAuthConfig } from "~/queries/hooks";
import { useAuth } from "~/state/auth";

/** Initials for the avatar: first letters of the username's words. */
export function initials(name: string | undefined): string {
  const parts = (name ?? "").split(/[\s._-]+/).filter(Boolean);
  const letters =
    parts.length > 1
      ? parts.slice(0, 2).map((p) => p[0])
      : [(parts[0] ?? "?").slice(0, 2)];
  return letters.join("").toUpperCase();
}

/** Account menu at the foot of the sidebar: who is signed in, account and sign out. */
export function UserMenu() {
  const auth = useAuth();
  const config = useAuthConfig();
  const oidcEnabled = () =>
    config.status === "success" && config.data.oidcEnabled;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={(p) => (
              <SidebarMenuButton
                {...p}
                size="lg"
                tooltip="Account"
                aria-label={`Account menu for ${auth.user()?.username ?? "user"}`}
              >
                <Avatar size="sm">
                  <AvatarFallback>
                    {initials(auth.user()?.username)}
                  </AvatarFallback>
                </Avatar>
                <span class="grid min-w-0 flex-1 text-left leading-tight">
                  <span class="truncate text-sm font-medium">
                    {auth.user()?.username}
                  </span>
                  <span class="truncate text-xs text-muted-foreground">
                    {auth.user()?.email}
                  </span>
                </span>
                <ChevronsUpDown class="ml-auto size-4 shrink-0 opacity-60" />
              </SidebarMenuButton>
            )}
          />
          <DropdownMenuContent
            align="end"
            side="top"
            class="w-(--anchor-width) min-w-56"
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                <div class="font-medium">{auth.user()?.username}</div>
                <div class="font-normal text-muted-foreground">
                  {auth.user()?.email}
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              render={(p) => (
                <a href="/account" {...p}>
                  <UserRound /> Account
                </a>
              )}
            />
            <Show when={oidcEnabled()}>
              <form action="/api/v1/auth/oidc/link" method="post">
                <DropdownMenuItem
                  render={(p) => (
                    <button type="submit" {...p}>
                      Link single sign-on
                    </button>
                  )}
                />
              </form>
            </Show>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => auth.logout.mutate()}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
