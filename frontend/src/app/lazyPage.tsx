import { type Component, lazy } from "solid-js";
import { CrashFallback } from "~/components/common/CrashFallback";

const RETRY_DELAY_MS = 400;

function ChunkLoadError() {
  return (
    <CrashFallback
      title="Could not load this page"
      message="Part of the app failed to download, often because a new version was just deployed or the connection dropped. Reload to get the latest version."
    />
  );
}

/**
 * `lazy` for a route. A rejected dynamic import (stale chunk after a deploy,
 * dropped connection) would otherwise escape into the reactive graph and halt
 * it, leaving the whole UI unclickable until a refresh. It is retried once,
 * then shown as a page with a Reload button.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- any page component: `lazy` takes Component<any>, so a narrower props type does not assign
export function lazyPage<T extends Component<any>>(
  load: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      return await load();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
    try {
      return await load();
    } catch (error) {
      console.error("Could not load page chunk:", error);
      return { default: ChunkLoadError as unknown as T };
    }
  });
}
