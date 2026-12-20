import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { HTTPError } from "ky";
import { For, Show, createEffect, createSignal } from "solid-js";
import { openApiApi } from "~/api/openapi";
import { OptionSelect } from "~/components/common/OptionSelect";
import { Spinner } from "~/components/common/Spinner";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import type { OpenApiOperation } from "~/lib/schemas";
import { useOpenApiOperations, useOpenApiSpecs } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";
import { AreaField } from "./fields";

interface OperationSnapshot {
  operationId: string;
  method: string;
  path: string;
  parameters: { name: string; in: string; required: boolean }[];
  hasBody: boolean;
}

const YAML_RE = /^\s*(openapi|swagger):/;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function readError(error: unknown, fallback: string): Promise<string> {
  if (error instanceof HTTPError) {
    try {
      const body = asRecord(await error.response.clone().json());
      if (typeof body.error === "string") return body.error;
    } catch {
      // Status-only message below.
    }
    return `${fallback} (HTTP ${error.response.status})`;
  }
  return fallback;
}

const opKey = (op: { method: string; path: string; operationId: string }) =>
  `${op.method} ${op.path} ${op.operationId}`;

function snapshot(op: OpenApiOperation): OperationSnapshot {
  return {
    operationId: op.operationId,
    method: op.method,
    path: op.path,
    parameters: op.parameters.map((p) => ({
      name: p.name,
      in: p.location,
      required: p.required,
    })),
    hasBody: op.requestBody != null,
  };
}

