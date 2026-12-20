export interface LayoutNode {
  id: string;
  position: { x: number; y: number };
  /** Tile height in px; defaults to a one-port tile. */
  height?: number;
}

export interface LayoutEdge {
  source: string;
  target: string;
}

export const LAYOUT_DX = 220;
export const LAYOUT_DY = 130;

/** An icon tile is at least this tall (px); it grows with its port count. */
export const TILE = 64;
const PORT_STEP = 24;
/** Room below a tile for its title and summary, plus the gap to the next tile. */
const LABEL_GAP = LAYOUT_DY - TILE;

/** Height of a node tile with `ports` dots on its busiest side. */
export const tileHeight = (ports: number) =>
  Math.max(TILE, ports * PORT_STEP + 16);

/**
 * Left-to-right layered layout: a node sits one column right of its furthest
 * upstream node; within a column nodes keep their current top-to-bottom order.
 * The top-left of the existing graph stays where it is. Cycles are tolerated
 * (a back edge is ignored once it would loop).
 */
export function tidyLayout(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
): Map<string, { x: number; y: number }> {
  const ids = new Set(nodes.map((n) => n.id));
  const incoming = new Map<string, string[]>();
  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target)
      continue;
    const list = incoming.get(e.target) ?? [];
    list.push(e.source);
    incoming.set(e.target, list);
  }

  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let d = 0;
    for (const from of incoming.get(id) ?? [])
      d = Math.max(d, depthOf(from) + 1);
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const n of nodes) depthOf(n.id);

  const minX = Math.min(...nodes.map((n) => n.position.x));
  const minY = Math.min(...nodes.map((n) => n.position.y));
  const columns = new Map<number, LayoutNode[]>();
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0;
    const column = columns.get(d) ?? [];
    column.push(n);
    columns.set(d, column);
  }

  const out = new Map<string, { x: number; y: number }>();
  for (const [d, column] of columns) {
    column.sort((a, b) => a.position.y - b.position.y);
    let y = minY;
    for (const n of column) {
      out.set(n.id, { x: minX + d * LAYOUT_DX, y });
      y += (n.height ?? TILE) + LABEL_GAP;
    }
  }
  return out;
}
