import { createSignal } from "solid-js";

/** Local display preferences. Stored in this browser only; never sent to the server. */
export type Density = "comfortable" | "compact";
export type FlowView = "table" | "cards";

const KEYS = {
  density: "q8.density",
  sidebar: "q8.sidebar",
  flowView: "q8.flowView",
  minimap: "q8.minimap",
  autoArrange: "q8.autoArrange",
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
// The editor mini-map is off by default: it covers the corner of the canvas.
const [minimap, setMinimapSignal] = createSignal(false);
// Auto-arrange is on by default: connecting, inserting and deleting nodes keeps the flow tidy.
const [autoArrange, setAutoArrangeSignal] = createSignal(true);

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
  setMinimapSignal(read(KEYS.minimap, ["on", "off"], "off") === "on");
  setAutoArrangeSignal(read(KEYS.autoArrange, ["on", "off"], "on") === "on");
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

export { autoArrange, density, flowView, minimap, sidebarOpen };

export function setMinimap(on: boolean) {
  setMinimapSignal(on);
  write(KEYS.minimap, on ? "on" : "off");
}

export function setAutoArrange(on: boolean) {
  setAutoArrangeSignal(on);
  write(KEYS.autoArrange, on ? "on" : "off");
}
