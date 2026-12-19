import type { FlowSummary } from "~/lib/schemas";

export type FlowSort = "updated" | "name" | "last_run" | "status";
export type FlowStatusFilter = "all" | string;

export const SORT_OPTIONS: { value: FlowSort; label: string }[] = [
  { value: "updated", label: "Recently updated" },
  { value: "name", label: "Name (A–Z)" },
  { value: "last_run", label: "Last run" },
  { value: "status", label: "Status" },
];

const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0);

/** Flows whose name or description contains every word of `query`. */
export function searchFlows(
  flows: readonly FlowSummary[],
  query: string,
): FlowSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...flows];
  return flows.filter((flow) => {
    const text = `${flow.name} ${flow.description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Flows with the given status, or all of them. */
export function filterByStatus(
  flows: readonly FlowSummary[],
  status: FlowStatusFilter,
): FlowSummary[] {
  return status === "all"
    ? [...flows]
    : flows.filter((f) => f.status === status);
}

/** Sorted copy: newest first for dates, A–Z for names and statuses. */
export function sortFlows(
  flows: readonly FlowSummary[],
  sort: FlowSort,
): FlowSummary[] {
  const byName = (a: FlowSummary, b: FlowSummary) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  const copy = [...flows];
  switch (sort) {
    case "name":
      return copy.sort(byName);
    case "last_run":
      // Never-run flows go last.
      return copy.sort(
        (a, b) => time(b.last_run_at) - time(a.last_run_at) || byName(a, b),
      );
    case "status":
      return copy.sort(
        (a, b) => a.status.localeCompare(b.status) || byName(a, b),
      );
    default:
      return copy.sort(
        (a, b) => time(b.updated_at) - time(a.updated_at) || byName(a, b),
      );
  }
}

/** The distinct statuses present, for the filter menu. */
export function statusesOf(flows: readonly FlowSummary[]): string[] {
  return [...new Set(flows.map((f) => f.status))].sort();
}

/** Toggles `id` in a selection; returns a new set. */
export function toggleSelected(
  selected: ReadonlySet<string>,
  id: string,
): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
