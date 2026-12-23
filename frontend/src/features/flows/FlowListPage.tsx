import { Field, Form, createForm, reset } from "@formisch/solid/v2";
import {
  Download,
  LayoutGrid,
  List,
  Plus,
  Search,
  Trash2,
  Upload,
  Workflow,
  X,
} from "@lucide/solid";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { Errored, Loading, Show, createMemo, createSignal } from "solid-js";
import { flowsApi } from "~/api/flows";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { FormField } from "~/components/common/FormField";
import { OptionSelect } from "~/components/common/OptionSelect";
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
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import {
  type FlowSort,
  SORT_OPTIONS,
  filterByStatus,
  searchFlows,
  sortFlows,
  statusesOf,
  toggleSelected,
} from "~/lib/flowList";
import { CreateFlowFormSchema } from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import { canEdit, ssoErrorMessage } from "~/lib/returnTo";
import type { FlowSummary } from "~/lib/schemas";
import { useFlows } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";
import { hasPendingFlowJob, useEngine } from "~/state/engine";
import { type FlowView, flowView, setFlowView } from "~/state/preferences";
import { useRunControls } from "~/state/runControls";
import { FlowCollection } from "./FlowCollection";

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
  const [query, setQuery] = createSignal("");
  const [statusFilter, setStatusFilter] = createSignal("all");
  const [sort, setSort] = createSignal<FlowSort>("updated");
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set());
  const [bulkDelete, setBulkDelete] = createSignal(false);
  let fileInput: HTMLInputElement | undefined;

  const allFlows = () => (flows.status === "success" ? flows.data.flows : []);
  const visible = createMemo(() =>
    sortFlows(
      filterByStatus(searchFlows(allFlows(), query()), statusFilter()),
      sort(),
    ),
  );
  // Only flows that still exist and are shown count as selected.
  const chosen = createMemo(() =>
    visible().filter((f) => selected().has(f.id)),
  );
  const statusOptions = () => [
    { value: "all", label: "All statuses" },
    ...statusesOf(allFlows()).map((s) => ({ value: s, label: s })),
  ];
  const filtering = () => query().trim() !== "" || statusFilter() !== "all";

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

  const removeMany = useMutation(() => ({
    mutationFn: async (list: FlowSummary[]) => {
      const results = await Promise.allSettled(
        list.map((f) => flowsApi.delete(f.id)),
      );
      return {
        total: list.length,
        failed: results.filter((r) => r.status === "rejected").length,
      };
    },
    onSuccess: ({ total, failed }) => {
      refresh();
      setSelected(new Set<string>());
      if (failed === 0)
        notifySuccess(`Deleted ${total} flow${total === 1 ? "" : "s"}`);
      else
        notifyError(
          new Error(`${failed} of ${total} flows could not be deleted`),
          "Bulk delete incomplete",
        );
    },
  }));

  const exportMany = (list: FlowSummary[]) => {
    for (const flow of list) exportFlow.mutate(flow);
  };

  const importFlow = useMutation(() => ({
    mutationFn: async (file: File) => {
      let data: { flow?: unknown };
      try {
        data = JSON.parse(await file.text());
      } catch {
        throw new Error(
          "That file is not valid JSON. Pick a .q8flow.json or .z8flow.json export from q8run.",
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
        accept=".json,.q8flow.json,.z8flow.json,application/json"
        class="hidden"
        aria-label="Import flow file"
        onChange={onImportChosen}
      />

      <PageHeader
        title="Flows"
        description="Build, run and monitor automations in this workspace."
        actions={
          <>
            <Button
              variant="outline"
              disabled={!editable() || importFlow.isPending}
              onClick={() => fileInput?.click()}
              title="Import a .q8flow.json or .z8flow.json export"
            >
              {importFlow.isPending ? <Spinner /> : <Upload />} Import
            </Button>
            <NewFlowButton />
          </>
        }
      />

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
            <div class="mb-4 flex flex-wrap items-center gap-2">
              <div class="relative min-w-48 flex-1 sm:max-w-xs">
                <Search class="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label="Search flows"
                  placeholder="Search flows…"
                  class="pl-7"
                  value={query()}
                  onValueChange={setQuery}
                />
              </div>
              <OptionSelect
                aria-label="Filter by status"
                class="w-40"
                value={statusFilter()}
                options={statusOptions()}
                onChange={setStatusFilter}
              />
              <OptionSelect
                aria-label="Sort flows"
                class="w-44"
                value={sort()}
                options={SORT_OPTIONS}
                onChange={(next) => setSort(next as FlowSort)}
              />
              <ToggleGroup
                aria-label="List layout"
                variant="outline"
                class="ml-auto"
                value={[flowView()]}
                deselectable={false}
                onValueChange={(v: string[]) =>
                  v[0] && setFlowView(v[0] as FlowView)
                }
              >
                <ToggleGroupItem value="table" aria-label="Table view">
                  <List />
                </ToggleGroupItem>
                <ToggleGroupItem value="cards" aria-label="Card view">
                  <LayoutGrid />
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <Show when={chosen().length > 0}>
              <div
                role="toolbar"
                aria-label="Bulk actions"
                class="mb-3 flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
              >
                <span class="font-medium">{chosen().length} selected</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => exportMany(chosen())}
                >
                  <Download /> Export
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  class="text-destructive"
                  disabled={!editable() || removeMany.isPending}
                  onClick={() => setBulkDelete(true)}
                >
                  <Trash2 /> Delete
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  class="ml-auto"
                  onClick={() => setSelected(new Set<string>())}
                >
                  <X /> Clear
                </Button>
              </div>
            </Show>

            <Show
              when={visible().length > 0}
              fallback={
                <Empty class="border">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Search />
                    </EmptyMedia>
                    <EmptyTitle>No flows match</EmptyTitle>
                    <EmptyDescription>
                      Nothing matches the current search or status filter.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setQuery("");
                        setStatusFilter("all");
                      }}
                    >
                      Clear filters
                    </Button>
                  </EmptyContent>
                </Empty>
              }
            >
              <FlowCollection
                flows={visible()}
                view={flowView()}
                selected={selected()}
                onToggle={(id) => setSelected(toggleSelected(selected(), id))}
                onToggleAll={(all) =>
                  setSelected(
                    all ? new Set(visible().map((f) => f.id)) : new Set(),
                  )
                }
                editable={editable()}
                isQueued={isQueued}
                actions={{
                  run: (f) => start.mutate(f.id),
                  stop: (f) => stop.mutate(f.id),
                  export: (f) => exportFlow.mutate(f),
                  remove: (f) => setDeleteTarget(f),
                }}
              />
              <p class="mt-3 text-xs text-muted-foreground" aria-live="polite">
                {filtering()
                  ? `${visible().length} of ${allFlows().length} flows`
                  : `${allFlows().length} flow${allFlows().length === 1 ? "" : "s"}`}
              </p>
            </Show>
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
      <ConfirmDialog
        open={bulkDelete()}
        title={`Delete ${chosen().length} flows`}
        confirmLabel="Delete"
        onConfirm={() => {
          setBulkDelete(false);
          removeMany.mutate(chosen());
        }}
        onCancel={() => setBulkDelete(false)}
      >
        This permanently deletes the selected flows and their run history.
      </ConfirmDialog>
    </PageShell>
  );
}
