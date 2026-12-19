import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
} from "solid-js";
import { CodeEditor } from "~/components/common/CodeEditor";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { type McpArgumentField, schemaToFields } from "~/lib/mcpSchemaForm";
import {
  MAX_SCRIPT_FIELDS,
  isScriptParameterValueTypeValid,
} from "~/lib/scriptValidation";

const EMPTY_SCHEMA = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
};

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const toText = (parameters: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(asRecord(parameters)).map(([name, item]) => [
      name,
      typeof item === "string" ? item : String(item),
    ]),
  );

/** Schema editor plus a value form for a script node's parameters. */
export function ScriptParameterForm(props: {
  schema: unknown;
  parameters: unknown;
  onSchemaChange: (schema: Record<string, unknown>) => void;
  onParametersChange: (parameters: Record<string, unknown>) => void;
}) {
  const id = createUniqueId();
  const [schemaText, setSchemaText] = createSignal(
    JSON.stringify(props.schema ?? EMPTY_SCHEMA, null, 2),
  );
  const [schemaError, setSchemaError] = createSignal<string | null>(null);
  const [parameterText, setParameterText] = createSignal(
    toText(props.parameters),
  );
  // Our own writes echo back through props; skip re-adopting them.
  let lastSchemaWrite: string | null = null;
  let lastParametersWrite: string | null = null;

  const values = () => asRecord(props.parameters);
  const schemaRecord = () => asRecord(props.schema);
  const properties = () => asRecord(schemaRecord().properties);
  const fields = createMemo(() => schemaToFields(props.schema));

  const hasUnsupportedSchema = () => {
    const schema = schemaRecord();
    const rawProperties = schema.properties;
    const required = schema.required;
    const requiredIsValid =
      required === undefined ||
      (Array.isArray(required) &&
        required.every(
          (name) =>
            typeof name === "string" && Object.hasOwn(properties(), name),
        ) &&
        new Set(required).size === required.length);
    return (
      schema.type !== "object" ||
      rawProperties === null ||
      typeof rawProperties !== "object" ||
      Array.isArray(rawProperties) ||
      Object.keys(properties()).length > MAX_SCRIPT_FIELDS ||
      Object.keys(properties()).some((name) => name.trim() === "") ||
      Object.keys(schema).some(
        (key) =>
          ![
            "type",
            "properties",
            "required",
            "additionalProperties",
            "description",
          ].includes(key),
      ) ||
      (schema.additionalProperties !== undefined &&
        schema.additionalProperties !== false) ||
      (schema.description !== undefined &&
        typeof schema.description !== "string") ||
      !requiredIsValid ||
      Object.values(properties()).some((property) => {
        const definition = asRecord(property);
        return (
          property === null ||
          typeof property !== "object" ||
          Array.isArray(property) ||
          Object.keys(definition).some(
            (key) => !["type", "description"].includes(key),
          ) ||
          (definition.description !== undefined &&
            typeof definition.description !== "string") ||
          (definition.type !== "string" &&
            definition.type !== "number" &&
            definition.type !== "boolean")
        );
      })
    );
  };

  const missingRequired = () =>
    fields().filter(
      (field) => field.required && !Object.hasOwn(values(), field.name),
    );
  const unknownParameters = () =>
    Object.keys(values()).filter((name) => !Object.hasOwn(properties(), name));

  createEffect(
    () => props.schema,
    (schema) => {
      const nextText = JSON.stringify(schema ?? EMPTY_SCHEMA, null, 2);
      if (lastSchemaWrite === nextText) {
        lastSchemaWrite = null;
        return;
      }
      lastSchemaWrite = null;
      setSchemaText(nextText);
      setSchemaError(null);
    },
  );

  createEffect(
    () => props.parameters,
    (parameters) => {
      const nextText = JSON.stringify(asRecord(parameters));
      if (lastParametersWrite === nextText) {
        lastParametersWrite = null;
        return;
      }
      lastParametersWrite = null;
      setParameterText(toText(parameters));
    },
  );

  const updateSchema = (text: string) => {
    setSchemaText(text);
    try {
      const parsed: unknown = JSON.parse(text);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        setSchemaError("Schema must be a JSON object.");
        return;
      }
      lastSchemaWrite = JSON.stringify(parsed, null, 2);
      setSchemaError(null);
      props.onSchemaChange(parsed as Record<string, unknown>);
    } catch {
      setSchemaError("Enter valid JSON to update the schema.");
    }
  };

  const updateParameter = (field: McpArgumentField, raw: string) => {
    setParameterText((current) => ({ ...current, [field.name]: raw }));
    const entries = Object.entries(values()).filter(
      ([name]) => name !== field.name,
    );
    if (raw !== "") {
      let parameterValue: unknown = raw;
      if (field.kind === "number") {
        const number = Number(raw);
        parameterValue =
          raw.trim() !== "" && Number.isFinite(number) ? number : raw;
      } else if (field.kind === "boolean" && raw === "true") {
        parameterValue = true;
      } else if (field.kind === "boolean" && raw === "false") {
        parameterValue = false;
      }
      entries.push([field.name, parameterValue]);
    }
    const next = Object.fromEntries(entries);
    lastParametersWrite = JSON.stringify(next);
    props.onParametersChange(next);
  };

  const removeUnknown = (name: string) => {
    const next = Object.fromEntries(
      Object.entries(values()).filter(([key]) => key !== name),
    );
    lastParametersWrite = JSON.stringify(next);
    props.onParametersChange(next);
  };

  const scalarFields = () =>
    fields().filter((f) => f.kind !== "enum" && f.kind !== "json");

  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-col gap-1">
        <span class="text-[10px] font-medium text-muted-foreground">
          Parameters schema
        </span>
        <CodeEditor
          ariaLabel="Script parameters schema JSON"
          code={schemaText()}
          language="json"
          availableLanguages={["json"]}
          onCodeChange={updateSchema}
          onLanguageChange={() => {}}
          minHeight="100px"
          maxHeight="220px"
          placeholder={JSON.stringify(EMPTY_SCHEMA, null, 2)}
        />
        <Show
          when={schemaError()}
          fallback={
            <p class="text-[10px] text-muted-foreground">
              Declare string, number, or boolean fields. Values may use input
              templates such as{" "}
              <code class="rounded bg-muted px-1">{"{payload.id}"}</code>.
            </p>
          }
        >
          <p role="alert" class="text-[10px] text-destructive">
            {schemaError()}
          </p>
        </Show>
      </div>
      <fieldset class="flex flex-col gap-2 rounded-md border p-2">
        <legend class="px-1 text-[10px] font-medium text-muted-foreground">
          Parameters
        </legend>
        <Show when={hasUnsupportedSchema()}>
          <p role="alert" class="text-[10px] text-amber-500">
            Use an object schema with at most 32 string, number, or boolean
            fields. Set additionalProperties to false.
          </p>
        </Show>
        <Show when={Object.keys(values()).length > MAX_SCRIPT_FIELDS}>
          <p role="alert" class="text-[10px] text-amber-500">
            Script parameters may contain at most {MAX_SCRIPT_FIELDS} fields.
          </p>
        </Show>
        <Show when={missingRequired().length > 0}>
          <p role="alert" class="text-[10px] text-amber-500">
            Required parameters:{" "}
            {missingRequired()
              .map((f) => f.name)
              .join(", ")}
            .
          </p>
        </Show>
        <Show
          when={fields().length > 0}
          fallback={
            <p class="text-[10px] text-muted-foreground">
              Add properties to the schema to configure script parameters.
            </p>
          }
        >
          <div class="flex flex-col gap-2">
            <For each={scalarFields()} keyed={(f) => f.name}>
              {(field, index) => {
                const fieldId = `${id}-parameter-${index()}`;
                const current = () => values()[field().name];
                const value = () => {
                  const c = current();
                  return (
                    parameterText()[field().name] ??
                    (typeof c === "string" ||
                    typeof c === "number" ||
                    typeof c === "boolean"
                      ? String(c)
                      : "")
                  );
                };
                const isTemplate = () => {
                  const v = value();
                  const expr =
                    v.startsWith("{") && v.endsWith("}") ? v.slice(1, -1) : "";
                  return (
                    expr.trim() !== "" &&
                    !expr.includes("{") &&
                    !expr.includes("}")
                  );
                };
                const invalid = () => {
                  const f = field();
                  const v = value();
                  return (
                    (Object.hasOwn(values(), f.name) &&
                      !isScriptParameterValueTypeValid(f.kind, current())) ||
                    (f.kind === "number" &&
                      v !== "" &&
                      (v.trim() === "" ||
                        (!Number.isFinite(Number(v)) && !isTemplate()))) ||
                    (f.kind === "boolean" &&
                      v !== "" &&
                      !["true", "false"].includes(v) &&
                      !isTemplate())
                  );
                };
                return (
                  <div>
                    <label
                      for={fieldId}
                      class="mb-1 flex items-center gap-1.5 text-[10px]"
                    >
                      <span class="font-mono font-medium">{field().name}</span>
                      <Show when={field().required}>
                        <span class="text-amber-500">required</span>
                      </Show>
                    </label>
                    <Input
                      id={fieldId}
                      value={value()}
                      aria-required={field().required ? "true" : "false"}
                      aria-describedby={
                        invalid()
                          ? `${fieldId}-hint ${fieldId}-error`
                          : `${fieldId}-hint`
                      }
                      aria-invalid={
                        invalid() ||
                        (field().required &&
                          !Object.hasOwn(values(), field().name))
                          ? "true"
                          : "false"
                      }
                      class="font-mono"
                      placeholder={
                        field().kind === "boolean"
                          ? "true, false, or {payload.enabled}"
                          : field().kind === "number"
                            ? "42 or {payload.count}"
                            : "Value or {payload.name}"
                      }
                      onValueChange={(v) => updateParameter(field(), v)}
                    />
                    <p
                      id={`${fieldId}-hint`}
                      class="mt-1 text-[10px] text-muted-foreground"
                    >
                      {field().description ??
                        `Expected ${field().kind}; use a template such as {payload.id} for input values.`}
                    </p>
                    <Show when={invalid()}>
                      <p
                        id={`${fieldId}-error`}
                        role="alert"
                        class="mt-1 text-[10px] text-destructive"
                      >
                        {field().kind === "number"
                          ? "Enter a finite number or an input template."
                          : field().kind === "boolean"
                            ? "Use true, false, or an input template."
                            : "Enter a string value."}
                      </p>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
        <Show when={unknownParameters().length > 0}>
          <div class="flex flex-col items-start gap-1 border-t pt-2">
            <p class="text-[10px] text-muted-foreground">
              Remove values for fields no longer declared in the schema:
            </p>
            <For each={unknownParameters()}>
              {(name) => (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => removeUnknown(name)}
                >
                  Remove <code class="font-mono">{name}</code>
                </Button>
              )}
            </For>
          </div>
        </Show>
      </fieldset>
    </div>
  );
}
