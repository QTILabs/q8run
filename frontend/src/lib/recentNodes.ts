const KEY = "q8.recentNodes";
const MAX = 5;

/** Node types picked most recently, newest first. */
export function readRecentNodes(storage: Storage = localStorage): string[] {
  try {
    const raw = JSON.parse(storage.getItem(KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((v): v is string => typeof v === "string").slice(0, MAX)
      : [];
  } catch {
    return [];
  }
}

/** Remembers a picked node type (moved to the front, capped). */
export function rememberNode(type: string, storage: Storage = localStorage) {
  const next = [type, ...readRecentNodes(storage).filter((t) => t !== type)];
  try {
    storage.setItem(KEY, JSON.stringify(next.slice(0, MAX)));
  } catch {
    // Storage can be blocked; recents are a convenience.
  }
}
