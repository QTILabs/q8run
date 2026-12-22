import { Field, Form, createForm, reset } from "@formisch/solid/v2";
import { Plus, Trash2 } from "@lucide/solid";
import { useSearchParams } from "@solidjs/router";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { HTTPError } from "ky";
import { Errored, For, Loading, Show, createSignal, flush } from "solid-js";
import { workspacesApi } from "~/api/workspaces";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { FormField } from "~/components/common/FormField";
import { FORM_GRID, FormAction } from "~/components/common/FormGrid";
import { OptionSelect } from "~/components/common/OptionSelect";
import { RoleBadge } from "~/components/common/RoleBadge";
import { PageLoading, Spinner } from "~/components/common/Spinner";
import { notifyError, notifySuccess } from "~/components/common/notify";
import { PageShell } from "~/components/layout/AppShell";
import { PageHeader } from "~/components/layout/PageHeader";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import {
  CreateWorkspaceFormSchema,
  GroupMappingFormSchema,
} from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import { canManage } from "~/lib/returnTo";
import type { GrantableRole, GroupMapping, Workspace } from "~/lib/schemas";
import { useGroupMappings } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";
import { ActivitySection } from "./ActivitySection";
import { InvitesSection } from "./InvitesSection";
import { GRANTABLE_ROLES, MembersSection } from "./MembersSection";

