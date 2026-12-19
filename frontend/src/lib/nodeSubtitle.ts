/** Config keys that best summarise a node, in order of preference. */
const SUMMARY_KEYS = [
  "url",
  "path",
  "topic",
  "cron",
  "schedule",
  "interval",
  "query",
  "expression",
  "condition",
  "field",
  "message",
  "name",
] as const;

const MAX = 48;

const text = (value: unknown): string | null => {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return null;
};

/**
 * One line that says what a node does ("POST https://…"), from its config; the
 * node's type name when nothing useful is configured.
 */
export function nodeSubtitle(
  type: string,
  config: Record<string, unknown> | undefined,
): string {
  const c = config ?? {};
  const method = text(c.method)?.toUpperCase();
  const key = SUMMARY_KEYS.find((k) => text(c[k]) !== null);
  const detail = key ? text(c[key]) : null;
  if (!detail) return type;
  const line =
    method && (key === "url" || key === "path")
      ? `${method} ${detail}`
      : detail;
  return line.length > MAX ? `${line.slice(0, MAX - 1)}…` : line;
}
