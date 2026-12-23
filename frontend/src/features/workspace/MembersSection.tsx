import { Field, Form, createForm, reset } from "@formisch/solid/v2";
import { Plus, Trash2 } from "@lucide/solid";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { HTTPError } from "ky";
import { Errored, For, Loading, createSignal } from "solid-js";
import { workspacesApi } from "~/api/workspaces";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { FormField } from "~/components/common/FormField";
import { FORM_GRID, FormAction } from "~/components/common/FormGrid";
import { OptionSelect } from "~/components/common/OptionSelect";
import { RoleBadge } from "~/components/common/RoleBadge";
import { PageLoading } from "~/components/common/Spinner";
import { notifyError, notifySuccess } from "~/components/common/notify";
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
import { AddMemberFormSchema } from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import type { GrantableRole, WorkspaceMember } from "~/lib/schemas";
import { useMembers } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";

export const GRANTABLE_ROLES: { value: GrantableRole; label: string }[] = [
  { value: "viewer", label: "viewer — read only" },
  { value: "developer", label: "developer — edit flows and vault" },
  { value: "admin", label: "admin — also manage members" },
];

export function MembersSection(props: { slug: string; canManage: boolean }) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const members = useMembers();
  const [removeTarget, setRemoveTarget] = createSignal<WorkspaceMember | null>(
    null,
  );
  const form = createForm({
    schema: AddMemberFormSchema,
    initialInput: { email: "", role: "viewer" },
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: qk.members(props.slug) });

  const add = useMutation(() => ({
    mutationFn: (input: { email: string; role: GrantableRole }) =>
      workspacesApi.addMember(props.slug, input.email, input.role),
    onSuccess: () => {
      reset(form);
      notifySuccess("Member added");
      return refresh();
    },
    onError: (err) => {
      const status = err instanceof HTTPError ? err.response.status : 0;
      if (status === 404) {
        return notifyError(
          err,
          "No user with that email; send an invite link instead",
        );
      }
      if (status === 409)
        return notifyError(err, "That user is already a member");
      return notifyError(err, "Failed to add member");
    },
  }));

  const remove = useMutation(() => ({
    mutationFn: (userId: string) =>
      workspacesApi.removeMember(props.slug, userId),
    onSuccess: () => {
      notifySuccess("Member removed");
      return refresh();
    },
    onError: (err) => notifyError(err, "Failed to remove member"),
  }));

  return (
    <section class="mb-10">
      <h2 class="text-base font-medium">Members</h2>
      <p class="mb-4 mt-1 max-w-prose text-sm text-muted-foreground">
        People with access to this workspace.
      </p>
      {props.canManage ? (
        <p class="mb-4 max-w-prose text-sm text-muted-foreground">
          To set up a workspace admin, enter an existing user's email and choose
          admin. For someone without an account, create an admin invite or map
          an SSO group.
        </p>
      ) : null}
      {props.canManage ? (
        <Form
          of={form}
          class={`${FORM_GRID} mb-6`}
          onSubmit={(output) => add.mutate(output)}
        >
          <Field of={form} path={["email"]}>
            {(field) => (
              <FormField
                label="Existing user email"
                htmlFor="member-email"
                class="sm:col-span-6"
                error={field.errors?.[0]}
              >
                <Input
                  {...formInput(field)}
                  id="member-email"
                  type="email"
                  value={field.input ?? ""}
                />
              </FormField>
            )}
          </Field>
          <Field of={form} path={["role"]}>
            {(field) => (
              <FormField
                label="Role"
                htmlFor="member-role"
                class="sm:col-span-3"
              >
                <OptionSelect
                  id="member-role"
                  value={field.input ?? "viewer"}
                  options={GRANTABLE_ROLES}
                  onChange={(next) => field.onInput(next as GrantableRole)}
                />
              </FormField>
            )}
          </Field>
          <FormAction class="sm:col-span-3">
            <Button type="submit" disabled={add.isPending}>
              <Plus /> Add
            </Button>
          </FormAction>
        </Form>
      ) : null}
      <Errored
        fallback={
          <p role="alert" class="text-sm text-destructive">
            Failed to load members.
          </p>
        }
      >
        <Loading fallback={<PageLoading label="Loading members…" />}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Access</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead>
                  <span class="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <For each={members.data}>
                {(m) => (
                  <TableRow>
                    <TableCell class="break-all">
                      {m.username}{" "}
                      <span class="text-muted-foreground">{m.email}</span>
                    </TableCell>
                    <TableCell>
                      <RoleBadge role={m.role} />
                    </TableCell>
                    <TableCell>
                      {m.source === "oidc_group" ? "SSO group" : "Direct"}
                    </TableCell>
                    <TableCell class="whitespace-nowrap text-muted-foreground">
                      {m.joined_at ? (
                        <time datetime={m.joined_at}>
                          {new Date(m.joined_at).toLocaleDateString()}
                        </time>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell class="text-right">
                      {props.canManage &&
                      m.user_id !== auth.user()?.id &&
                      (m.role !== "owner" || auth.activeRole() === "owner") ? (
                        <Button
                          size="icon"
                          variant="ghost"
                          class="text-destructive"
                          aria-label={`Remove ${m.username}`}
                          onClick={() => setRemoveTarget(m)}
                        >
                          <Trash2 />
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                )}
              </For>
            </TableBody>
          </Table>
        </Loading>
      </Errored>
      <ConfirmDialog
        open={removeTarget() !== null}
        title="Remove member"
        confirmLabel="Remove"
        onConfirm={() => {
          const target = removeTarget();
          setRemoveTarget(null);
          if (target) remove.mutate(target.user_id);
        }}
        onCancel={() => setRemoveTarget(null)}
      >
        <strong>{removeTarget()?.username}</strong> loses access to this
        workspace immediately.
      </ConfirmDialog>
    </section>
  );
}
