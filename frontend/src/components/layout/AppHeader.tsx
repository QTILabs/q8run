import { KeyRound, LogOut, Settings, Workflow } from "@lucide/solid";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { buttonVariants } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { canEdit } from "~/lib/returnTo";
import { cn } from "~/lib/utils";
import { useAuthConfig } from "~/queries/hooks";
import { useAuth } from "~/state/auth";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { WorkspaceSelector } from "./WorkspaceSelector";

/** Top bar of the list-style pages: brand, navigation, workspace, account. */
export function AppHeader() {
  const auth = useAuth();
  const config = useAuthConfig();
  const oidcEnabled = () =>
    config.status === "success" && config.data.oidcEnabled;
  const editable = () => canEdit(auth.activeRole());

  return (
    <header class="border-b bg-card">
      <div class="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-3">
        <div class="flex items-center gap-6">
          <a href="/" aria-label="q8run home">
            <Logo />
          </a>
          <nav class="flex items-center gap-1" aria-label="Main">
            <a href="/" class={cn(buttonVariants({ variant: "ghost" }))}>
              <Workflow /> Flows
            </a>
            <Show when={editable()}>
              <a href="/vault" class={cn(buttonVariants({ variant: "ghost" }))}>
                <KeyRound /> Vault
              </a>
            </Show>
            <a
              href="/workspace/settings"
              class={cn(buttonVariants({ variant: "ghost" }))}
            >
              <Settings /> Workspace
            </a>
          </nav>
        </div>
        <div class="flex items-center gap-2">
          <WorkspaceSelector />
          <ThemeToggle />
          <DropdownMenu>
            <DropdownMenuTrigger
              class={cn(buttonVariants({ variant: "outline" }), "max-w-48")}
            >
              <span class="truncate">{auth.user()?.username}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{auth.user()?.email}</DropdownMenuLabel>
              <DropdownMenuSeparator />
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
              <DropdownMenuItem onClick={() => auth.logout.mutate()}>
                <LogOut /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}

/** Page wrapper shared by the flow list, vault and workspace pages. */
export function PageShell(props: { children: JSX.Element }) {
  return (
    <div class="min-h-screen bg-background text-foreground">
      <AppHeader />
      <main class="mx-auto max-w-5xl px-6 py-8">{props.children}</main>
    </div>
  );
}
