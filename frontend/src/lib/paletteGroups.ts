import type { NodeDefinition } from "~/lib/nodeDefinitions";

/** User-facing palette sections (the node `category` drives color only). */
export type PaletteGroupId =
  | "triggers"
  | "flow"
  | "data"
  | "connectivity"
  | "ai"
  | "integrations";

export const PALETTE_GROUPS: {
  id: PaletteGroupId;
  label: string;
  hint: string;
}[] = [
  { id: "triggers", label: "Triggers", hint: "What starts a flow" },
  { id: "flow", label: "Flow", hint: "Branch, repeat, wait and respond" },
  { id: "data", label: "Data", hint: "Transform, store and run code" },
  { id: "connectivity", label: "Connectivity", hint: "Call APIs and services" },
  { id: "ai", label: "AI", hint: "Models, agents and voice" },
  {
    id: "integrations",
    label: "Integrations",
    hint: "Messaging, CRM and plugins",
  },
];

const GROUP_BY_TYPE: Record<string, PaletteGroupId> = {
  "http-in": "triggers",
  timer: "triggers",
  webhook: "triggers",
  "cron-trigger": "triggers",
  "webhook-trigger": "triggers",

  switch: "flow",
  "if-else": "flow",
  loop: "flow",
  delay: "flow",
  batch: "flow",
  debug: "flow",
  "http-out": "flow",

  function: "data",
  json: "data",
  script: "data",
  zen_decision: "data",
  filter: "data",
  mapper: "data",
  aggregator: "data",
  csv: "data",
  database: "data",
  sanitize: "data",

  "http-request": "connectivity",
  mcp: "connectivity",
  openapi: "connectivity",
  mqtt: "connectivity",
  duckle: "connectivity",
  flyte2: "connectivity",
  resonate: "connectivity",

  stt: "ai",
  tts: "ai",
  "conversation-memory": "ai",

  twilio: "integrations",
  whatsapp: "integrations",
  crm: "integrations",
  "human-handoff": "integrations",
};

/** The palette section a node belongs to; plugin nodes are integrations. */
export function paletteGroupOf(def: NodeDefinition): PaletteGroupId {
  const known = GROUP_BY_TYPE[def.type];
  if (known) return known;
  if (def.category === "ai") return "ai";
  if (def.category === "input") return "triggers";
  if (def.category === "logic") return "flow";
  return "integrations";
}

/** Case-insensitive match on label, type and description. */
export function matchesQuery(def: NodeDefinition, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    def.label.toLowerCase().includes(q) ||
    def.type.toLowerCase().includes(q) ||
    def.description.toLowerCase().includes(q)
  );
}

/** Non-empty groups with their matching nodes, in palette order. */
export function groupDefinitions(
  definitions: readonly NodeDefinition[],
  query: string,
): {
  id: PaletteGroupId;
  label: string;
  hint: string;
  nodes: NodeDefinition[];
}[] {
  const matching = definitions.filter((d) => matchesQuery(d, query));
  return PALETTE_GROUPS.map((group) => ({
    ...group,
    nodes: matching.filter((d) => paletteGroupOf(d) === group.id),
  })).filter((group) => group.nodes.length > 0);
}
