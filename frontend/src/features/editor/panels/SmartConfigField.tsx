import { Plus, Trash2 } from "@lucide/solid";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";
import {
  CodeEditor,
  type CodeLanguage,
  detectLanguage,
} from "~/components/common/CodeEditor";
import { OptionSelect } from "~/components/common/OptionSelect";
import { VaultCredentialField } from "~/components/common/VaultCredentialField";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import {
  DB_TYPES,
  HTTP_METHODS,
  HTTP_METHODS_WITH_ANY,
  HTTP_STATUS_CODES,
  lookupField,
} from "~/lib/fieldRegistry";
import {
  MAX_SCRIPT_SOURCE_BYTES,
  scriptSourceByteLength,
} from "~/lib/scriptValidation";
import { cn } from "~/lib/utils";
import { McpToolPicker } from "./McpToolPicker";
import { OpenApiOperationPicker } from "./OpenApiOperationPicker";
import { ScriptParameterForm } from "./ScriptParameterForm";
import { ScriptSecretEnvForm } from "./ScriptSecretEnvForm";
import {
  AreaField,
  CheckField,
  Hint,
  JsonObjectConfigField,
  NumberField,
  type Opt,
  RegistryField,
  SelectField,
  TextField,
  humanizeKey,
} from "./fields";
import {
  AI_NODE_TYPES,
  AI_PROVIDERS,
  EMBEDDING_PROVIDERS,
  DEFAULT_MODELS,
  IF_ELSE_OPERATORS,
  IMAGE_PROVIDERS,
  MODELS_BY_PROVIDER,
  NO_VALUE_IF_OPERATORS,
  SANITIZE_PATTERNS,
  SCRIPT_LANGUAGES,
  STT_PROVIDERS,
  STT_TTS_DEFAULT_MODELS,
  STT_TTS_MODELS,
  STT_TTS_NODES,
  SWITCH_OPERATORS,
  TIMEZONES,
  TTS_PROVIDERS,
  TTS_VOICES,
  WEBHOOK_AUTH_PLACEHOLDERS,
} from "./smartData";

const o = (value: string | number, label: string): Opt => ({ value, label });

/** Fields rendered by dedicated branches instead of the field registry. */
const COMPLEX_FIELDS = new Set([
  "code",
  "provider",
  "model",
  "apiKey",
  "baseUrl",
  "systemPrompt",
  "temperature",
  "maxTokens",
  "vision",
  "tools",
  "schema",
  "mappings",
  "patterns",
  "value",
  "authToken",
  "voice",
  "statusCode",
  "arguments",
  "tool",
]);

export interface SmartFieldProps {
  fieldKey: string;
  value: unknown;
  nodeType: string;
  onChange: (value: unknown) => void;
  allConfig?: Record<string, unknown>;
  onConfigChange?: (key: string, value: unknown) => void;
  onBatchConfigChange?: (updates: Record<string, unknown>) => void;
  nodeLabel?: string;
}

function ariaLabelFor(nodeType: string, fieldKey: string): string | undefined {
  const human = humanizeKey(fieldKey).toLowerCase();
  switch (nodeType) {
    case "script":
      return `Script ${human}`;
    case "mcp":
      return fieldKey === "serverUrl"
        ? "MCP server URL"
        : fieldKey === "bearerToken"
          ? "MCP bearer token"
          : "MCP timeout in milliseconds";
    case "flyte2":
      return `Flyte 2 ${human}`;
    case "resonate":
      return `Resonate ${human}`;
    case "zen_decision":
      return `ZEN decision ${human}`;
    case "duckle":
      return `Duckle ${human}`;
    case "webhook-trigger":
      return `Webhook ${human}`;
    default:
      return undefined;
  }
}

