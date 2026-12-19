import { useMutation } from "@tanstack/solid-query";
import { HTTPError } from "ky";
import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  onCleanup,
} from "solid-js";
import { type McpTool, mcpApi } from "~/api/mcp";
import { CodeEditor, type CodeLanguage } from "~/components/common/CodeEditor";
import { OptionSelect } from "~/components/common/OptionSelect";
import { Spinner } from "~/components/common/Spinner";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { lookupField } from "~/lib/fieldRegistry";
import { schemaToFields } from "~/lib/mcpSchemaForm";
import { AreaField } from "./fields";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function readFetchError(error: unknown): Promise<string> {
  if (error instanceof HTTPError) {
    try {
      const body = asRecord(await error.response.clone().json());
      if (typeof body.error === "string") return body.error;
    } catch {
      // Fall through to the status-only message.
    }
    return `Tool discovery failed (HTTP ${error.response.status})`;
  }
  return "Tool discovery failed. Check the server URL and try again.";
}

/** Fetches an MCP server's tools and edits the chosen tool's arguments. */
export function McpToolPicker(props: {
  serverUrl: string;
  bearerToken: string;
  selectedTool: string;
  argumentsValue: unknown;
  onSelectTool: (tool: string) => void;
  onArgumentsChange: (argumentsValue: Record<string, unknown>) => void;
}) {
  const [tools, setTools] = createSignal<McpTool[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const [jsonMode, setJsonMode] = createSignal(false);
  const [jsonDraft, setJsonDraft] = createSignal(
    JSON.stringify(asRecord(props.argumentsValue), null, 2),
  );
  const [jsonError, setJsonError] = createSignal<string | null>(null);
  const [codeLanguage, setCodeLanguage] = createSignal<CodeLanguage>(
    (lookupField("mcp", "arguments")?.language as CodeLanguage) ?? "json",
  );
  const [jsonFieldDrafts, setJsonFieldDrafts] = createSignal<
    Record<string, string>
  >({});
  const [jsonFieldErrors, setJsonFieldErrors] = createSignal<
    Record<string, string>
  >({});
  const editorId = createUniqueId();

  let requestId = 0;
  let controller: AbortController | null = null;
  let requestKey = {
    serverUrl: props.serverUrl,
    bearerToken: props.bearerToken,
  };

  const discover = useMutation(() => ({
    mutationFn: (input: { url: string; token?: string; signal: AbortSignal }) =>
      mcpApi.listTools(input.url, input.token, input.signal),
  }));
  const loading = () => discover.isPending;

  const args = () => asRecord(props.argumentsValue);
  const selectedDefinition = () =>
    tools().find((tool) => tool.name === props.selectedTool);
  const fields = createMemo(() =>
    schemaToFields(selectedDefinition()?.inputSchema),
  );
  const argumentsDescriptor = lookupField("mcp", "arguments");
  const toolPrompt =
    lookupField("mcp", "tool")?.placeholder ?? "Fetch tools to select one";
  const showJsonEditor = () => fields().length === 0 || jsonMode();
  const savedToolMissing = () =>
    props.selectedTool !== "" &&
    !tools().some((tool) => tool.name === props.selectedTool);

  // A different server or token invalidates everything fetched so far.
  createEffect(
    () => [props.serverUrl, props.bearerToken] as const,
    ([serverUrl, bearerToken]) => {
      if (
        requestKey.serverUrl !== serverUrl ||
        requestKey.bearerToken !== bearerToken
      ) {
        requestKey = { serverUrl, bearerToken };
        requestId += 1;
        controller?.abort();
        controller = null;
        setTools([]);
        setError(null);
        setNotice(null);
        setJsonFieldDrafts({});
        setJsonFieldErrors({});
      }
    },
  );
  onCleanup(() => {
    requestId += 1;
    controller?.abort();
    controller = null;
  });

  createEffect(
    () => [props.argumentsValue, showJsonEditor()] as const,
    ([value, json]) => {
      if (!json) setJsonDraft(JSON.stringify(asRecord(value), null, 2));
    },
  );

  const fetchTools = async () => {
    const url = props.serverUrl.trim();
    if (!url) {
      setNotice(null);
      setError("Enter a server URL before fetching tools.");
      return;
    }
    if (props.bearerToken && !props.bearerToken.startsWith("vault:")) {
      setError(
        "Store the bearer token in the workspace vault before fetching tools.",
      );
      setNotice(null);
      return;
    }
    const id = ++requestId;
    controller?.abort();
    const current = new AbortController();
    controller = current;
    setNotice(null);
    setError(null);
    try {
      const fetched = await discover.mutate({
        url,
        token: props.bearerToken || undefined,
        signal: current.signal,
      });
      if (id !== requestId) return;
      setTools(fetched);
      if (fetched.length === 0) {
        setNotice(
          "No tools were found at this endpoint. Check the URL or server configuration.",
        );
      }
    } catch (err) {
      const message = await readFetchError(err);
      if (id === requestId) {
        setTools([]);
        setError(message);
      }
    } finally {
      if (id === requestId) controller = null;
    }
  };

  const updateArgument = (name: string, value: unknown | undefined) => {
    const next = { ...args(), [name]: value };
    if (value === undefined) delete next[name];
    props.onArgumentsChange(next);
    setJsonDraft(JSON.stringify(next, null, 2));
  };

  const handleToolChange = (toolName: string) => {
    props.onSelectTool(toolName);
    setJsonDraft("{}");
    setJsonError(null);
    setJsonFieldDrafts({});
    setJsonFieldErrors({});
    setJsonMode(false);
  };

  const handleJsonChange = (code: string) => {
    setJsonDraft(code);
    try {
      const parsed: unknown = code.trim() === "" ? {} : JSON.parse(code);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        setJsonError("Arguments must be a JSON object.");
        return;
      }
      setJsonError(null);
      props.onArgumentsChange(parsed as Record<string, unknown>);
    } catch {
      setJsonError("Enter a valid JSON object.");
    }
  };

  const handleJsonFieldChange = (name: string, code: string) => {
    setJsonFieldDrafts((current) => ({ ...current, [name]: code }));
    try {
      const parsed: unknown = JSON.parse(code);
      setJsonFieldErrors((current) => {
        const next = { ...current };
        delete next[name];
        return next;
      });
      updateArgument(name, parsed);
    } catch {
      setJsonFieldErrors((current) => ({
        ...current,
        [name]: "Enter valid JSON.",
      }));
    }
  };

  const toolOptions = () => [
    { value: "", label: toolPrompt },
    ...(savedToolMissing()
      ? [
          {
            value: props.selectedTool,
            label: `Saved tool: ${props.selectedTool}`,
          },
        ]
      : []),
    ...tools().map((tool) => ({ value: tool.name, label: tool.name })),
  ];

  return (
    <div class="flex flex-col gap-2" aria-busy={loading() ? "true" : "false"}>
      <div class="flex items-center gap-2">
        <div class="min-w-0 flex-1">
          <OptionSelect
            aria-label="MCP tool"
            value={props.selectedTool}
            options={toolOptions()}
            onChange={handleToolChange}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={loading()}
          onClick={() => void fetchTools()}
        >
          {loading() ? <Spinner /> : null}
          {loading() ? "Fetching…" : "Fetch tools"}
        </Button>
      </div>
      <Show when={error()}>
        <p role="alert" class="text-[10px] text-destructive">
          {error()}
        </p>
      </Show>
      <Show when={notice() && !error()}>
        <output class="text-[10px] text-muted-foreground">{notice()}</output>
      </Show>
      <Show when={savedToolMissing() && !error() && !notice()}>
        <p class="text-[10px] text-amber-500">
          Fetch the current tool list to load this tool’s schema.
        </p>
      </Show>
      <Show when={selectedDefinition()?.description}>
        <p class="text-[10px] text-muted-foreground">
          {selectedDefinition()?.description}
        </p>
      </Show>
      <Show when={props.selectedTool}>
        <fieldset class="flex flex-col gap-2 rounded-md border p-2">
          <legend class="px-1 text-[10px] font-medium text-muted-foreground">
            Arguments
          </legend>
          <p class="text-[10px] text-muted-foreground">
            String values support{" "}
            <code class="rounded bg-muted px-1">{"{path}"}</code> templates from
            the input payload.
          </p>
          <Show when={fields().length > 0 && !jsonMode()}>
            <div class="flex flex-col gap-2">
              <For each={fields()} keyed={(f) => f.name}>
                {(field, index) => {
                  const id = `${editorId}-arg-${index()}`;
                  const value = () =>
                    Object.hasOwn(args(), field().name)
                      ? args()[field().name]
                      : undefined;
                  const fieldError = () =>
                    Object.hasOwn(jsonFieldErrors(), field().name)
                      ? jsonFieldErrors()[field().name]
                      : undefined;
                  const descriptionId = () =>
                    field().description ? `${id}-description` : undefined;
                  const errorId = () =>
                    fieldError() ? `${id}-error` : undefined;
                  const describedBy = () =>
                    [descriptionId(), errorId()]
                      .filter((v): v is string => v !== undefined)
                      .join(" ") || undefined;
                  const label = (
                    <label for={id} class="mb-1 block text-[10px] font-medium">
                      {field().name}
                      <Show when={field().required}>
                        <span class="ml-1 text-amber-500">Required</span>
                      </Show>
                    </label>
                  );
                  const description = (
                    <Show when={field().description}>
                      <p
                        id={descriptionId()}
                        class="mt-1 text-[10px] text-muted-foreground"
                      >
                        {field().description}
                      </p>
                    </Show>
                  );
                  return (
                    <div>
                      {label}
                      <Show when={field().kind === "boolean"}>
                        <Checkbox
                          id={id}
                          aria-required={field().required ? "true" : "false"}
                          aria-describedby={describedBy()}
                          checked={Boolean(value())}
                          onCheckedChange={(checked) =>
                            updateArgument(field().name, checked === true)
                          }
                        />
                      </Show>
                      <Show when={field().kind === "enum"}>
                        <OptionSelect
                          id={id}
                          aria-label={field().name}
                          value={
                            value() === undefined ? "" : JSON.stringify(value())
                          }
                          options={[
                            { value: "", label: "Select an option" },
                            ...(field().options ?? []).map((option) => ({
                              value: JSON.stringify(option),
                              label: String(option),
                            })),
                          ]}
                          onChange={(next) =>
                            updateArgument(
                              field().name,
                              next === "" ? undefined : JSON.parse(next),
                            )
                          }
                        />
                      </Show>
                      <Show when={field().kind === "json"}>
                        <AreaField
                          ariaLabel={field().name}
                          rows={3}
                          value={
                            Object.hasOwn(jsonFieldDrafts(), field().name)
                              ? jsonFieldDrafts()[field().name]
                              : JSON.stringify(value() ?? {}, null, 2)
                          }
                          onChange={(code) =>
                            handleJsonFieldChange(field().name, code)
                          }
                        />
                        <Show when={fieldError()}>
                          <p
                            id={errorId()}
                            role="alert"
                            class="mt-1 text-[10px] text-destructive"
                          >
                            {fieldError()}
                          </p>
                        </Show>
                      </Show>
                      <Show when={field().kind === "number"}>
                        <Input
                          id={id}
                          aria-required={field().required ? "true" : "false"}
                          aria-describedby={describedBy()}
                          type="number"
                          step={String(field().step ?? "any")}
                          class="font-mono"
                          value={
                            typeof value() === "number" ? String(value()) : ""
                          }
                          onValueChange={(raw) => {
                            if (raw === "") {
                              updateArgument(field().name, undefined);
                              return;
                            }
                            const number = Number(raw);
                            if (Number.isFinite(number))
                              updateArgument(field().name, number);
                          }}
                        />
                      </Show>
                      <Show
                        when={
                          !["boolean", "enum", "json", "number"].includes(
                            field().kind,
                          )
                        }
                      >
                        <Input
                          id={id}
                          aria-required={field().required ? "true" : "false"}
                          aria-describedby={describedBy()}
                          type="text"
                          class="font-mono"
                          value={
                            typeof value() === "string"
                              ? (value() as string)
                              : ""
                          }
                          onValueChange={(raw) =>
                            updateArgument(field().name, raw)
                          }
                        />
                      </Show>
                      {description}
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
          <Show when={fields().length > 0}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              class="w-fit px-0"
              aria-expanded={jsonMode() ? "true" : "false"}
              aria-controls={editorId}
              onClick={() => {
                if (!jsonMode()) setJsonDraft(JSON.stringify(args(), null, 2));
                setJsonMode((current) => !current);
                setJsonError(null);
              }}
            >
              {jsonMode() ? "Use schema fields" : "Edit arguments as JSON"}
            </Button>
          </Show>
          <div
            id={editorId}
            class="flex flex-col gap-1"
            hidden={!showJsonEditor()}
          >
            <Show when={fields().length === 0}>
              <p class="text-[10px] text-muted-foreground">
                {selectedDefinition()
                  ? "This tool has no declared input fields. Enter arguments as JSON."
                  : "Fetch the tool list to load its schema. You can still enter arguments as JSON."}
              </p>
            </Show>
            <span id={`${editorId}-label`} class="text-[10px] font-medium">
              Arguments JSON
            </span>
            <CodeEditor
              ariaLabel="MCP arguments JSON"
              code={jsonDraft()}
              language={codeLanguage()}
              onCodeChange={handleJsonChange}
              onLanguageChange={setCodeLanguage}
              minHeight={`${(argumentsDescriptor?.rows ?? 6) * 18}px`}
              maxHeight="240px"
              placeholder={String(argumentsDescriptor?.placeholder ?? "{}")}
            />
            <Show when={jsonError()}>
              <p role="alert" class="text-[10px] text-destructive">
                {jsonError()}
              </p>
            </Show>
          </div>
        </fieldset>
      </Show>
    </div>
  );
}
