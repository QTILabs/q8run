import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

/** Title, description and primary action shared by every page. */
export function PageHeader(props: {
  title: string;
  description?: string;
  actions?: JSX.Element;
}) {
  return (
    <div class="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-lg font-semibold">{props.title}</h1>
        <Show when={props.description}>
          <p class="mt-1 max-w-prose text-sm text-muted-foreground">
            {props.description}
          </p>
        </Show>
      </div>
      <Show when={props.actions}>
        <div class="flex flex-wrap items-center gap-2">{props.actions}</div>
      </Show>
    </div>
  );
}