/** Picks an operation from a stored OpenAPI spec and fills its parameters. */
export function OpenApiOperationPicker(props: {
  baseUrl: string;
  operation: unknown;
  params: unknown;
  onSelect: (change: {
    operation: OperationSnapshot | "";
    baseUrl?: string;
    params: Record<string, string>;
  }) => void;
  onBaseUrlChange: (baseUrl: string) => void;
  onParamsChange: (params: Record<string, string>) => void;
}) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [specId, setSpecId] = createSignal("");
  const [importing, setImporting] = createSignal(false);
  const [importName, setImportName] = createSignal("");
  const [importText, setImportText] = createSignal("");
  const [importError, setImportError] = createSignal<string | null>(null);

  const specs = useOpenApiSpecs();
  const operationsQuery = useOpenApiOperations(specId);
  const specList = () => (specs.status === "success" ? specs.data : []);
  const operations = () =>
    operationsQuery.status === "success" ? operationsQuery.data.operations : [];
  const servers = () =>
    operationsQuery.status === "success" ? operationsQuery.data.servers : [];
  const loading = () => operationsQuery.status === "pending" && specId() !== "";

  // Failure bodies are read asynchronously, so mirror them into a signal.
  const [loadErrorText, setLoadErrorText] = createSignal<string | null>(null);
  createEffect(
    () => [specs.status, operationsQuery.status] as const,
    () => {
      if (specs.status === "error") {
        void readError(specs.error, "Could not load the spec library.").then(
          setLoadErrorText,
        );
      } else if (operationsQuery.status === "error") {
        void readError(
          operationsQuery.error,
          "Could not load operations.",
        ).then(setLoadErrorText);
      } else {
        setLoadErrorText(null);
      }
    },
  );

  const selected = () => asRecord(props.operation);
  const selectedKey = () => {
    const s = selected();
    return typeof s.operationId === "string"
      ? opKey(s as { method: string; path: string; operationId: string })
      : "";
  };
  const snapshotParams = () => {
    const s = selected();
    return Array.isArray(s.parameters)
      ? (s.parameters as { name: string; in: string; required: boolean }[])
      : [];
  };
  const paramValues = () => asRecord(props.params);
  const savedOpMissing = () =>
    selectedKey() !== "" &&
    !operations().some((o) => opKey(o) === selectedKey());

  const create = useMutation(() => ({
    mutationFn: (input: { name: string; spec: Record<string, unknown> }) =>
      openApiApi.create(input.name, input.spec),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({
        queryKey: qk.openApiSpecs(auth.activeSlug() ?? ""),
      });
      setImporting(false);
      setImportName("");
      setImportText("");
      setSpecId(created.id);
    },
    onError: async (err) =>
      setImportError(await readError(err, "Import failed.")),
  }));

  const pickOperation = (key: string) => {
    const op = operations().find((o) => opKey(o) === key);
    if (!op) {
      props.onSelect({ operation: "", params: {} });
      return;
    }
    props.onSelect({
      operation: snapshot(op),
      baseUrl: props.baseUrl === "" && servers()[0] ? servers()[0] : undefined,
      params: {},
    });
  };

  const doImport = () => {
    const name = importName().trim();
    if (!name || name.length > 100) {
      setImportError("Enter a name (1–100 characters).");
      return;
    }
    if (YAML_RE.test(importText())) {
      setImportError("Convert YAML to JSON first");
      return;
    }
    let spec: unknown;
    try {
      spec = JSON.parse(importText());
    } catch {
      setImportError("The spec is not valid JSON.");
      return;
    }
    if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
      setImportError("The spec must be a JSON object.");
      return;
    }
    setImportError(null);
    create.mutate({ name, spec: spec as Record<string, unknown> });
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setImportError("The file is larger than 2 MiB.");
      return;
    }
    const text = await file.text();
    setImportText(text);
    if (!importName()) setImportName(file.name.replace(/\.json$/i, ""));
    setImportError(YAML_RE.test(text) ? "Convert YAML to JSON first" : null);
  };

  const specOptions = () => [
    { value: "", label: "Select a spec" },
    ...specList().map((s) => ({
      value: s.id,
      label: `${s.name}${s.title && s.title !== s.name ? ` — ${s.title}` : ""}`,
    })),
  ];
  const operationOptions = () => [
    { value: "", label: "Select an operation" },
    ...(savedOpMissing()
      ? [
          {
            value: selectedKey(),
            label: `Saved: ${String(selected().method)} ${String(selected().path)}`,
          },
        ]
      : []),
    ...operations().map((o) => ({
      value: opKey(o),
      label: `${o.method} ${o.path} — ${o.operationId}`,
    })),
  ];

  return (
    <div class="flex flex-col gap-2" aria-busy={loading() ? "true" : "false"}>
      <div class="flex items-center gap-2">
        <div class="min-w-0 flex-1">
          <OptionSelect
            aria-label="OpenAPI spec"
            value={specId()}
            options={specOptions()}
            onChange={setSpecId}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          aria-expanded={importing() ? "true" : "false"}
          onClick={() => setImporting((v) => !v)}
        >
          Import spec
        </Button>
      </div>

      <Show when={importing()}>
        <fieldset class="flex flex-col gap-2 rounded-md border p-2">
          <legend class="px-1 text-xs font-medium text-muted-foreground">
            Import Swagger 2.0 or OpenAPI 3.x JSON
          </legend>
          <Input
            aria-label="Spec name"
            placeholder="Spec name"
            value={importName()}
            onValueChange={setImportName}
          />
          <input
            aria-label="Spec JSON file"
            type="file"
            accept=".json,application/json"
            class="text-xs text-muted-foreground file:mr-2 file:rounded file:border file:bg-muted file:px-2 file:py-1 file:text-xs"
            onChange={(e) => void onFile(e.currentTarget.files?.[0])}
          />
          <AreaField
            ariaLabel="Spec JSON"
            placeholder="Paste OpenAPI JSON"
            value={importText()}
            rows={6}
            onChange={setImportText}
          />
          <Show when={importError()}>
            <p role="alert" class="text-xs text-destructive">
              {importError()}
            </p>
          </Show>
          <div class="flex gap-2">
            <Button
              type="button"
              disabled={create.isPending}
              onClick={doImport}
            >
              {create.isPending ? <Spinner /> : null} Import
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setImporting(false)}
            >
              Cancel
            </Button>
          </div>
        </fieldset>
      </Show>

      <Show when={loadErrorText()}>
        <p role="alert" class="text-xs text-destructive">
          {loadErrorText()}
        </p>
      </Show>

      <OptionSelect
        aria-label="OpenAPI operation"
        value={selectedKey()}
        options={operationOptions()}
        disabled={!specId() && selectedKey() === ""}
        onChange={pickOperation}
      />

      <div>
        {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- Solid labels use `for`, which the rule only recognises as `htmlFor` */}
        <label for="openapi-base-url" class="mb-1 block text-xs font-medium">
          Server URL
        </label>
        <Input
          id="openapi-base-url"
          list="openapi-servers"
          class="font-mono"
          value={props.baseUrl}
          placeholder="https://api.example.com"
          onValueChange={props.onBaseUrlChange}
        />
        <datalist id="openapi-servers">
          {/* oxlint-disable-next-line jsx-a11y/control-has-associated-label -- datalist suggestions carry their text in `value` */}
          <For each={servers()}>{(s) => <option value={s} />}</For>
        </datalist>
      </div>

      <Show when={snapshotParams().length > 0}>
        <fieldset class="flex flex-col gap-2 rounded-md border p-2">
          <legend class="px-1 text-xs font-medium text-muted-foreground">
            Parameters
          </legend>
          <p class="text-xs text-muted-foreground">
            Values support <code class="rounded bg-muted px-1">{"{path}"}</code>{" "}
            templates from the input payload.
          </p>
          <For each={snapshotParams()} keyed={(p) => `${p.in}:${p.name}`}>
            {(p, i) => {
              const id = `openapi-param-${i()}`;
              const value = () => {
                const v = Object.hasOwn(paramValues(), p().name)
                  ? paramValues()[p().name]
                  : "";
                return typeof v === "string" ? v : String(v);
              };
              return (
                <div>
                  <label
                    for={id}
                    class="mb-1 flex items-center gap-1.5 text-xs"
                  >
                    <span class="font-mono font-medium">{p().name}</span>
                    <span class="text-muted-foreground">
                      {p().in}
                      {p().required ? " · Required" : ""}
                    </span>
                  </label>
                  <Input
                    id={id}
                    aria-required={p().required ? "true" : "false"}
                    class="font-mono"
                    value={value()}
                    onValueChange={(raw) => {
                      const next = { ...paramValues(), [p().name]: raw };
                      if (raw === "") delete next[p().name];
                      props.onParamsChange(next as Record<string, string>);
                    }}
                  />
                </div>
              );
            }}
          </For>
        </fieldset>
      </Show>
    </div>
  );
}
