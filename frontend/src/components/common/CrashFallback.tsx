import { TriangleAlert } from "@lucide/solid";
import { Button } from "~/components/ui/button";

/**
 * Full-page fallback for an error that escaped a page. Without a boundary
 * Solid halts all reactivity, so every control goes dead until a refresh.
 */
export function CrashFallback(props: {
  title?: string;
  message?: string;
  /** Re-renders the failed subtree; omit when only a reload can help. */
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      class="flex min-h-screen flex-col items-center justify-center gap-3 bg-background px-6 text-center text-foreground"
    >
      <TriangleAlert class="size-8 text-muted-foreground" aria-hidden="true" />
      <h1 class="text-base font-semibold">
        {props.title ?? "Something went wrong"}
      </h1>
      <p class="max-w-sm text-xs/relaxed text-muted-foreground">
        {props.message ??
          "The page hit an unexpected error. Reload to continue; unsaved changes in the editor may be lost."}
      </p>
      <div class="flex gap-2">
        {props.onRetry ? (
          <Button variant="outline" onClick={props.onRetry}>
            Try again
          </Button>
        ) : null}
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    </div>
  );
}
