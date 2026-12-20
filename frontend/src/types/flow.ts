export type PortType =
  | "any"
  | "string"
  | "number"
  | "boolean"
  | "object"
  | "array"
  | "binary";

export type NodeCategory =
  | "input"
  | "process"
  | "output"
  | "logic"
  | "data"
  | "ai"
  | "communication"
  | "security"
  | "plugin";

export type NodeStatus =
  | "idle"
  | "running"
  | "waiting_external"
  | "success"
  | "error"
  | "disabled";

export type FlowStatus =
  | "idle"
  | "running"
  | "paused"
  | "completed"
  | "error"
  | "stopped";

export interface PortDefinition {
  id: string;
  name: string;
  type: PortType;
  required?: boolean;
}

export interface Q8NodeData {
  [key: string]: unknown;
  label: string;
  type: string;
  category: NodeCategory;
  icon: string;
  config: Record<string, unknown>;
  status: NodeStatus;
  /** Switched off by the user: the run skips it and passes data through. */
  disabled?: boolean;
  lastOutput?: unknown;
  inputs: PortDefinition[];
  outputs: PortDefinition[];
}

// Server response types are derived from their runtime schemas.
export type {
  CreateFlowResponse,
  FlowDetail,
  FlowListResponse,
  FlowSummary,
} from "~/lib/schemas";

export interface CreateFlowRequest {
  name: string;
  description?: string;
}

/** Port type colours: theme tokens (see styles/tokens.css), not literals. */
export const PORT_COLORS: Record<PortType, string> = {
  any: "var(--port-any)",
  string: "var(--port-string)",
  number: "var(--port-number)",
  boolean: "var(--port-boolean)",
  object: "var(--port-object)",
  array: "var(--port-array)",
  binary: "var(--port-binary)",
};

/** Colour of a port that carries errors. */
export const ERROR_PORT_COLOR = "var(--port-error)";

/** Node category colours: theme tokens (see styles/tokens.css), not literals. */
export const CATEGORY_COLORS: Record<NodeCategory, string> = {
  input: "var(--cat-input)",
  process: "var(--cat-process)",
  output: "var(--cat-output)",
  logic: "var(--cat-logic)",
  data: "var(--cat-data)",
  ai: "var(--cat-ai)",
  communication: "var(--cat-communication)",
  security: "var(--cat-security)",
  plugin: "var(--cat-plugin)",
};

/** `color` as a translucent tint (header / icon chip backgrounds). */
export const tint = (color: string, percent: number) =>
  `color-mix(in oklab, ${color} ${percent}%, transparent)`;