export function WorkspaceSettingsPage() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams<{ tab?: string }>();
  const isManager = () => canManage(auth.activeRole());
  const selectedTab = () => {
    const tab = searchParams.tab;
    if (tab === "general" || tab === "members") return tab;
    if (
      isManager() &&
      (tab === "invites" || tab === "groups" || tab === "activity")
    )
      return tab;
    return "general";
  };
  const selectTab = (tab: string | null) => {
    if (tab === null) return;
    if (
      tab !== "general" &&
      tab !== "members" &&
      tab !== "invites" &&
      tab !== "groups" &&
      tab !== "activity"
    )
      return;
    if (
      !isManager() &&
      (tab === "invites" || tab === "groups" || tab === "activity")
    )
      return;
    setSearchParams(
      { tab: tab === "general" ? undefined : tab },
      { replace: true, scroll: false },
    );
  };
  const slug = () => auth.activeSlug() ?? "";
  const mappings = useGroupMappings(isManager);
  const [deleteTarget, setDeleteTarget] = createSignal<GroupMapping | null>(
    null,
  );
  const [showCreateWorkspace, setShowCreateWorkspace] = createSignal(false);
  const [createWorkspaceError, setCreateWorkspaceError] = createSignal<
    string | null
  >(null);
  const createWorkspaceForm = createForm({
    schema: CreateWorkspaceFormSchema,
  });
  const form = createForm({
    schema: GroupMappingFormSchema,
    initialInput: { group: "", role: "viewer" },
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: qk.groupMappings(slug()) });

  const add = useMutation(() => ({
    mutationFn: (input: { group: string; role: GrantableRole }) =>
      workspacesApi.createGroupMapping(slug(), input.group.trim(), input.role),
    onSuccess: () => {
      reset(form);
      return refresh();
    },
    onError: (err) =>
      err instanceof HTTPError && err.response.status === 409
        ? notifyError(err, "That group is already mapped in this workspace")
        : notifyError(err, "Failed to add mapping"),
  }));

  const remove = useMutation(() => ({
    mutationFn: (id: string) => workspacesApi.deleteGroupMapping(slug(), id),
    onSuccess: () => {
      notifySuccess("Mapping removed");
      return refresh();
    },
    onError: (err) => notifyError(err, "Failed to delete mapping"),
  }));
  const createWorkspace = useMutation(() => ({
    mutationFn: (name: string) => workspacesApi.create(name),
    onSuccess: async (created) => {
      await queryClient.cancelQueries({ queryKey: qk.workspaces() });
      queryClient.setQueryData<Workspace[]>(qk.workspaces(), (current) => {
        const workspaces = current ?? auth.workspaces();
        return workspaces.some((workspace) => workspace.slug === created.slug)
          ? workspaces
          : [...workspaces, created];
      });
      flush();
      auth.switchWorkspace(created.slug);
      setShowCreateWorkspace(false);
      reset(createWorkspaceForm);
      setCreateWorkspaceError(null);
    },
    onError: () => setCreateWorkspaceError("Could not create workspace"),
  }));

  const dismissCreateWorkspace = () => {
    if (createWorkspace.isPending) return;
    setShowCreateWorkspace(false);
    reset(createWorkspaceForm);
    setCreateWorkspaceError(null);
  };

  return (
    <PageShell>
      <PageHeader
        title="Workspace settings"
        description="Who can access this workspace, and how they get in."
        actions={
          <Button
            variant="outline"
            onClick={() => setShowCreateWorkspace(true)}
          >
            <Plus /> New workspace
          </Button>
        }
      />
      <Show
        when={auth.activeSlug()}
        fallback={
          <Alert>
            <AlertDescription>
              You do not belong to a workspace yet. Ask an owner for an invite
              link.
            </AlertDescription>
          </Alert>
        }
      >
        {(activeSlug) => (
          <Tabs value={selectedTab()} onValueChange={selectTab}>
            <TabsList aria-label="Workspace settings sections">
              <TabsTrigger value="general">General</TabsTrigger>
              <TabsTrigger value="members">Members</TabsTrigger>
              <Show when={isManager()}>
                <TabsTrigger value="invites">Invites</TabsTrigger>
                <TabsTrigger value="groups">Group mappings</TabsTrigger>
                <TabsTrigger value="activity">Activity</TabsTrigger>
              </Show>
            </TabsList>
            <TabsContent value="general" class="pt-4">
              <section>
                <h2 class="text-base font-medium">General</h2>
                <dl class="mt-3 max-w-xl divide-y text-sm">
                  <div class="grid grid-cols-3 gap-3 py-2">
                    <dt class="text-muted-foreground">Name</dt>
                    <dd class="col-span-2">{auth.activeWorkspace()?.name}</dd>
                  </div>
                  <div class="grid grid-cols-3 gap-3 py-2">
                    <dt class="text-muted-foreground">Slug</dt>
                    <dd class="col-span-2">
                      <code class="text-xs">{activeSlug()}</code>
                    </dd>
                  </div>
                  <div class="grid grid-cols-3 gap-3 py-2">
                    <dt class="text-muted-foreground">Your role</dt>
                    <dd class="col-span-2">
                      <RoleBadge role={auth.activeRole() ?? "viewer"} />
                    </dd>
                  </div>
                </dl>
                <p class="mt-4 max-w-xl text-xs/relaxed text-muted-foreground">
                  Renaming or deleting a workspace is not available yet.
                </p>
              </section>
            </TabsContent>
            <TabsContent value="members" class="pt-4">
              <MembersSection slug={activeSlug()} canManage={isManager()} />
            </TabsContent>
            <Show when={isManager()}>
              <TabsContent value="invites" class="pt-4">
                <InvitesSection slug={activeSlug()} />
              </TabsContent>
              <TabsContent value="activity" class="pt-4">
                <ActivitySection slug={activeSlug()} />
              </TabsContent>
              <TabsContent value="groups" class="pt-4">
                <section>
                  <h2 class="text-base font-medium">SSO group mappings</h2>
                  <p class="mb-4 mt-1 max-w-prose text-sm text-muted-foreground">
                    Members of an identity-provider group receive the mapped
                    role. Owners are always added manually. Changes apply at the
                    member's next sign-in and when a mapping changes.
                  </p>
                  <Form
                    of={form}
                    class={`${FORM_GRID} mb-6`}
                    onSubmit={(output) => add.mutate(output)}
                  >
                    <Field of={form} path={["group"]}>
                      {(field) => (
                        <FormField
                          label="Identity provider group"
                          htmlFor="group-name"
                          class="sm:col-span-6"
                          error={field.errors?.[0]}
                        >
                          <Input
                            {...formInput(field)}
                            id="group-name"
                            value={field.input ?? ""}
                          />
                        </FormField>
                      )}
                    </Field>
                    <Field of={form} path={["role"]}>
                      {(field) => (
                        <FormField
                          label="Role"
                          htmlFor="group-role"
                          class="sm:col-span-3"
                        >
                          <OptionSelect
                            id="group-role"
                            value={field.input ?? "viewer"}
                            options={GRANTABLE_ROLES}
                            onChange={(next) =>
                              field.onInput(next as GrantableRole)
                            }
                          />
                        </FormField>
                      )}
                    </Field>
                    <FormAction class="sm:col-span-3">
                      <Button type="submit" disabled={add.isPending}>
                        <Plus /> Add mapping
                      </Button>
                    </FormAction>
                  </Form>
                  <Errored
                    fallback={
                      <p role="alert" class="text-sm text-destructive">
                        Failed to load group mappings.
                      </p>
                    }
                  >
                    <Loading
                      fallback={<PageLoading label="Loading mappings…" />}
                    >
                      <Show
                        when={mappings.data.length > 0}
                        fallback={
                          <p class="text-sm text-muted-foreground">
                            No group mappings yet.
                          </p>
                        }
                      >
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Group</TableHead>
                              <TableHead>Role</TableHead>
                              <TableHead>
                                <span class="sr-only">Actions</span>
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            <For each={mappings.data}>
                              {(m) => (
                                <TableRow>
                                  <TableCell class="break-all">
                                    {m.oidc_group}
                                  </TableCell>
                                  <TableCell>
                                    <RoleBadge role={m.role} />
                                  </TableCell>
                                  <TableCell class="text-right">
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      class="text-destructive"
                                      aria-label={`Delete mapping ${m.oidc_group}`}
                                      onClick={() => setDeleteTarget(m)}
                                    >
                                      <Trash2 />
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              )}
                            </For>
                          </TableBody>
                        </Table>
                      </Show>
                    </Loading>
                  </Errored>
                </section>
              </TabsContent>
            </Show>
          </Tabs>
        )}
      </Show>
      <Dialog
        open={showCreateWorkspace()}
        onOpenChange={(open) => {
          if (open) setShowCreateWorkspace(true);
          else dismissCreateWorkspace();
        }}
      >
        <DialogContent>
          <Form
            of={createWorkspaceForm}
            class="flex flex-col gap-4"
            onSubmit={(output) => {
              setCreateWorkspaceError(null);
              createWorkspace.mutate(output.name);
            }}
          >
            <DialogHeader>
              <DialogTitle>Create a workspace</DialogTitle>
              <DialogDescription>
                You will be the owner and can invite others from Workspace
                settings.
              </DialogDescription>
            </DialogHeader>
            <Field of={createWorkspaceForm} path={["name"]}>
              {(field) => (
                <FormField
                  label="Workspace name"
                  htmlFor="workspace-name"
                  error={field.errors?.[0]}
                >
                  <Input
                    {...formInput(field)}
                    id="workspace-name"
                    value={field.input ?? ""}
                  />
                </FormField>
              )}
            </Field>
            <Show when={createWorkspaceError()}>
              <Alert variant="destructive" role="alert">
                <AlertDescription>{createWorkspaceError()}</AlertDescription>
              </Alert>
            </Show>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={createWorkspace.isPending}
                onClick={dismissCreateWorkspace}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createWorkspace.isPending}>
                {createWorkspace.isPending ? <Spinner /> : null} Create
              </Button>
            </DialogFooter>
          </Form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleteTarget() !== null}
        title="Delete mapping"
        confirmLabel="Delete"
        onConfirm={() => {
          const target = deleteTarget();
          setDeleteTarget(null);
          if (target) remove.mutate(target.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      >
        Members that only have access through{" "}
        <strong>{deleteTarget()?.oidc_group}</strong> lose it at their next
        sign-in.
      </ConfirmDialog>
    </PageShell>
  );
}