/** Whether a field has a dedicated control (otherwise the panel infers one from the value). */
export function hasSmartField(key: string, nodeType: string): boolean {
  if (lookupField(nodeType, key)) return true;
  if (
    nodeType === "script" &&
    ["source", "parametersSchema", "secretEnv"].includes(key)
  ) {
    return true;
  }
  const inList = (type: string, keys: string[]) =>
    nodeType === type && keys.includes(key);
  return (
    ["method", "statusCode", "url", "timeout", "code"].includes(key) ||
    (key === "action" &&
      [
        "json",
        "mqtt",
        "csv",
        "twilio",
        "whatsapp",
        "conversation-memory",
        "crm",
        "human-handoff",
      ].includes(nodeType)) ||
    inList("csv", ["delimiter", "hasHeaders"]) ||
    inList("aggregator", ["operation", "field", "groupBy"]) ||
    inList("batch", ["size", "field"]) ||
    key === "unit" ||
    inList("database", [
      "dbType",
      "host",
      "port",
      "database",
      "user",
      "password",
      "query",
    ]) ||
    (AI_NODE_TYPES.includes(nodeType) &&
      [
        "provider",
        "model",
        "apiKey",
        "baseUrl",
        "systemPrompt",
        "temperature",
        "maxTokens",
        "categories",
        "context",
        "vision",
      ].includes(key)) ||
    inList("prompt-template", ["template"]) ||
    inList("text-splitter", ["strategy", "chunkSize", "overlap"]) ||
    inList("vector-store", ["action", "collection", "topK", "minScore"]) ||
    inList("structured-output", ["schema", "retries"]) ||
    inList("summarizer", ["strategy", "maxLength", "language"]) ||
    inList("ai-agent", ["tools", "maxIterations"]) ||
    inList("image-gen", ["size", "quality", "style"]) ||
    inList("mqtt", [
      "action",
      "broker",
      "port",
      "topic",
      "qos",
      "clientId",
      "username",
      "password",
      "keepAlive",
    ]) ||
    inList("twilio", [
      "action",
      "accountSid",
      "authToken",
      "fromNumber",
      "baseUrl",
    ]) ||
    inList("whatsapp", [
      "action",
      "phoneNumberId",
      "accessToken",
      "apiVersion",
    ]) ||
    (STT_TTS_NODES.includes(nodeType) &&
      ["provider", "model", "apiKey", "baseUrl", "voice"].includes(key)) ||
    inList("conversation-memory", ["action", "maxMessages", "ttlSeconds"]) ||
    inList("crm", ["provider", "action", "apiKey", "baseUrl"]) ||
    inList("human-handoff", ["action", "priority", "webhookUrl"]) ||
    inList("if-else", [
      "field",
      "operator",
      "value",
      "trueExpression",
      "falseExpression",
    ]) ||
    inList("filter", ["passExpression", "rejectExpression"]) ||
    inList("loop", ["field", "itemExpression"]) ||
    inList("cron-trigger", ["cron", "timezone"]) ||
    inList("webhook-trigger", [
      "method",
      "path",
      "authType",
      "authToken",
      "responseMode",
    ]) ||
    inList("sanitize", ["fields", "strategy", "detectPatterns", "patterns"]) ||
    inList("mapper", ["mappings", "passThrough"])
  );
}

/**
 * The control for one config field, chosen by node type + field key. The
 * choice is made once per mounted instance (the panel remounts per node), so
 * typing never recreates the control.
 */
