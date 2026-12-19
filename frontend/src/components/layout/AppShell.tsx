import { Search } from "@lucide/solid";
import { useLocation } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { For, Show, createSignal, onSettled } from "solid-js";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "~/components/ui/breadcrumb";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Separator } from "~/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "~/components/ui/sidebar";
import { useAuth } from "~/state/auth";
import { setSidebarOpen, sidebarOpen } from "~/state/preferences";
import { AppSidebar } from "./AppSidebar";
import { GlobalSearch } from "./GlobalSearch";
import { ThemeToggle } from "./ThemeToggle";
import { UserMenu } from "./UserMenu";
import { WorkspaceSelector } from "./WorkspaceSelector";

const PAGE_TITLES: [prefix: string, title: string][] = [
  ["/vault", "Vault"],
  ["/workspace/settings", "Workspace settings"],
  ["/account", "Account"],
];

/** Trail for the current route: workspace, then the page. */
export function crumbsFor(path: string): { label: string; href?: string }[] {
  const page = PAGE_TITLES.find(([prefix]) => path.startsWith(prefix));
  return [{ label: page?.[1] ?? "Flows" }];
}

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

/** Navigation, breadcrumbs, workspace switcher, search and account for signed-in pages. */
export function PageShell(props: { children: JSX.Element }) {
  const auth = useAuth();
  const location = useLocation();
  const [searchOpen, setSearchOpen] = createSignal(false);

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const workspaceName = () =>
    auth.workspaces().find((w) => w.slug === auth.activeSlug())?.name;
  const crumbs = () => crumbsFor(location.pathname);

  return (
    <SidebarProvider open={sidebarOpen()} onOpenChange={setSidebarOpen}>
      <AppSidebar />
      <SidebarInset>
        <header class="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur">
          <SidebarTrigger aria-label="Toggle navigation" />
          <Separator orientation="vertical" class="mx-1 h-4" />
          <Breadcrumb class="min-w-0 flex-1">
            <BreadcrumbList>
              <Show when={workspaceName()}>
                <BreadcrumbItem class="hidden sm:inline-flex">
                  <BreadcrumbLink as="a" href="/">
                    {workspaceName()}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator class="hidden sm:block" />
              </Show>
              <For each={crumbs()}>
                {(crumb) => (
                  <BreadcrumbItem>
                    <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                  </BreadcrumbItem>
                )}
              </For>
            </BreadcrumbList>
          </Breadcrumb>
          <Button
            variant="outline"
            class="hidden w-56 justify-between text-muted-foreground md:inline-flex"
            aria-label="Search flows and pages"
            onClick={() => setSearchOpen(true)}
          >
            <span class="flex items-center gap-2">
              <Search /> Search…
            </span>
            <Kbd>{isMac() ? "⌘K" : "Ctrl K"}</Kbd>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="md:hidden"
            aria-label="Search flows and pages"
            onClick={() => setSearchOpen(true)}
          >
            <Search />
          </Button>
          <WorkspaceSelector />
          <ThemeToggle />
          <UserMenu />
        </header>
        <main class="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
          {props.children}
        </main>
        <GlobalSearch open={searchOpen()} onOpenChange={setSearchOpen} />
      </SidebarInset>
    </SidebarProvider>
  );
}
