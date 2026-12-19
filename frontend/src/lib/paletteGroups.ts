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

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * How well a node matches a search, lower is better, `null` for no match:
 * 0 exact name, 1 name prefix, 2 word prefix, 3 name substring, 4 description.
 * The name is the label or the type id ("if-else" is also "If/Else").
 */
export function matchRank(def: NodeDefinition, query: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const names = [def.label.toLowerCase(), def.type.toLowerCase()];
  if (names.some((name) => name === q)) return 0;
  if (names.some((name) => name.startsWith(q))) return 1;
  if (names.some((name) => words(name).some((word) => word.startsWith(q)))) {
    return 2;
  }
  if (names.some((name) => name.includes(q))) return 3;
  if (def.description.toLowerCase().includes(q)) return 4;
  return null;
}

/** Whether a node matches a search at all. */
export function matchesQuery(def: NodeDefinition, query: string): boolean {
  return matchRank(def, query) !== null;
}

/**
 * Matching nodes, most relevant first (see `matchRank`). Palette group order
 * and then definition order only break ties. An empty query keeps palette order.
 */
export function rankDefinitions(
  definitions: readonly NodeDefinition[],
  query: string,
): NodeDefinition[] {
  const groupIndex = (def: NodeDefinition) =>
    PALETTE_GROUPS.findIndex((group) => group.id === paletteGroupOf(def));
  return definitions
    .map((def, order) => ({ def, order, rank: matchRank(def, query) }))
    .filter(
      (entry): entry is typeof entry & { rank: number } => entry.rank !== null,
    )
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        groupIndex(a.def) - groupIndex(b.def) ||
        a.order - b.order,
    )
    .map((entry) => entry.def);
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
