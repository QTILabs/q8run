import { LogOut, UserRound } from "@lucide/solid";
import { Show } from "solid-js";
import { Avatar, AvatarFallback } from "~/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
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

/** Account menu in the top bar. */
export function UserMenu() {
  const auth = useAuth();
  const config = useAuthConfig();
  const oidcEnabled = () =>
    config.status === "success" && config.data.oidcEnabled;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        class="inline-flex items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        aria-label={`Account menu for ${auth.user()?.username ?? "user"}`}
      >
        <Avatar size="sm">
          <AvatarFallback>{initials(auth.user()?.username)}</AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          <div class="font-medium">{auth.user()?.username}</div>
          <div class="font-normal text-muted-foreground">
            {auth.user()?.email}
          </div>
        </DropdownMenuLabel>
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
  );
}
