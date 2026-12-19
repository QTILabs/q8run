import { Field, Form, createForm, reset, setInput } from "@formisch/solid/v2";
import {
  Copy,
  Dices,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Trash2,
} from "@lucide/solid";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { Errored, For, Loading, Show, createSignal } from "solid-js";
import { vaultApi } from "~/api/vault";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { FormField } from "~/components/common/FormField";
import { PageLoading, Spinner } from "~/components/common/Spinner";
import { notifyError, notifySuccess } from "~/components/common/notify";
import { PageShell } from "~/components/layout/AppHeader";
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
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { generateRandomSecret } from "~/lib/crypto";
import { VaultFormSchema } from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import { canEdit } from "~/lib/returnTo";
import { useVault } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";

export function VaultPage() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  // Vault access is developer, admin or owner only (enforced by the backend).
  const editable = () => canEdit(auth.activeRole());
  const vault = useVault();
  const [showAdd, setShowAdd] = createSignal(false);
  const [deleteTarget, setDeleteTarget] = createSignal<string | null>(null);
  const [revealed, setRevealed] = createSignal<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = createSignal<string | null>(null);
  const form = createForm({ schema: VaultFormSchema });

  const refresh = () => {
    const slug = auth.activeSlug();
    if (slug) void queryClient.invalidateQueries({ queryKey: qk.vault(slug) });
  };

  const store = useMutation(() => ({
    mutationFn: (input: { key: string; value: string }) =>
      vaultApi.store(input.key, input.value),
    onSuccess: () => {
      refresh();
      setShowAdd(false);
      reset(form);
      notifySuccess("Secret saved");
    },
    onError: (err) => notifyError(err, "Failed to store the credential"),
  }));

  const remove = useMutation(() => ({
    mutationFn: (key: string) => vaultApi.delete(key),
    onSuccess: (_res, key) => {
      setRevealed((prev) => {
        const { [key]: _gone, ...rest } = prev;
        return rest;
      });
      refresh();
      notifySuccess("Secret deleted");
    },
    onError: (err) => notifyError(err, "Failed to delete the credential"),
  }));

  const reveal = useMutation(() => ({
    mutationFn: async (key: string) => ({ ...(await vaultApi.get(key)), key }),
    onSuccess: ({ key, value }) =>
      setRevealed((prev) => ({ ...prev, [key]: value })),
    onError: (err) => notifyError(err, "Failed to retrieve the credential"),
  }));

  const toggleReveal = (key: string) => {
    if (revealed()[key] !== undefined) {
      setRevealed((prev) => {
        const { [key]: _hidden, ...rest } = prev;
        return rest;
      });
    } else {
      reveal.mutate(key);
    }
  };

  const copy = async (key: string) => {
    try {
      const value = revealed()[key] ?? (await vaultApi.get(key)).value;
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch (err) {
      await notifyError(err, "Failed to copy to the clipboard");
    }
  };

  return (
    <PageShell>
      <div class="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 class="text-lg font-semibold">Credential vault</h1>
          <p class="text-xs text-muted-foreground">
            API keys and secrets, encrypted at rest (AES-256-GCM). Flows refer
            to them by key; values never enter a flow.
          </p>
        </div>
        <Button disabled={!editable()} onClick={() => setShowAdd(true)}>
          <Plus /> Add secret
        </Button>
      </div>

      <Show
        when={editable()}
        fallback={
          <Alert>
            <AlertDescription>
              Your role in this workspace does not allow access to credentials.
            </AlertDescription>
          </Alert>
        }
      >
        <Errored
          fallback={(err, retry) => (
            <Alert variant="destructive" role="alert">
              <AlertDescription class="flex items-center justify-between gap-4">
                <span>Failed to load credentials: {String(err())}</span>
                <Button size="sm" variant="outline" onClick={retry}>
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          )}
        >
          <Loading fallback={<PageLoading label="Loading credentials…" />}>
            <Show
              when={vault.data.length > 0}
              fallback={
                <Empty class="border">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <KeyRound />
                    </EmptyMedia>
                    <EmptyTitle>No secrets yet</EmptyTitle>
                    <EmptyDescription>
                      Add an API key or token once, then pick it from any node
                      that needs credentials.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button onClick={() => setShowAdd(true)}>
                      <Plus /> Add secret
                    </Button>
                  </EmptyContent>
                </Empty>
              }
            >
              <ul class="grid gap-2">
                <For each={vault.data}>
                  {(key) => (
                    <li class="rounded-lg border bg-card p-4">
                      <div class="flex items-center justify-between gap-4">
                        <div class="min-w-0 flex-1">
                          <h2 class="break-all text-sm font-medium">{key}</h2>
                          <code class="mt-2 block max-w-lg overflow-x-auto break-all rounded bg-muted px-2 py-1 font-mono text-xs">
                            {revealed()[key] ?? "••••••••••••••••"}
                          </code>
                        </div>
                        <div class="flex shrink-0 items-center gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={
                              revealed()[key] !== undefined
                                ? `Hide ${key}`
                                : `Reveal ${key}`
                            }
                            onClick={() => toggleReveal(key)}
                          >
                            {revealed()[key] !== undefined ? (
                              <EyeOff />
                            ) : (
                              <Eye />
                            )}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Copy ${key}`}
                            onClick={() => copy(key)}
                          >
                            <Copy
                              class={
                                copiedKey() === key ? "text-emerald-500" : ""
                              }
                            />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            class="text-destructive"
                            aria-label={`Delete ${key}`}
                            onClick={() => setDeleteTarget(key)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </Loading>
        </Errored>
      </Show>

      <Dialog
        open={showAdd()}
        onOpenChange={(open) => {
          setShowAdd(open);
          if (!open) reset(form);
        }}
      >
        <DialogContent>
          <Form
            of={form}
            class="flex flex-col gap-4"
            onSubmit={(output) =>
              store.mutate({
                key: output.key.trim(),
                value: output.value.trim(),
              })
            }
          >
            <DialogHeader>
              <DialogTitle>Add a secret</DialogTitle>
              <DialogDescription>
                Stored encrypted. Reading it back needs developer access or
                above.
              </DialogDescription>
            </DialogHeader>
            <Field of={form} path={["key"]}>
              {(field) => (
                <FormField
                  label="Key name"
                  htmlFor="vault-key"
                  hint="Nodes refer to the secret by this name."
                  error={field.errors?.[0]}
                >
                  <Input
                    {...formInput(field)}
                    id="vault-key"
                    placeholder="e.g. openai_api_key"
                    value={field.input ?? ""}
                  />
                </FormField>
              )}
            </Field>
            <Field of={form} path={["value"]}>
              {(field) => (
                <FormField
                  label="Secret value"
                  htmlFor="vault-value"
                  error={field.errors?.[0]}
                >
                  <Textarea
                    {...formInput(field)}
                    id="vault-value"
                    rows={3}
                    class="font-mono"
                    placeholder="Your API key or secret…"
                    value={field.input ?? ""}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    class="w-fit"
                    onClick={() =>
                      setInput(form, {
                        path: ["value"],
                        input: generateRandomSecret(),
                      })
                    }
                  >
                    <Dices /> Generate random 256-bit secret
                  </Button>
                </FormField>
              )}
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setShowAdd(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={store.isPending}>
                {store.isPending ? <Spinner /> : null} Save
              </Button>
            </DialogFooter>
          </Form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget() !== null}
        title="Delete credential"
        subtitle="Nodes that use it will fail until it is replaced."
        confirmLabel="Delete"
        onConfirm={() => {
          const key = deleteTarget();
          setDeleteTarget(null);
          if (key) remove.mutate(key);
        }}
        onCancel={() => setDeleteTarget(null)}
      >
        Delete{" "}
        <span class="font-medium text-foreground">“{deleteTarget()}”</span>?
      </ConfirmDialog>
    </PageShell>
  );
}
