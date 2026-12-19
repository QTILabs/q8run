import { Field, Form, createForm, reset } from "@formisch/solid/v2";
import {
  Clock,
  Download,
  Play,
  Plus,
  Square,
  Trash2,
  Upload,
  Workflow,
} from "@lucide/solid";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { Errored, For, Loading, Show, createSignal } from "solid-js";
import { flowsApi } from "~/api/flows";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { FormField } from "~/components/common/FormField";
import { PageLoading, Spinner } from "~/components/common/Spinner";
import { notifyError, notifySuccess } from "~/components/common/notify";
import { PageShell } from "~/components/layout/AppHeader";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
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
import { CreateFlowFormSchema } from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import { canEdit, ssoErrorMessage } from "~/lib/returnTo";
import type { FlowSummary } from "~/lib/schemas";
import { cn } from "~/lib/utils";
import { useFlows } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";
import { hasPendingFlowJob, useEngine } from "~/state/engine";
import { useRunControls } from "~/state/runControls";

/** Badge colors per (last-execution) status. */
const STATUS_BADGE: Record<string, string> = {
  running: "bg-blue-500/15 text-blue-500",
  completed: "bg-emerald-500/15 text-emerald-500",
  error: "bg-red-500/15 text-red-500",
  interrupted: "bg-rose-500/15 text-rose-400",
};

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

