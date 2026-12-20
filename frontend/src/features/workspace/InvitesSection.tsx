import { Field, Form, createForm } from "@formisch/solid/v2";
import { Copy, Plus, Trash2 } from "@lucide/solid";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { Errored, For, Loading, Show, createSignal } from "solid-js";
import { workspacesApi } from "~/api/workspaces";
import { FormField } from "~/components/common/FormField";
import { FORM_GRID, FormAction } from "~/components/common/FormGrid";
import { OptionSelect } from "~/components/common/OptionSelect";
import { RoleBadge } from "~/components/common/RoleBadge";
import { PageLoading } from "~/components/common/Spinner";
import { notifyError } from "~/components/common/notify";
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
import { InviteFormSchema } from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import type { CreatedInvite, GrantableRole } from "~/lib/schemas";
import { useInvites } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { GRANTABLE_ROLES } from "./MembersSection";

export function InvitesSection(props: { slug: string }) {
  const queryClient = useQueryClient();
  const invites = useInvites();
  const [created, setCreated] = createSignal<CreatedInvite | null>(null);
  const [copied, setCopied] = createSignal(false);
  const form = createForm({
    schema: InviteFormSchema,
    initialInput: {
      role: "viewer",
      email: "",
      expiresInHours: 168,
      maxUses: "1",
    },
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: qk.invites(props.slug) });

  const create = useMutation(() => ({
    mutationFn: (output: {
      role: GrantableRole;
      email: string;
      expiresInHours: number;
      maxUses: string;
    }) =>
      workspacesApi.createInvite(props.slug, {
        role: output.role,
        email: output.email || undefined,
        expires_in_hours: output.expiresInHours,
        max_uses: output.maxUses === "" ? null : Number(output.maxUses),
      }),
    onSuccess: (invite) => {
      // The token is shown once; the server stores only its hash.
      setCreated({
        ...invite,
        url: invite.url.startsWith("/")
          ? `${window.location.origin}${invite.url}`
          : invite.url,
      });
      setCopied(false);
      return refresh();
    },
    onError: (err) => notifyError(err, "Failed to create invite"),
  }));

  const revoke = useMutation(() => ({
    mutationFn: (id: string) => workspacesApi.revokeInvite(props.slug, id),
    onSuccess: () => refresh(),
    onError: (err) => notifyError(err, "Failed to revoke invite"),
  }));

  const copy = async () => {
    const invite = created();
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.url);
      setCopied(true);
    } catch {
      await notifyError(
        new Error("Copy failed; select the link and copy it manually"),
        "Copy failed",
      );
    }
  };

  return (
    <section class="mb-10">
      <h2 class="text-base font-medium">Invite links</h2>
      <p class="mb-4 mt-1 max-w-prose text-sm text-muted-foreground">
        Anyone with a link can join with the chosen role after signing in. Pin
        an email to restrict who can accept; leave max uses empty for an
        unlimited link (not allowed with an email).
      </p>
      <Form
        of={form}
        class={`${FORM_GRID} mb-6`}
        onSubmit={(output) => create.mutate(output)}
      >
        <Field of={form} path={["role"]}>
          {(field) => (
            <FormField label="Role" htmlFor="inv-role" class="sm:col-span-4">
              <OptionSelect
                id="inv-role"
                value={field.input ?? "viewer"}
                options={GRANTABLE_ROLES}
                onChange={(next) => field.onInput(next as GrantableRole)}
              />
            </FormField>
          )}
        </Field>
        <Field of={form} path={["email"]}>
          {(field) => (
            <FormField
              label="Email (optional)"
              htmlFor="inv-email"
              class="sm:col-span-8"
              error={field.errors?.[0]}
            >
              <Input
                {...formInput(field)}
                id="inv-email"
                type="email"
                value={field.input ?? ""}
              />
            </FormField>
          )}
        </Field>
        <Field of={form} path={["expiresInHours"]}>
          {(field) => (
            <FormField
              label="Expires in (hours)"
              htmlFor="inv-hours"
              class="sm:col-span-4"
              error={field.errors?.[0]}
            >
              <Input
                {...formInput(field, { number: true })}
                id="inv-hours"
                type="number"
                min={1}
                max={720}
                value={field.input === undefined ? "" : String(field.input)}
              />
            </FormField>
          )}
        </Field>
        <Field of={form} path={["maxUses"]}>
          {(field) => (
            <FormField
              label="Max uses"
              htmlFor="inv-uses"
              class="sm:col-span-4"
              error={field.errors?.[0]}
            >
              <Input
                {...formInput(field)}
                id="inv-uses"
                inputmode="numeric"
                value={field.input ?? ""}
              />
            </FormField>
          )}
        </Field>
        <FormAction class="sm:col-span-4">
          <Button type="submit" disabled={create.isPending}>
            <Plus /> Create link
          </Button>
        </FormAction>
      </Form>

      <Show when={created()}>
        {(invite) => (
          <div class="mb-6 rounded-lg border bg-card p-4">
            <p class="mb-2 text-sm">
              Copy this link now; it will not be shown again.
            </p>
            <div class="flex items-center gap-2">
              <Input
                readonly
                aria-label="Invite link"
                value={invite().url}
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button type="button" variant="outline" onClick={copy}>
                <Copy /> {copied() ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        )}
      </Show>

      <Errored
        fallback={
          <p role="alert" class="text-sm text-destructive">
            Failed to load invites.
          </p>
        }
      >
        <Loading fallback={<PageLoading label="Loading invites…" />}>
          <Show
            when={invites.data.length > 0}
            fallback={
              <p class="text-sm text-muted-foreground">No invite links yet.</p>
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>For</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Uses</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>
                    <span class="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={invites.data}>
                  {(invite) => (
                    <TableRow>
                      <TableCell class="break-all">
                        {invite.invited_email ?? "Anyone"}
                      </TableCell>
                      <TableCell>
                        <RoleBadge role={invite.role} />
                      </TableCell>
                      <TableCell>
                        {invite.uses_count}/{invite.max_uses ?? "∞"}
                      </TableCell>
                      <TableCell>
                        {new Date(invite.expires_at).toLocaleString()}
                      </TableCell>
                      <TableCell>{invite.status}</TableCell>
                      <TableCell class="text-right">
                        <Show when={invite.status === "active"}>
                          <Button
                            size="icon"
                            variant="ghost"
                            class="text-destructive"
                            aria-label="Revoke invite"
                            onClick={() => revoke.mutate(invite.id)}
                          >
                            <Trash2 />
                          </Button>
                        </Show>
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
  );
}
