import { createSignal } from "solid-js";

/*
 * Which node / edge the pointer is on. One signal each (not one per element) so
 * hovering re-evaluates a cheap comparison per mounted element instead of
 * rebuilding anything. Leaving is delayed a moment so the pointer can travel
 * from the element onto its floating toolbar.
 */
const LEAVE_MS = 180;

function createHover() {
  const [id, setId] = createSignal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    id,
    enter(next: string) {
      clearTimeout(timer);
      setId(next);
    },
    leave() {
      clearTimeout(timer);
      timer = setTimeout(() => setId(null), LEAVE_MS);
    },
    clear() {
      clearTimeout(timer);
      setId(null);
    },
  };
}

export const hoveredEdge = createHover();
export const hoveredNode = createHover();
