import type { Q8NodeData } from "~/types/flow";

/**
 * Canvas-only annotation. The server drops it before building the flow
 * (`CANVAS_ONLY_NODE_TYPES` in the API), so it never runs.
 */
export const STICKY_TYPE = "sticky_note";

/** Note colours, each one an existing status token. */
export const STICKY_COLORS = ["neutral", "info", "success", "warning"] as const;
export type StickyColor = (typeof STICKY_COLORS)[number];

export const STICKY_MIN = { width: 150, height: 80 };
export const STICKY_DEFAULT = { width: 240, height: 160 };

const dataOf = (node: { data?: unknown }): Record<string, unknown> =>
  (node.data ?? {}) as Record<string, unknown>;

export const isStickyNote = (node: { data?: unknown }): boolean =>
  dataOf(node).type === STICKY_TYPE;

/** True for a node the user switched off (`data.disabled`). */
export const isNodeDisabled = (node: { data?: unknown }): boolean =>
  dataOf(node).disabled === true;

export function createStickyData(): Q8NodeData {
  return {
    label: "Note",
    type: STICKY_TYPE,
    category: "process",
    icon: "StickyNote",
    config: { content: "", color: "neutral" satisfies StickyColor },
    status: "idle",
    inputs: [],
    outputs: [],
  };
}

export function stickyColor(config: Record<string, unknown> | undefined) {
  const color = config?.color;
  return (STICKY_COLORS as readonly unknown[]).includes(color)
    ? (color as StickyColor)
    : "neutral";
}
