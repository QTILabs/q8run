import { createStore } from "solid-js";
import type { Q8NodeData } from "~/types/flow";

/** Node data held in a store, with an `onUpdate` that patches it like the editor does. */
export function nodeDataStore(initial: Q8NodeData) {
  const [data, setData] = createStore<Q8NodeData>(initial);
  const onUpdate = (patch: Partial<Q8NodeData>) =>
    setData((draft) => {
      Object.assign(draft, patch);
    });
  return { data, onUpdate };
}
