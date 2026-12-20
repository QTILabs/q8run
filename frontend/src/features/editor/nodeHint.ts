const KEY = "q8.hint.openNode";

/** True until the "double-click a node" hint has been shown once on this browser. */
export function shouldShowOpenNodeHint(storage: Storage = localStorage) {
  try {
    return storage.getItem(KEY) === null;
  } catch {
    return false;
  }
}

/** Remembers that the hint was shown so it never returns. */
export function markOpenNodeHintShown(storage: Storage = localStorage) {
  try {
    storage.setItem(KEY, "1");
  } catch {
    // Storage can be blocked; the hint then simply shows again next time.
  }
}
