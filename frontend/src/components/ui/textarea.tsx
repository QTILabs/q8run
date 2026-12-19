import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";

import { cn } from "~/lib/utils";

type TextareaProps = ComponentProps<"textarea">;

const Textarea = (props: TextareaProps) => {
  const others = omit(props, "class", "rows");
  return (
    <textarea
      data-slot="textarea"
      class={cn(
        "resize-none rounded-md border border-input bg-input/20 px-2 py-2 text-sm transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 md:text-xs/relaxed dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 flex min-h-16 w-full outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
        props.rows == null && "field-sizing-content",
        props.class,
      )}
      rows={props.rows}
      {...others}
    />
  );
};

export { Textarea, type TextareaProps };
