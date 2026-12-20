// Paths and the template resolver of the function node's editor. The resolver
// mirrors `crates/q8run-core/src/nodes/function.rs` (one shared fixture is run
// by both test suites). Nothing here imports CodeMirror.

import { uuidV5 } from "~/lib/uuidV5";

export interface TemplatePath {
  /** Dot path, as a `{path}` placeholder reads it. */
  path: string;
  type: "string" | "number" | "boolean" | "null" | "object" | "array";
  /** Short value for the list; empty for objects and arrays. */
  preview: string;
  /** The server cut this string short (the preview ends in "..."). */
  truncated: boolean;
}

const MAX_DEPTH = 6;
const MAX_ENTRIES = 500;

function kindOf(value: unknown): TemplatePath["type"] {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "object";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Dot paths of a sample input. Keys a placeholder cannot address are skipped. */
export function extractPaths(sample: unknown): TemplatePath[] {
  const out: TemplatePath[] = [];
  const visit = (value: unknown, path: string, depth: number) => {
    if (out.length >= MAX_ENTRIES) return;
    if (path) {
      const type = kindOf(value);
      const text = typeof value === "string" ? value : "";
      out.push({
        path,
        type,
        preview:
          type === "object" || type === "array"
            ? ""
            : String(value ?? "null").slice(0, 40),
        truncated: type === "string" && text.endsWith("..."),
      });
    }
    if (depth >= MAX_DEPTH) return;
    if (Array.isArray(value)) {
      // The first item stands for the rest.
      if (value.length > 0)
        visit(value[0], path ? `${path}.0` : "0", depth + 1);
    } else if (isObject(value)) {
      for (const [key, child] of Object.entries(value)) {
        // json_path_lookup splits on "." and the placeholder ends at "}".
        if (key === "" || key.includes(".") || key.includes("}")) continue;
        visit(child, path ? `${path}.${key}` : key, depth + 1);
      }
    }
  };
  visit(sample, "", 0);
  return out;
}

/** Mirror of `json_path_lookup`: null when any segment is missing. */
export function lookupPath(data: unknown, path: string): unknown {
  let current: unknown = data;
  for (const segment of path.split(".")) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return null;
      const item = current[Number(segment)];
      if (item === undefined) return null;
      current = item;
    } else if (isObject(current)) {
      if (!Object.hasOwn(current, segment)) return null;
      current = current[segment];
    } else {
      return null;
    }
  }
  return current === undefined ? null : current;
}

/** JSON with object keys sorted, as the server writes an object into text. */
export function sortedStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedStringify).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${sortedStringify(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const PLACEHOLDER = /\{([^}]+)\}/g;

function render(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  return sortedStringify(value);
}

/** Resolves a template value against the input; `missing` lists unknown paths. */
export function resolveTemplate(
  template: unknown,
  data: unknown,
  missing: string[] = [],
): unknown {
  if (typeof template === "string") {
    if (!template.includes("{")) return template;
    const trimmed = template.trim();
    if (
      trimmed.startsWith("{") &&
      trimmed.endsWith("}") &&
      trimmed.split("{").length === 2
    ) {
      const path = trimmed.slice(1, -1);
      const value = lookupPath(data, path);
      if (value === null) missing.push(path);
      return value;
    }
    return template.replace(PLACEHOLDER, (_, path: string) => {
      const value = lookupPath(data, path);
      if (value === null) missing.push(path);
      return render(value);
    });
  }
  if (Array.isArray(template)) {
    return template.map((t) => resolveTemplate(t, data, missing));
  }
  if (isObject(template)) {
    return Object.fromEntries(
      Object.entries(template).map(([k, t]) => [
        k,
        resolveTemplate(t, data, missing),
      ]),
    );
  }
  return template;
}

export interface FunctionResult {
  output: unknown;
  /** Placeholder paths that were not in the input. */
  missing: string[];
}

/** What the function node outputs for `input`, like `configure` and `process`. */
export function resolveFunctionTemplate(
  config: Record<string, unknown>,
  input: unknown,
): FunctionResult {
  let template: unknown;
  const raw = config.template;
  if (
    raw !== undefined &&
    raw !== null &&
    !(typeof raw === "string" && raw.trim() === "")
  ) {
    if (typeof raw === "string") {
      try {
        template = JSON.parse(raw);
      } catch {
        template = raw;
      }
    } else {
      template = raw;
    }
  } else if (typeof config.code === "string") {
    try {
      const parsed: unknown = JSON.parse(config.code);
      if (typeof parsed === "object" && parsed !== null) template = parsed;
    } catch {
      // not a template
    }
  }
  if (template === undefined) {
    return {
      output: config.outputValue !== undefined ? config.outputValue : input,
      missing: [],
    };
  }
  const missing: string[] = [];
  const output = resolveTemplate(template, input, missing);
  return { output, missing: [...new Set(missing)] };
}

// ─── Which upstream sample to show ──────────────────────────────────────

export interface SampleRun {
  canvasId: string;
  output?: unknown;
}

export interface SampleExecution {
  started_at: string;
  node_logs?: unknown;
}

export interface UpstreamSample {
  value: unknown;
  source: "run" | "history";
  /** Canvas id of the upstream node the sample comes from. */
  nodeId: string;
}

/**
 * The newest real output of the first upstream node that has one: a run in
 * the editor (live or opened) first, then the newest stored run. Null when
 * there is none (the caller falls back to a generated sample).
 */
export function pickUpstreamSample(
  upstreamIds: readonly string[],
  nodeRuns: readonly SampleRun[],
  executions: readonly SampleExecution[],
  flowId: string,
): UpstreamSample | null {
  for (const nodeId of upstreamIds) {
    const run = nodeRuns.find((r) => r.canvasId === nodeId);
    if (run?.output !== undefined && run.output !== null) {
      return { value: run.output, source: "run", nodeId };
    }
  }
  const newestFirst = [...executions].sort((a, b) =>
    b.started_at.localeCompare(a.started_at),
  );
  for (const nodeId of upstreamIds) {
    const engineId = flowId ? uuidV5(nodeId, flowId) : null;
    if (!engineId) continue;
    for (const execution of newestFirst) {
      const logs = execution.node_logs as
        | {
            outputs_dropped?: boolean;
            nodes?: Record<string, { output?: unknown }>;
          }
        | undefined;
      if (!logs || logs.outputs_dropped) continue;
      const output = logs.nodes?.[engineId]?.output;
      if (output !== undefined && output !== null) {
        return { value: output, source: "history", nodeId };
      }
    }
  }
  return null;
}
