import { Loader2 } from "@lucide/solid";
import { cn } from "~/lib/utils";

export function Spinner(props: { class?: string }) {
  return (
    <Loader2
      aria-hidden="true"
      class={cn("size-4 animate-spin", props.class)}
    />
  );
}

/** Centered spinner with a label for route-level loading states. */
export function PageLoading(props: { label?: string }) {
  return (
    <output class="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground">
      <Spinner />
      <span>{props.label ?? "Loading…"}</span>
    </output>
  );
}