export function SmartConfigField(props: SmartFieldProps): JSX.Element {
  const t = props.nodeType;
  const k = props.fieldKey;
  const cfg = () => props.allConfig ?? {};
  const aria = ariaLabelFor(t, k);

  // Small builders over the live props, so every control stays reactive.
  const sel = (options: readonly Opt[], fallback?: string | number) => (
    <SelectField
      name={k}
      value={props.value}
      options={options}
      fallback={fallback}
      onChange={props.onChange}
    />
  );
  const txt = (placeholder: string, fallback?: string, mono = true) => (
    <TextField
      name={k}
      value={props.value ?? fallback}
      placeholder={placeholder}
      mono={mono}
      onChange={props.onChange}
    />
  );
  const num = (
    fallback: number,
    extra: { min?: number; max?: number; step?: number; unit?: string } = {},
  ) => (
    <NumberField
      name={k}
      value={props.value}
      fallback={fallback}
      onChange={props.onChange}
      {...extra}
    />
  );
  const area = (placeholder: string, rows: number, resizable = true) => (
    <AreaField
      name={k}
      value={props.value}
      placeholder={placeholder}
      rows={rows}
      resizable={resizable}
      onChange={props.onChange}
    />
  );
  const vault = (placeholder: string, suggested: () => string) => (
    <VaultCredentialField
      value={String(props.value ?? "")}
      onChange={props.onChange}
      placeholder={placeholder}
      suggestedKeyName={suggested()}
    />
  );
  const withHint = (inner: JSX.Element, hint: string) => (
    <div class="flex flex-col gap-1">
      {inner}
      <Hint>{hint}</Hint>
    </div>
  );
  const json = (
    placeholder: string,
    fallback: string,
    min = "100px",
    max = "250px",
  ) => (
    <CodeEditor
      code={String(props.value ?? fallback)}
      language="json"
      onCodeChange={(code) => props.onChange(code)}
      onLanguageChange={() => {}}
      placeholder={placeholder}
      minHeight={min}
      maxHeight={max}
      availableLanguages={["json"]}
    />
  );

  // ── Dedicated JSON editor for Duckle params ──
  if (t === "duckle" && k === "params") {
    const descriptor = lookupField(t, k);
    return (
      <JsonObjectConfigField
        value={props.value}
        onChange={props.onChange}
        ariaLabel="Duckle params JSON"
        placeholder={descriptor?.placeholder}
        hint={descriptor?.hint}
      />
    );
  }

  // ── OpenAPI authentication: a form instead of raw JSON ──
  if (t === "openapi" && k === "auth") {
    const auth = () => (props.value ?? {}) as Record<string, unknown>;
    const set = (patch: Record<string, unknown>) =>
      props.onChange({ ...auth(), ...patch });
    const mode = () => String(auth().type ?? "none");
    return (
      <div class="flex flex-col gap-2">
        <SelectField
          ariaLabel="OpenAPI auth type"
          value={mode()}
          options={[
            o("none", "None"),
            o("bearer", "Bearer token"),
            o("basic", "Basic (user and password)"),
            o("apiKeyHeader", "API key in a header"),
            o("apiKeyQuery", "API key in the query string"),
          ]}
          onChange={(next) => set({ type: String(next) })}
        />
        <Show when={mode() !== "none" && mode() !== "bearer"}>
          <TextField
            ariaLabel="OpenAPI auth name"
            value={auth().name}
            placeholder={
              mode() === "basic"
                ? "User name"
                : mode() === "apiKeyHeader"
                  ? "X-API-Key"
                  : "api_key"
            }
            onChange={(name) => set({ name })}
          />
        </Show>
        <Show when={mode() !== "none"}>
          <VaultCredentialField
            value={String(auth().token ?? "")}
            onChange={(token) => set({ token })}
            placeholder={mode() === "basic" ? "Password" : "Token or key"}
            suggestedKeyName="openapi-credential"
            ariaLabel="OpenAPI auth credential"
          />
        </Show>
      </div>
    );
  }

  // ── Registry-driven fields ──
  if (!COMPLEX_FIELDS.has(k) && !(t === "openapi" && k === "operation")) {
    const desc = lookupField(t, k);
    if (desc) {
      const resolved =
        desc.type === "vault" && desc.suggestedKeyName
          ? {
              ...desc,
              suggestedKeyName: desc.suggestedKeyName.replace(
                "{provider}",
                String(cfg().provider ?? t),
              ),
            }
          : desc;
      return (
        <RegistryField
          desc={resolved}
          value={props.value}
          onChange={props.onChange}
          ariaLabel={aria}
        />
      );
    }
  }

  // ── Pickers ──
  if (k === "tool" && t === "mcp") {
    return (
      <McpToolPicker
        serverUrl={String(cfg().serverUrl ?? "")}
        bearerToken={String(cfg().bearerToken ?? "")}
        selectedTool={String(props.value ?? "")}
        argumentsValue={cfg().arguments}
        onSelectTool={(tool) =>
          props.onBatchConfigChange?.({ tool, arguments: {} })
        }
        onArgumentsChange={(value) =>
          props.onConfigChange?.("arguments", value)
        }
      />
    );
  }
  if (k === "operation" && t === "openapi") {
    return (
      <OpenApiOperationPicker
        baseUrl={String(cfg().baseUrl ?? "")}
        operation={props.value}
        params={cfg().params}
        onSelect={({ operation, baseUrl, params }) =>
          props.onBatchConfigChange?.({
            operation,
            params,
            ...(baseUrl !== undefined ? { baseUrl } : {}),
          })
        }
        onBaseUrlChange={(baseUrl) =>
          props.onConfigChange?.("baseUrl", baseUrl)
        }
        onParamsChange={(params) => props.onConfigChange?.("params", params)}
      />
    );
  }

  // ── Script node ──
  if (t === "script" && k === "source") {
    const source = () => String(props.value ?? "");
    const bytes = () => scriptSourceByteLength(source());
    const language = () =>
      SCRIPT_LANGUAGES.find((c) => c === cfg().language) ?? "typescript";
    const error = () =>
      source().trim() === ""
        ? "Script source is required."
        : bytes() > MAX_SCRIPT_SOURCE_BYTES
          ? `Script source is ${bytes().toLocaleString()} bytes; the limit is 65,536.`
          : null;
    return (
      <div class="flex flex-col gap-1">
        <CodeEditor
          ariaLabel="Script source"
          code={source()}
          language={language()}
          availableLanguages={SCRIPT_LANGUAGES}
          onCodeChange={props.onChange}
          onLanguageChange={(next) => props.onConfigChange?.("language", next)}
          nodeLabel={props.nodeLabel}
          placeholder="Write the isolated script..."
        />
        <p
          role={error() ? "alert" : undefined}
          class={cn(
            "text-xs",
            error() ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {error() ?? `${bytes().toLocaleString()} / 65,536 UTF-8 bytes`}
        </p>
      </div>
    );
  }
  if (t === "script" && k === "parametersSchema") {
    return (
      <ScriptParameterForm
        schema={cfg().parametersSchema}
        parameters={cfg().parameters}
        onSchemaChange={(next) =>
          props.onConfigChange?.("parametersSchema", next)
        }
        onParametersChange={(next) =>
          props.onConfigChange?.("parameters", next)
        }
      />
    );
  }
  if (t === "script" && k === "secretEnv") {
    return (
      <ScriptSecretEnvForm
        value={props.value}
        onChange={(next) => props.onConfigChange?.("secretEnv", next)}
      />
    );
  }

  // ── Code ──
  if (k === "code") {
    const code = () => String(props.value ?? "");
    const isFunction = t === "function";
    return (
      <div class="flex flex-col gap-1">
        <CodeEditor
          code={code()}
          language={(cfg().language as CodeLanguage) || detectLanguage(code())}
          onCodeChange={props.onChange}
          onLanguageChange={(lang) => props.onConfigChange?.("language", lang)}
          placeholder={
            isFunction
              ? "msg  (or a template referencing the input)"
              : undefined
          }
          nodeLabel={props.nodeLabel}
        />
        <Show when={isFunction}>
          <Hint>
            Not executed as JavaScript. The value is used as a template / output
            value to transform or pass through the incoming message.
          </Hint>
        </Show>
      </div>
    );
  }

  // ── Generic HTTP-ish fields ──
  if (k === "method" && t !== "webhook-trigger") {
    return sel(
      HTTP_METHODS.map((m) => o(String(m.value), String(m.label))),
      "GET",
    );
  }
  if (k === "statusCode") return sel(HTTP_STATUS_CODES, 200);
  if (k === "url") return txt("https://api.example.com/endpoint");
  if (k === "timeout") return num(5000, { min: 100, step: 500, unit: "ms" });

  // ── Format nodes ──
  if (k === "action" && t === "json") {
    return sel(
      [
        o("parse", "Parse (string → object)"),
        o("stringify", "Stringify (object → string)"),
        o("extract", "Extract (dot-notation path)"),
      ],
      "parse",
    );
  }
  if (k === "action" && t === "csv") {
    return sel(
      [
        o("parse", "Parse (CSV → JSON)"),
        o("stringify", "Stringify (JSON → CSV)"),
      ],
      "parse",
    );
  }
  if (k === "delimiter" && t === "csv") {
    return sel(
      [
        o(",", ", (comma)"),
        o(";", "; (semicolon)"),
        o("tab", "Tab"),
        o("|", "| (pipe)"),
      ],
      ",",
    );
  }

  // ── Aggregator / batch ──
  if (k === "operation" && t === "aggregator") {
    return sel(
      [
        o("count", "Count"),
        o("sum", "Sum"),
        o("avg", "Average"),
        o("min", "Min"),
        o("max", "Max"),
        o("group_by", "Group By"),
      ],
      "count",
    );
  }
  if ((k === "field" || k === "groupBy") && t === "aggregator") {
    return txt(
      k === "field"
        ? "e.g. amount, price, score"
        : "e.g. category, status, region",
      undefined,
      false,
    );
  }
  if (k === "size" && t === "batch")
    return num(100, { min: 1, step: 10, unit: "items/batch" });
  if (k === "field" && t === "batch")
    return txt("auto-detect (rows, data, results)", undefined, false);

  // ── Database ──
  if (k === "dbType" && t === "database") return sel(DB_TYPES, "postgres");
  if (k === "host" && t === "database")
    return txt("localhost or the server IP", "localhost", false);
  if (k === "port" && t === "database")
    return num(5432, { min: 0, max: 65535 });
  if (k === "database" && t === "database")
    return txt("database_name", undefined, false);
  if (k === "user" && t === "database") return txt("user", undefined, false);
  if (k === "password" && t === "database") {
    return vault(
      "Database password",
      () => `db-${String(cfg().dbType ?? "postgres")}-password`,
    );
  }
  if (k === "query" && t === "database") {
    return (
      <CodeEditor
        code={String(props.value ?? "")}
        language="sql"
        onCodeChange={props.onChange}
        onLanguageChange={() => {}}
        placeholder="SELECT * FROM users WHERE id = $1"
        minHeight="80px"
        maxHeight="200px"
        availableLanguages={["sql"]}
      />
    );
  }

  // ── Delay ──
  if (k === "unit") {
    return sel(
      [o("ms", "Milliseconds"), o("s", "Seconds"), o("m", "Minutes")],
      "ms",
    );
  }

  // ── AI nodes ──
  if (k === "provider" && AI_NODE_TYPES.includes(t)) {
    return (
      <SelectField
        name={k}
        value={props.value}
        fallback="openai"
        options={
          t === "image-gen"
            ? IMAGE_PROVIDERS
            : t === "embeddings"
              ? EMBEDDING_PROVIDERS
              : AI_PROVIDERS
        }
        onChange={(next) => {
          const provider = String(next);
          const model = DEFAULT_MODELS[provider]?.[t] ?? "";
          if (props.onBatchConfigChange)
            props.onBatchConfigChange({ provider, model });
          else props.onChange(provider);
        }}
      />
    );
  }
  if (k === "model" && AI_NODE_TYPES.includes(t)) {
    const models = () => {
      const provider = String(cfg().provider ?? "openai");
      return (
        MODELS_BY_PROVIDER[provider]?.[t] ??
        MODELS_BY_PROVIDER[provider]?.llm ??
        []
      );
    };
    return (
      <SelectField
        name={k}
        value={String(props.value ?? "") || models()[0]?.value || ""}
        options={models()}
        onChange={props.onChange}
      />
    );
  }
  if (k === "apiKey" && AI_NODE_TYPES.includes(t)) {
    return vault("sk-...", () => `${String(cfg().provider ?? t)}-api-key`);
  }
  if (k === "baseUrl" && AI_NODE_TYPES.includes(t))
    return txt("Custom endpoint (optional)", undefined, false);
  if (k === "baseUrl" && STT_TTS_NODES.includes(t))
    return txt("OpenAI-compatible endpoint (optional)", undefined, false);
  if (k === "systemPrompt" && ["llm", "ai-agent"].includes(t)) {
    return area("You are a helpful assistant...", 4);
  }
  if (k === "temperature" && ["llm", "classifier", "ai-agent"].includes(t)) {
    return num(0.7, { min: 0, max: 2, step: 0.1 });
  }
  if (k === "maxTokens" && ["llm", "classifier"].includes(t))
    return num(1024, { min: 1 });
  if (k === "categories" && t === "classifier")
    return txt("positive, negative, neutral", undefined, false);
  if (k === "context" && t === "classifier")
    return txt("What are you classifying?", undefined, false);
  if (k === "template" && t === "prompt-template") {
    return area("Hello {{name}}, you asked: {{prompt}}", 5);
  }
  if (k === "strictMode" && t === "prompt-template") return null;

  if (k === "strategy" && t === "text-splitter") {
    return sel(
      [
        o("fixed", "Fixed size"),
        o("sentences", "By sentences"),
        o("paragraphs", "By paragraphs"),
        o("tokens", "By tokens (approx)"),
      ],
      "fixed",
    );
  }
  if (k === "chunkSize" && t === "text-splitter")
    return num(512, { min: 50, step: 50, unit: "chars" });
  if (k === "overlap" && t === "text-splitter")
    return num(50, { min: 0, step: 10, unit: "chars" });

  if (k === "action" && t === "vector-store") {
    return sel(
      [
        o("store", "Store embedding"),
        o("search", "Search similar"),
        o("delete", "Delete entry"),
        o("clear", "Clear collection"),
      ],
      "store",
    );
  }
  if (k === "collection" && t === "vector-store")
    return txt("Collection name", "default", false);
  if (k === "topK" && t === "vector-store") return num(5, { min: 1, max: 100 });
  if (k === "minScore" && t === "vector-store")
    return num(0, { min: 0, max: 1, step: 0.05 });

  if (k === "schema" && t === "structured-output") {
    return json(
      '{"type":"object","properties":{"name":{"type":"string"}}}',
      "{}",
    );
  }
  if (k === "retries" && t === "structured-output")
    return num(2, { min: 0, max: 5 });

  if (k === "strategy" && t === "summarizer") {
    return sel(
      [
        o("simple", "Simple (full text)"),
        o("map-reduce", "Map-Reduce (long docs)"),
      ],
      "simple",
    );
  }
  if (k === "maxLength" && t === "summarizer")
    return num(200, { min: 50, step: 50, unit: "words" });
  if (k === "language" && t === "summarizer") {
    return txt("Output language (empty = same as input)", undefined, false);
  }

  if (k === "tools" && t === "ai-agent") {
    return json(
      '[{"name":"search","description":"Search the web","parameters":{...}}]',
      "[]",
    );
  }
  if (k === "maxIterations" && t === "ai-agent")
    return num(5, { min: 1, max: 20 });

  if (k === "size" && t === "image-gen") {
    return sel(
      [
        o("1024x1024", "1024 x 1024 (Square)"),
        o("1024x1792", "1024 x 1792 (Portrait)"),
        o("1792x1024", "1792 x 1024 (Landscape)"),
      ],
      "1024x1024",
    );
  }
  if (k === "quality" && t === "image-gen")
    return sel([o("standard", "Standard"), o("hd", "HD")], "standard");
  if (k === "style" && t === "image-gen")
    return sel([o("vivid", "Vivid"), o("natural", "Natural")], "vivid");

  // ── MQTT ──
  if (k === "action" && t === "mqtt")
    return sel(
      [o("publish", "Publish"), o("subscribe", "Subscribe")],
      "publish",
    );
  if (k === "broker" && t === "mqtt")
    return txt("localhost", "localhost", false);
  if (k === "port" && t === "mqtt") return num(1883, { min: 1, max: 65535 });
  if (k === "topic" && t === "mqtt")
    return txt("q8run/default", "q8run/default", false);
  if (k === "qos" && t === "mqtt") {
    return sel(
      [
        o(0, "0 - At most once"),
        o(1, "1 - At least once"),
        o(2, "2 - Exactly once"),
      ],
      0,
    );
  }
  if (k === "clientId" && t === "mqtt")
    return txt("auto-generated", undefined, false);
  if (k === "username" && t === "mqtt")
    return txt("optional", undefined, false);
  if (k === "password" && t === "mqtt")
    return vault("MQTT password (optional)", () => "mqtt-password");
  if (k === "keepAlive" && t === "mqtt")
    return num(30, { min: 1, step: 1, unit: "s" });

  // ── Vision toggle (LLM) ──
  if (k === "vision" && t === "llm") {
    return (
      <CheckField
        value={props.value}
        label="Enable image analysis (GPT-4o, Claude, LLaVA)"
        onChange={props.onChange}
      />
    );
  }

  // ── Twilio / WhatsApp ──
  if (k === "action" && t === "twilio") {
    return sel(
      [
        o("sms", "Send SMS"),
        o("call", "Make Call"),
        o("lookup", "Lookup Number"),
      ],
      "sms",
    );
  }
  if (k === "accountSid" && t === "twilio")
    return txt("ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", undefined, false);
  if (k === "authToken" && t === "twilio")
    return vault("Twilio Auth Token", () => "twilio-auth-token");
  if (k === "fromNumber" && t === "twilio")
    return txt("+1234567890", undefined, false);
  if (k === "baseUrl" && t === "twilio")
    return txt("Custom endpoint (optional)", undefined, false);
  if (k === "action" && t === "whatsapp") {
    return sel(
      [
        o("send_text", "Send Text"),
        o("send_template", "Send Template"),
        o("send_media", "Send Media"),
      ],
      "send_text",
    );
  }
  if (k === "phoneNumberId" && t === "whatsapp")
    return txt("Phone Number ID", undefined, false);
  if (k === "accessToken" && t === "whatsapp")
    return vault("Meta Access Token", () => "whatsapp-access-token");
  if (k === "apiVersion" && t === "whatsapp") {
    return sel(
      [o("v18.0", "v18.0"), o("v19.0", "v19.0"), o("v20.0", "v20.0")],
      "v18.0",
    );
  }

  // ── Speech ──
  if (k === "provider" && STT_TTS_NODES.includes(t)) {
    return (
      <SelectField
        name={k}
        value={props.value}
        fallback="openai"
        options={t === "stt" ? STT_PROVIDERS : TTS_PROVIDERS}
        onChange={(next) => {
          const provider = String(next);
          const model = STT_TTS_DEFAULT_MODELS[t]?.[provider] ?? "";
          // A voice id belongs to one provider: moving to another needs its own.
          const voice =
            t === "tts" ? TTS_VOICES[provider]?.[0]?.value : undefined;
          if (props.onBatchConfigChange)
            props.onBatchConfigChange(
              voice === undefined
                ? { provider, model }
                : { provider, model, voice },
            );
          else props.onChange(provider);
        }}
      />
    );
  }
  if (k === "apiKey" && STT_TTS_NODES.includes(t)) {
    return vault("API Key", () => `${String(cfg().provider ?? t)}-api-key`);
  }
  if (k === "model" && STT_TTS_NODES.includes(t)) {
    const list = () =>
      STT_TTS_MODELS[t]?.[String(cfg().provider ?? "openai")] ?? [];
    return (
      <SelectField
        name={k}
        value={props.value ?? list()[0]?.value ?? ""}
        options={list()}
        onChange={props.onChange}
      />
    );
  }
  if (k === "voice" && t === "tts") {
    const list = () =>
      TTS_VOICES[String(cfg().provider ?? "openai")] ?? TTS_VOICES.openai ?? [];
    return (
      <SelectField
        name={k}
        value={props.value ?? list()[0]?.value ?? ""}
        options={list()}
        onChange={props.onChange}
      />
    );
  }

  // ── Conversation memory / CRM / handoff ──
  if (k === "action" && t === "conversation-memory") {
    return sel(
      [
        o("save", "Save Message"),
        o("load", "Load History"),
        o("clear", "Clear Conversation"),
        o("list", "List Conversations"),
      ],
      "save",
    );
  }
  if (k === "maxMessages" && t === "conversation-memory")
    return num(50, { min: 1, max: 500, unit: "msgs" });
  if (k === "ttlSeconds" && t === "conversation-memory")
    return num(3600, { min: 60, step: 60, unit: "sec" });
  if (k === "provider" && t === "crm")
    return sel(
      [o("hubspot", "HubSpot"), o("salesforce", "Salesforce")],
      "hubspot",
    );
  if (k === "action" && t === "crm") {
    return sel(
      [
        o("create_contact", "Create Contact"),
        o("update_contact", "Update Contact"),
        o("get_contact", "Get Contact"),
        o("search_contacts", "Search Contacts"),
        o("create_deal", "Create Deal"),
        o("list_deals", "List Deals"),
      ],
      "create_contact",
    );
  }
  if (k === "apiKey" && t === "crm") {
    return vault(
      "API Key / Access Token",
      () => `${String(cfg().provider ?? "crm")}-api-key`,
    );
  }
  if (k === "baseUrl" && t === "crm")
    return txt(
      "Salesforce instance URL, or a custom HubSpot endpoint (optional)",
      undefined,
      false,
    );
  if (k === "action" && t === "human-handoff") {
    return sel(
      [
        o("escalate", "Escalate"),
        o("check_status", "Check Status"),
        o("assign", "Assign Agent"),
        o("resolve", "Resolve"),
      ],
      "escalate",
    );
  }
  if (k === "priority" && t === "human-handoff") {
    return sel(
      [
        o("low", "Low"),
        o("medium", "Medium"),
        o("high", "High"),
        o("urgent", "Urgent"),
      ],
      "medium",
    );
  }
  if (k === "webhookUrl" && t === "human-handoff") {
    return txt("https://your-system.com/webhook (optional)", undefined, false);
  }

  // ── Logic nodes ──
  if (k === "field" && t === "if-else")
    return txt("payload.status", undefined, false);
  if (k === "operator" && t === "if-else") return sel(IF_ELSE_OPERATORS, "==");
  if (k === "value" && t === "if-else") {
    return (
      <Show
        when={!NO_VALUE_IF_OPERATORS.has(String(cfg().operator ?? "=="))}
        fallback={
          <span class="text-xs italic text-muted-foreground">
            No value needed for this operator
          </span>
        }
      >
        {txt("Compare value", undefined, false)}
      </Show>
    );
  }
  if (k === "trueExpression" && t === "if-else") {
    return withHint(
      area('Example:\n{ "amount": ".amount * 10" }', 3),
      'JSON mapping for True branch. Use ".field" to reference input values, supports * + - /',
    );
  }
  if (k === "falseExpression" && t === "if-else") {
    return withHint(
      area('Example:\n{ "amount": ".amount * 5" }', 3),
      'JSON mapping for False branch. Use ".field" to reference input values, supports * + - /',
    );
  }
  if (k === "passExpression" && t === "filter") {
    return withHint(
      txt('{"score": ".age * 2"}'),
      'Transform for Pass output. Use ".field" refs + math operators',
    );
  }
  if (k === "rejectExpression" && t === "filter") {
    return withHint(
      txt('{"reason": "rejected"}'),
      'Transform for Reject output. Use ".field" refs + math operators',
    );
  }
  if (k === "field" && t === "loop") return txt("payload.items");
  if (k === "itemExpression" && t === "loop") {
    return withHint(
      txt('{"name": ".name", "total": ".price * .qty"}'),
      'Transform each item. ".field" references item properties',
    );
  }

  // ── Triggers ──
  if (k === "cron" && t === "cron-trigger") {
    return withHint(
      txt("0 * * * *"),
      'Format: min hour dom month dow (e.g. "0 9 * * 1-5" = weekdays 9am)',
    );
  }
  if (k === "timezone" && t === "cron-trigger") return sel(TIMEZONES, "UTC");
  if (k === "method" && t === "webhook-trigger") {
    return sel(
      HTTP_METHODS_WITH_ANY.map((m) => o(String(m.value), String(m.label))),
      "POST",
    );
  }
  if (k === "path" && t === "webhook-trigger") {
    return withHint(
      txt("/my-webhook"),
      "Sub-path after /hook/{workspace_slug}/{flow_id}/",
    );
  }
  if (k === "authType" && t === "webhook-trigger") {
    return sel(
      [
        o("none", "None"),
        o("bearer", "Bearer Token"),
        o("basic", "Basic Auth"),
        o("hmac", "HMAC-SHA256 (body only, no replay protection)"),
        o("hmac-sha256-replay", "HMAC-SHA256 with replay protection"),
      ],
      "none",
    );
  }
  if (k === "authToken" && t === "webhook-trigger") {
    const authType = () => String(cfg().authType ?? "none");
    return (
      <Show
        when={authType() !== "none"}
        fallback={
          <span class="text-xs italic text-muted-foreground">
            No auth required
          </span>
        }
      >
        <VaultCredentialField
          value={String(props.value ?? "")}
          onChange={props.onChange}
          placeholder={WEBHOOK_AUTH_PLACEHOLDERS[authType()] ?? "Auth token"}
          suggestedKeyName={`webhook-${authType()}-token`}
          ariaLabel={`Webhook ${humanizeKey(k).toLowerCase()}`}
        />
      </Show>
    );
  }
  if (k === "responseMode" && t === "webhook-trigger") {
    return sel(
      [
        o("last_node", "Last Node Output"),
        o("immediate", "Immediate (202 Accepted)"),
      ],
      "last_node",
    );
  }

  // ── Mapper ──
  if (t === "mapper" && k === "mappings")
    return <MappingsEditor value={props.value} onChange={props.onChange} />;
  if (t === "mapper" && k === "passThrough") {
    return (
      <CheckField
        value={props.value}
        label="Include all original fields (merge mode)"
        onChange={props.onChange}
      />
    );
  }

  // ── Sanitize ──
  if (t === "sanitize" && k === "fields") {
    return withHint(
      area("headers.authorization, body.password, body.ssn", 3, false),
      "Comma-separated dot-notation paths to sanitize",
    );
  }
  if (t === "sanitize" && k === "strategy") {
    return sel(
      [
        o("mask", "Mask (sk-***x8Y)"),
        o("redact", "Redact ([REDACTED])"),
        o("hash", "Hash (SHA-256)"),
        o("remove", "Remove (set null)"),
      ],
      "mask",
    );
  }
  if (t === "sanitize" && k === "detectPatterns") {
    return (
      <CheckField
        value={props.value}
        label="Auto-detect sensitive patterns in all values"
        onChange={props.onChange}
      />
    );
  }
  if (t === "sanitize" && k === "patterns") {
    const current = () =>
      String(props.value ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    const toggle = (id: string, on: boolean) => {
      const next = on
        ? [...current().filter((p) => p !== id), id]
        : current().filter((p) => p !== id);
      props.onChange(next.join(","));
    };
    return (
      <div class="flex flex-col gap-1.5">
        <For each={SANITIZE_PATTERNS}>
          {(p) => (
            // oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the SolidUI Checkbox renders the control
            <label class="flex cursor-pointer items-center gap-2">
              <Checkbox
                aria-label={p.label}
                checked={current().includes(p.id)}
                onCheckedChange={(checked) => toggle(p.id, checked === true)}
              />
              <span class="text-xs">{p.label}</span>
            </label>
          )}
        </For>
      </div>
    );
  }

  return null;
}

interface Mapping {
  from: string;
  to: string;
}

/** Source path → target key rows of the Mapper node. */
function MappingsEditor(props: {
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const mappings = (): Mapping[] =>
    Array.isArray(props.value)
      ? (props.value as Mapping[])
      : [{ from: "", to: "" }];
  const update = (idx: number, field: keyof Mapping, val: string) =>
    props.onChange(
      mappings().map((m, i) => (i === idx ? { ...m, [field]: val } : m)),
    );
  const remove = (idx: number) => {
    if (mappings().length <= 1) return;
    props.onChange(mappings().filter((_, i) => i !== idx));
  };
  return (
    <div class="flex flex-col gap-1.5">
      <div class="grid grid-cols-[1fr_auto_1fr_auto] gap-1.5 text-xs text-muted-foreground">
        <span>Source (input path)</span>
        <span />
        <span>Target (output key)</span>
        <span />
      </div>
      <For each={mappings()} keyed={false}>
        {(m, idx) => (
          <div class="flex items-center gap-1.5">
            <Input
              value={m().from}
              placeholder="body.name"
              aria-label={`Mapping ${idx + 1} source`}
              class="flex-1 font-mono"
              onValueChange={(v) => update(idx, "from", v)}
            />
            <span class="text-muted-foreground">→</span>
            <Input
              value={m().to}
              placeholder="name"
              aria-label={`Mapping ${idx + 1} target`}
              class="flex-1 font-mono"
              onValueChange={(v) => update(idx, "to", v)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="Remove mapping"
              aria-label={`Remove mapping ${idx + 1}`}
              disabled={mappings().length <= 1}
              onClick={() => remove(idx)}
            >
              <Trash2 />
            </Button>
          </div>
        )}
      </For>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        class="w-fit text-foreground"
        onClick={() => props.onChange([...mappings(), { from: "", to: "" }])}
      >
        <Plus /> Add field mapping
      </Button>
    </div>
  );
}

export interface SwitchRule {
  type: string;
  value?: string;
  port: string;
  transform?: string;
}

/** Inline rules editor for Switch nodes. */
export function SwitchRulesEditor(props: {
  rules: SwitchRule[];
  outputs: { id: string; name: string }[];
  onChange: (rules: SwitchRule[]) => void;
}) {
  const noValueOps = new Set(["empty", "notempty", "true", "false"]);
  const update = (index: number, field: keyof SwitchRule, val: string) =>
    props.onChange(
      props.rules.map((r, i) => (i === index ? { ...r, [field]: val } : r)),
    );
  const add = () => {
    const nextPort = props.outputs.find(
      (out) =>
        out.id !== "default" && !props.rules.some((r) => r.port === out.id),
    );
    props.onChange([
      ...props.rules,
      {
        type: "eq",
        value: "",
        port: nextPort?.id ?? props.outputs[0]?.id ?? "out1",
      },
    ]);
  };
  const portOptions = () =>
    props.outputs
      .filter((out) => out.id !== "default")
      .map((out) => o(out.id, out.name));
  return (
    <div class="flex flex-col gap-2">
      <For each={props.rules} keyed={false}>
        {(rule, i) => (
          <div class="flex flex-col gap-1.5 rounded-md border bg-muted/30 p-2">
            <div class="flex items-center gap-1.5">
              <span class="w-4 text-xs text-muted-foreground">{i + 1}.</span>
              <div class="flex-1">
                <OptionSelect
                  aria-label={`Rule ${i + 1} operator`}
                  value={rule().type}
                  options={SWITCH_OPERATORS}
                  onChange={(v) => update(i, "type", v)}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove rule ${i + 1}`}
                onClick={() =>
                  props.onChange(props.rules.filter((_, idx) => idx !== i))
                }
              >
                <Trash2 />
              </Button>
            </div>
            <div class="flex items-center gap-1.5">
              <Show when={!noValueOps.has(rule().type)}>
                <Input
                  value={rule().value ?? ""}
                  placeholder="value"
                  aria-label={`Rule ${i + 1} value`}
                  class="flex-1 font-mono"
                  onValueChange={(v) => update(i, "value", v)}
                />
              </Show>
              <span class="text-muted-foreground">→</span>
              <div class="w-28">
                <OptionSelect
                  aria-label={`Rule ${i + 1} output`}
                  value={rule().port}
                  options={portOptions()}
                  onChange={(v) => update(i, "port", v)}
                />
              </div>
            </div>
            <Input
              value={rule().transform ?? ""}
              placeholder='Transform: {"amount":".amount * 2"}'
              aria-label={`Rule ${i + 1} transform`}
              class="font-mono"
              onValueChange={(v) => update(i, "transform", v)}
            />
          </div>
        )}
      </For>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="w-full justify-start"
        onClick={add}
      >
        <Plus /> Add rule
      </Button>
    </div>
  );
}
