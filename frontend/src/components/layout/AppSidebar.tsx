import { KeyRound, Settings, Shield, UserRound, Workflow } from "@lucide/solid";
import { useLocation } from "@solidjs/router";
import { For, Show } from "solid-js";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "~/components/ui/sidebar";
import { canEdit, canManage } from "~/lib/returnTo";
import { useAuth } from "~/state/auth";
import { Logo } from "./Logo";
import { UserMenu } from "./UserMenu";
import { WorkspaceSelector } from "./WorkspaceSelector";

interface NavItem {
  href: string;
  label: string;
  icon: typeof Workflow;
  /** Whether a path belongs to this section. */
  active: (path: string, search: string) => boolean;
  show?: () => boolean;
}

/** Whether `path` is `base` or below it, so "/flow/1" keeps "Flows" lit. */
const within = (path: string, base: string) =>
  path === base || path.startsWith(`${base}/`);

/** Left navigation. Collapses to icons; the active section is marked. */
export function AppSidebar() {
  const auth = useAuth();
  const location = useLocation();

  const isAdminRoute = (path: string, search: string) => {
    const tabs = new URLSearchParams(search).getAll("tab");
    return (
      path === "/workspace/settings" &&
      canManage(auth.activeRole()) &&
      tabs.length === 1 &&
      (tabs[0] === "members" ||
        tabs[0] === "invites" ||
        tabs[0] === "groups" ||
        tabs[0] === "activity")
    );
  };

  const items: NavItem[] = [
    {
      href: "/",
      label: "Flows",
      icon: Workflow,
      active: (p) => p === "/" || within(p, "/flow"),
    },
    {
      href: "/vault",
      label: "Vault",
      icon: KeyRound,
      active: (p) => within(p, "/vault"),
      show: () => canEdit(auth.activeRole()),
    },
    {
      href: "/workspace/settings",
      label: "Workspace settings",
      icon: Settings,
      active: (p, search) =>
        within(p, "/workspace") && !isAdminRoute(p, search),
    },
    {
      href: "/workspace/settings?tab=members",
      label: "Admin",
      icon: Shield,
      active: isAdminRoute,
      show: () => !!auth.activeSlug() && canManage(auth.activeRole()),
    },
    {
      href: "/account",
      label: "Account",
      icon: UserRound,
      active: (p) => within(p, "/account"),
    },
  ];

  return (
    <Sidebar collapsible="icon" aria-label="Main navigation">
      <SidebarHeader>
        <a href="/" aria-label="q8run home" class="px-1 py-1">
          <Logo class="h-9 group-data-[collapsible=icon]:hidden" />
          <Logo
            variant="icon"
            class="hidden h-8 group-data-[collapsible=icon]:inline-flex"
          />
        </a>
        <WorkspaceSelector />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <For each={items}>
                {(item) => (
                  <Show when={item.show?.() ?? true}>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        as="a"
                        href={item.href}
                        isActive={item.active(
                          location.pathname,
                          location.search,
                        )}
                        tooltip={item.label}
                        aria-current={
                          item.active(location.pathname, location.search)
                            ? "page"
                            : undefined
                        }
                      >
                        <item.icon />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </Show>
                )}
              </For>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
