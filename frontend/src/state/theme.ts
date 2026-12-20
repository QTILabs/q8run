import { createSignal } from "solid-js";

export type Theme = "light" | "dark";

const STORAGE_KEY = "q8.theme";

function storedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function preferredTheme(): Theme {
  return typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

function apply(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
}

const [theme, setThemeSignal] = createSignal<Theme>("dark");

/** Reads the stored (or system) theme and applies it before first paint. */
export function initTheme() {
  const initial = storedTheme() ?? preferredTheme();
  setThemeSignal(initial);
  apply(initial);
}

export function setTheme(next: Theme) {
  setThemeSignal(next);
  apply(next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage may be unavailable; the choice still applies for this page.
  }
}

export function toggleTheme() {
  setTheme(theme() === "dark" ? "light" : "dark");
}

export { theme };
