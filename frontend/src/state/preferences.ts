import { createSignal } from "solid-js";

/** Local display preferences. Stored in this browser only; never sent to the server. */
export type Density = "comfortable" | "compact";
export type FlowView = "table" | "cards";

const KEYS = {
  density: "q8.density",
  sidebar: "q8.sidebar",
  flowView: "q8.flowView",
} as const;

function read<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable; the choice still applies for this page.
  }
}

const [density, setDensitySignal] = createSignal<Density>("comfortable");
const [sidebarOpen, setSidebarSignal] = createSignal(true);
const [flowView, setFlowViewSignal] = createSignal<FlowView>("table");

function applyDensity(next: Density) {
  document.documentElement.dataset.density = next;
}

/** Loads stored preferences; called once before the first render. */
export function initPreferences() {
  const d = read<Density>(
    KEYS.density,
    ["comfortable", "compact"],
    "comfortable",
  );
  setDensitySignal(d);
  applyDensity(d);
  setSidebarSignal(read(KEYS.sidebar, ["open", "closed"], "open") === "open");
  setFlowViewSignal(read<FlowView>(KEYS.flowView, ["table", "cards"], "table"));
}

export function setDensity(next: Density) {
  setDensitySignal(next);
  applyDensity(next);
  write(KEYS.density, next);
}

export function setSidebarOpen(open: boolean) {
  setSidebarSignal(open);
  write(KEYS.sidebar, open ? "open" : "closed");
}

export function setFlowView(next: FlowView) {
  setFlowViewSignal(next);
  write(KEYS.flowView, next);
}

export { density, flowView, sidebarOpen };
