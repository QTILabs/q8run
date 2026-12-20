import * as v from "valibot";
import { type NodeLogs, NodeLogsSchema } from "~/lib/schemas";
import type { NodeStatus } from "~/types/flow";

/** What one node did in a run, as the output panel shows it. */
export interface NodeRun {
  /** Canvas node id. */
  canvasId: string;
  /** Engine node id (the id the run log and events use). */
  engineId: string;
  status: NodeStatus;
  durationUs?: number;
  /** First output message preview; the server truncates large payloads. */
  output?: unknown;
  error?: string;
}

/** The persisted node log of a run, or null when it has none to show. */
export function parseNodeLogs(raw: unknown): NodeLogs | null {
  const parsed = v.safeParse(NodeLogsSchema, raw);
  if (!parsed.success) return null;
  const hasNodes = Object.keys(parsed.output.nodes ?? {}).length > 0;
  return hasNodes ? parsed.output : null;
}

/** Maps a persisted node status to the badge the canvas shows. */
export function nodeStatusFromLog(status: string): NodeStatus {
  switch (status) {
    case "completed":
      return "success";
    case "error":
      return "error";
    case "running":
      return "running";
    case "waiting_external":
      return "waiting_external";
    case "skipped":
      return "disabled";
    default:
      return "idle";
  }
}

/** "850 µs", "12 ms", "1.4 s": the unit follows the magnitude. */
export function formatDuration(us: number | undefined): string {
  if (us === undefined) return "";
  if (us < 1000) return `${Math.round(us)} µs`;
  if (us < 10_000) return `${(us / 1000).toFixed(1)} ms`;
  if (us < 1_000_000) return `${Math.round(us / 1000)} ms`;
  return `${(us / 1_000_000).toFixed(us < 10_000_000 ? 1 : 0)} s`;
}
