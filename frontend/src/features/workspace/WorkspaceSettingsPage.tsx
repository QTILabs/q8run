import { Field, Form, createForm, reset } from "@formisch/solid/v2";
import { Plus, Trash2 } from "@lucide/solid";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { HTTPError } from "ky";
import { Errored, For, Loading, Show, createSignal } from "solid-js";
import { workspacesApi } from "~/api/workspaces";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { FormField } from "~/components/common/FormField";
import { OptionSelect } from "~/components/common/OptionSelect";
import { PageLoading } from "~/components/common/Spinner";
import { notifyError, notifySuccess } from "~/components/common/notify";
import { PageShell } from "~/components/layout/AppHeader";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { GroupMappingFormSchema } from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import { canManage } from "~/lib/returnTo";
import type { GrantableRole, GroupMapping } from "~/lib/schemas";
import { useGroupMappings } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";
import { InvitesSection } from "./InvitesSection";
import { GRANTABLE_ROLES, MembersSection } from "./MembersSection";

export function WorkspaceSettingsPage() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const isManager = () => canManage(auth.activeRole());
  const slug = () => auth.activeSlug() ?? "";
  const mappings = useGroupMappings(isManager);
  const [deleteTarget, setDeleteTarget] = createSignal<GroupMapping | null>(
    null,
  );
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

  return (
    <PageShell>
      <h1 class="mb-6 text-lg font-semibold">Workspace settings</h1>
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
          <>
            <MembersSection slug={activeSlug()} canManage={isManager()} />
            <Show when={isManager()}>
              <InvitesSection slug={activeSlug()} />
              <section>
                <h2 class="text-base font-medium">SSO group mappings</h2>
                <p class="mb-4 mt-1 text-sm text-muted-foreground">
                  Members of an identity-provider group receive the mapped role.
                  Owners are always added manually. Changes apply at the
                  member's next sign-in and when a mapping changes.
                </p>
                <Form
                  of={form}
                  class="mb-6 flex flex-wrap items-start gap-3"
                  onSubmit={(output) => add.mutate(output)}
                >
                  <Field of={form} path={["group"]}>
                    {(field) => (
                      <FormField
                        label="Identity provider group"
                        htmlFor="group-name"
                        class="w-64"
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
                      <FormField label="Role" htmlFor="group-role" class="w-64">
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
                  <Button type="submit" class="mt-5" disabled={add.isPending}>
                    <Plus /> Add mapping
                  </Button>
                </Form>
                <Errored
                  fallback={
                    <p role="alert" class="text-sm text-destructive">
                      Failed to load group mappings.
                    </p>
                  }
                >
                  <Loading fallback={<PageLoading label="Loading mappings…" />}>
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
                                <TableCell>{m.role}</TableCell>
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
            </Show>
          </>
        )}
      </Show>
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
