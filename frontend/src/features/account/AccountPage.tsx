import { LogOut, Moon, RefreshCw, Sun } from "@lucide/solid";
import { useNavigate } from "@solidjs/router";
import { For, Show } from "solid-js";
import { RoleBadge } from "~/components/common/RoleBadge";
import { PageShell } from "~/components/layout/AppShell";
import { PageHeader } from "~/components/layout/PageHeader";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { useAuthConfig, useProfile } from "~/queries/hooks";
import { useAuth } from "~/state/auth";
import { type Density, density, setDensity } from "~/state/preferences";
import { type Theme, setTheme, theme } from "~/state/theme";

function Row(props: { label: string; children: unknown }) {
  return (
    <div class="grid grid-cols-3 gap-3 py-2 text-sm">
      <dt class="text-muted-foreground">{props.label}</dt>
      <dd class="col-span-2 min-w-0 break-all">{props.children as never}</dd>
    </div>
  );
}

/** The signed-in user: identity, memberships, sign-in options and local preferences. */
export function AccountPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const profile = useProfile();
  const config = useAuthConfig();

  // Prefer the fresh GET /auth/me, fall back to the session user while it loads.
  const user = () =>
    profile.status === "success" ? profile.data : auth.user();

  return (
    <PageShell>
      <PageHeader
        title="Account"
        description="Your profile, workspace access and display preferences."
        actions={
          <Button variant="outline" onClick={() => auth.logout.mutate()}>
            <LogOut /> Sign out
          </Button>
        }
      />

      <Show when={profile.status === "error"}>
        <Alert variant="destructive" role="alert" class="mb-4">
          <AlertDescription class="flex items-center justify-between gap-3">
            Could not refresh your profile from the server.
            <Button
              size="sm"
              variant="outline"
              onClick={() => profile.refetch()}
            >
              <RefreshCw /> Retry
            </Button>
          </AlertDescription>
        </Alert>
      </Show>

      <div class="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle class="text-base">Profile</CardTitle>
            <CardDescription>As reported by the server.</CardDescription>
          </CardHeader>
          <CardContent>
            <Show
              when={user()}
              fallback={
                <Skeleton class="h-24 w-full" aria-label="Loading profile" />
              }
            >
              {(u) => (
                <dl class="divide-y">
                  <Row label="Username">{u().username}</Row>
                  <Row label="Email">{u().email}</Row>
                  <Row label="User ID">
                    <code class="text-xs">{u().id}</code>
                  </Row>
                  <Row label="Roles">
                    <span class="flex flex-wrap gap-1">
                      <For
                        each={u().roles}
                        fallback={
                          <span class="text-muted-foreground">None</span>
                        }
                      >
                        {(role) => <Badge variant="secondary">{role}</Badge>}
                      </For>
                    </span>
                  </Row>
                </dl>
              )}
            </Show>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle class="text-base">Sign-in</CardTitle>
            <CardDescription>
              How this installation lets people sign in.
            </CardDescription>
          </CardHeader>
          <CardContent class="flex flex-col gap-3 text-sm">
            <Show
              when={config.status === "success" && config.data}
              fallback={
                <Skeleton
                  class="h-16 w-full"
                  aria-label="Loading sign-in options"
                />
              }
            >
              {(c) => (
                <>
                  <div class="flex flex-wrap gap-2">
                    <Badge variant={c().localEnabled ? "secondary" : "outline"}>
                      Password {c().localEnabled ? "enabled" : "disabled"}
                    </Badge>
                    <Badge variant={c().oidcEnabled ? "secondary" : "outline"}>
                      Single sign-on{" "}
                      {c().oidcEnabled ? "enabled" : "not configured"}
                    </Badge>
                  </div>
                  <Show when={c().oidcEnabled}>
                    <Show
                      when={
                        profile.status === "success"
                          ? profile.data.oidc_linked
                          : undefined
                      }
                      fallback={
                        <Show
                          when={
                            profile.status === "success" &&
                            profile.data.oidc_linked === false
                          }
                          fallback={
                            <p class="text-xs/relaxed text-muted-foreground">
                              {profile.status === "pending"
                                ? "Checking single sign-on link…"
                                : "Could not determine single sign-on link status."}
                            </p>
                          }
                        >
                          <p class="text-xs/relaxed text-muted-foreground">
                            Single sign-on not linked
                          </p>
                          <form action="/api/v1/auth/oidc/link" method="post">
                            <Button type="submit" variant="outline">
                              Link single sign-on
                            </Button>
                          </form>
                        </Show>
                      }
                    >
                      <p class="text-xs/relaxed text-muted-foreground">
                        Single sign-on linked
                      </p>
                    </Show>
                  </Show>
                </>
              )}
            </Show>
          </CardContent>
        </Card>

        <Card class="lg:col-span-2">
          <CardHeader>
            <CardTitle class="text-base">Workspaces</CardTitle>
            <CardDescription>
              Your role in each workspace you belong to.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Show
              when={(user()?.workspaces.length ?? 0) > 0}
              fallback={
                <p class="text-sm text-muted-foreground">
                  You do not belong to a workspace yet. Ask an owner for an
                  invite link.
                </p>
              }
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Workspace</TableHead>
                    <TableHead>Slug</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>
                      <span class="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <For each={user()?.workspaces}>
                    {(w) => (
                      <TableRow>
                        <TableCell class="font-medium">{w.name}</TableCell>
                        <TableCell>
                          <code class="text-xs">{w.slug}</code>
                        </TableCell>
                        <TableCell>
                          <RoleBadge role={w.role} />
                        </TableCell>
                        <TableCell class="text-right">
                          <Show
                            when={w.slug === auth.activeSlug()}
                            fallback={
                              <Button
                                size="sm"
                                variant="outline"
                                aria-label={`Switch to workspace ${w.name}`}
                                onClick={() => {
                                  auth.switchWorkspace(w.slug);
                                  navigate("/");
                                }}
                              >
                                Switch
                              </Button>
                            }
                          >
                            <Badge variant="outline">Current</Badge>
                          </Show>
                        </TableCell>
                      </TableRow>
                    )}
                  </For>
                </TableBody>
              </Table>
            </Show>
          </CardContent>
        </Card>

        <Card class="lg:col-span-2">
          <CardHeader>
            <CardTitle class="text-base">Preferences</CardTitle>
            <CardDescription>Stored in this browser only.</CardDescription>
          </CardHeader>
          <CardContent class="flex flex-wrap gap-8 text-sm">
            <div class="flex flex-col gap-2">
              <span id="pref-theme" class="text-muted-foreground">
                Theme
              </span>
              <ToggleGroup
                aria-labelledby="pref-theme"
                variant="outline"
                value={[theme()]}
                deselectable={false}
                onValueChange={(v: string[]) => v[0] && setTheme(v[0] as Theme)}
              >
                <ToggleGroupItem value="light">
                  <Sun /> Light
                </ToggleGroupItem>
                <ToggleGroupItem value="dark">
                  <Moon /> Dark
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            <div class="flex flex-col gap-2">
              <span id="pref-density" class="text-muted-foreground">
                Density
              </span>
              <ToggleGroup
                aria-labelledby="pref-density"
                variant="outline"
                value={[density()]}
                deselectable={false}
                onValueChange={(v: string[]) =>
                  v[0] && setDensity(v[0] as Density)
                }
              >
                <ToggleGroupItem value="comfortable">
                  Comfortable
                </ToggleGroupItem>
                <ToggleGroupItem value="compact">Compact</ToggleGroupItem>
              </ToggleGroup>
            </div>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