function downloadJson(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[^a-zA-Z0-9_-]/g, "_")}.q8flow.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function FlowListPage() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const flows = useFlows();
  const { engine } = useEngine();
  const { start, stop } = useRunControls();
  const [showCreate, setShowCreate] = createSignal(false);
  const [deleteTarget, setDeleteTarget] = createSignal<FlowSummary | null>(
    null,
  );
  let fileInput: HTMLInputElement | undefined;

  const editable = () => canEdit(auth.activeRole());
  const ssoError = () => ssoErrorMessage(first(searchParams.sso_error) ?? null);
  const refresh = () => {
    const slug = auth.activeSlug();
    if (slug) void queryClient.invalidateQueries({ queryKey: qk.flows(slug) });
  };

  const form = createForm({ schema: CreateFlowFormSchema });

  const createFlow = useMutation(() => ({
    mutationFn: (name: string) => flowsApi.create({ name }),
    onSuccess: (res) => {
      refresh();
      setShowCreate(false);
      reset(form);
      navigate(`/flow/${res.id}`);
    },
    onError: (err) => notifyError(err, "Could not create the flow"),
  }));

  const removeFlow = useMutation(() => ({
    mutationFn: (id: string) => flowsApi.delete(id),
    onSuccess: () => {
      refresh();
      notifySuccess("Flow deleted");
    },
    onError: (err) => notifyError(err, "Could not delete the flow"),
  }));

  const exportFlow = useMutation(() => ({
    mutationFn: async (flow: FlowSummary) => ({
      flow,
      data: await flowsApi.export(flow.id),
    }),
    onSuccess: ({ flow, data }) => downloadJson(flow.name, data),
    onError: (err) => notifyError(err, "Export failed"),
  }));

  const importFlow = useMutation(() => ({
    mutationFn: async (file: File) => {
      let data: { flow?: unknown };
      try {
        data = JSON.parse(await file.text());
      } catch {
        throw new Error(
          "That file is not valid JSON. Pick a .q8flow.json export from q8run.",
        );
      }
      if (!data.flow) throw new Error("Invalid q8run export file");
      return flowsApi.import(data);
    },
    onSuccess: (res) => {
      refresh();
      navigate(`/flow/${res.id}`);
    },
    onError: (err) => notifyError(err, "Failed to import the flow"),
  }));

  const onImportChosen = (e: Event & { currentTarget: HTMLInputElement }) => {
    const file = e.currentTarget.files?.[0];
    if (file) importFlow.mutate(file);
    // Reset so the same file can be imported again.
    e.currentTarget.value = "";
  };

  const isQueued = (id: string) => hasPendingFlowJob(engine.state.logs, id);

  const NewFlowButton = (props: { variant?: "default" | "outline" }) => (
    <Button
      variant={props.variant ?? "default"}
      disabled={!editable()}
      onClick={() => setShowCreate(true)}
    >
      <Plus /> New flow
    </Button>
  );

  return (
    <PageShell>
      <input
        ref={(el) => {
          fileInput = el;
        }}
        type="file"
        accept=".json,.q8flow.json,application/json"
        class="hidden"
        aria-label="Import flow file"
        onChange={onImportChosen}
      />

      <div class="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 class="text-lg font-semibold">Flows</h1>
          <p class="text-xs text-muted-foreground">
            Build, run and monitor automations in this workspace.
          </p>
        </div>
        <div class="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={!editable() || importFlow.isPending}
            onClick={() => fileInput?.click()}
            title="Import a .q8flow.json export"
          >
            {importFlow.isPending ? <Spinner /> : <Upload />} Import
          </Button>
          <NewFlowButton />
        </div>
      </div>

      <Show when={ssoError()}>
        <Alert variant="destructive" class="mb-4" role="alert">
          <AlertDescription>{ssoError()}</AlertDescription>
        </Alert>
      </Show>

      <Errored
        fallback={(err, retry) => (
          <Alert variant="destructive" role="alert">
            <AlertDescription class="flex items-center justify-between gap-4">
              <span>Could not load flows: {String(err())}</span>
              <Button size="sm" variant="outline" onClick={retry}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}
      >
        <Loading fallback={<PageLoading label="Loading flows…" />}>
          <Show
            when={flows.data.flows.length > 0}
            fallback={
              <Empty class="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Workflow />
                  </EmptyMedia>
                  <EmptyTitle>Create your first flow</EmptyTitle>
                  <EmptyDescription>
                    A flow starts with a trigger — a webhook, a schedule or a
                    timer — and chains nodes that transform data and call other
                    services.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent class="flex-row justify-center">
                  <NewFlowButton />
                  <Button
                    variant="outline"
                    disabled={!editable()}
                    onClick={() => fileInput?.click()}
                  >
                    <Upload /> Import a flow
                  </Button>
                </EmptyContent>
              </Empty>
            }
          >
            <ul class="grid gap-3">
              <For each={flows.data.flows}>
                {(flow) => (
                  <li class="group relative flex items-center justify-between gap-4 rounded-lg border bg-card p-4 transition-colors hover:border-ring/50">
                    {/* Full-card link; the action buttons sit above it. */}
                    <a
                      href={`/flow/${flow.id}`}
                      class="absolute inset-0 rounded-lg"
                    >
                      <span class="sr-only">Open flow {flow.name}</span>
                    </a>
                    <div class="pointer-events-none relative min-w-0">
                      <h2 class="truncate text-sm font-medium">{flow.name}</h2>
                      <div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>
                          {flow.nodes} nodes · {flow.edges} edges
                        </span>
                        <span class="flex items-center gap-1">
                          <Clock class="size-3" />
                          {new Date(flow.updated_at).toLocaleDateString()}
                        </span>
                        <Show when={flow.last_run_at}>
                          <span class="flex items-center gap-1">
                            <Play class="size-3" />
                            ran{" "}
                            {new Date(flow.last_run_at ?? "").toLocaleString()}
                          </span>
                        </Show>
                      </div>
                    </div>
                    <div class="relative flex shrink-0 items-center gap-1">
                      <Show when={isQueued(flow.id)}>
                        <Badge class="bg-amber-500/15 text-amber-500">
                          queued
                        </Badge>
                      </Show>
                      <Badge
                        class={cn(
                          "bg-muted text-muted-foreground",
                          STATUS_BADGE[flow.status],
                        )}
                      >
                        {flow.status}
                      </Badge>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Run flow ${flow.name}`}
                        title="Run (deploy) this flow"
                        disabled={!editable() || start.isPending}
                        onClick={() => start.mutate(flow.id)}
                      >
                        <Play />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Stop flow ${flow.name}`}
                        title="Stop running, queued and live hooks"
                        disabled={!editable() || stop.isPending}
                        onClick={() => stop.mutate(flow.id)}
                      >
                        <Square />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Export flow ${flow.name}`}
                        title="Export flow"
                        onClick={() => exportFlow.mutate(flow)}
                      >
                        <Download />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        class="text-destructive"
                        aria-label={`Delete flow ${flow.name}`}
                        disabled={!editable()}
                        onClick={() => setDeleteTarget(flow)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Loading>
      </Errored>

      <Dialog
        open={showCreate()}
        onOpenChange={(open) => {
          setShowCreate(open);
          if (!open) reset(form);
        }}
      >
        <DialogContent>
          <Form
            of={form}
            class="flex flex-col gap-4"
            onSubmit={(output) => createFlow.mutate(output.name)}
          >
            <DialogHeader>
              <DialogTitle>Create a flow</DialogTitle>
              <DialogDescription>
                You can rename it later and add nodes in the editor.
              </DialogDescription>
            </DialogHeader>
            <Field of={form} path={["name"]}>
              {(field) => (
                <FormField
                  label="Flow name"
                  htmlFor="flow-name"
                  error={field.errors?.[0]}
                >
                  <Input
                    {...formInput(field)}
                    id="flow-name"
                    placeholder="e.g. Sync new orders to CRM"
                    value={field.input ?? ""}
                  />
                </FormField>
              )}
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setShowCreate(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createFlow.isPending}>
                {createFlow.isPending ? <Spinner /> : null} Create
              </Button>
            </DialogFooter>
          </Form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget() !== null}
        title="Delete flow"
        subtitle="This action cannot be undone."
        confirmLabel="Delete"
        onConfirm={() => {
          const target = deleteTarget();
          setDeleteTarget(null);
          if (target) removeFlow.mutate(target.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      >
        Delete{" "}
        <span class="font-medium text-foreground">
          “{deleteTarget()?.name}”
        </span>
        ?
      </ConfirmDialog>
    </PageShell>
  );
}
