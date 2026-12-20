import { createSignal } from "solid-js";

/**
 * The editor's bottom panel (live output / past runs): shared so the header's
 * Editor | Executions switch and the panel itself stay in step. Collapsed by
 * default so the canvas gets the room.
 */
export type LogTab = "live" | "history";

const [expanded, setExpanded] = createSignal(false);
const [tab, setTab] = createSignal<LogTab>("live");

export const logPanel = { expanded, setExpanded, tab, setTab };
