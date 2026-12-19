import type { ComponentProps } from "@solidjs/web";
import * as InputPrimitive from "@ui-sdk/solid/input";
import { flush } from "solid-js";

import { cn } from "~/lib/utils";

type InputProps = Omit<ComponentProps<typeof InputPrimitive.Input>, "class"> & {
  class?: string;
};

// SolidUI re-applies a controlled `value` in a microtask after each input
// event. Solid 2 applies a signal/store write at its next flush, which can run
// after that microtask, so the input would be reset to its stale value (typed
// text vanishing). Flushing at the end of `onValueChange` makes `value` current
// before the microtask runs.
const Input = (props: InputProps) => (
  <InputPrimitive.Input
    {...props}
    onValueChange={(value, details) => {
      props.onValueChange?.(value, details);
      flush();
    }}
    class={cn(
      "h-7 rounded-md border border-input bg-input/20 px-2 py-0.5 text-sm transition-colors file:h-6 file:text-xs/relaxed file:font-medium focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 md:text-xs/relaxed dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
      props.class,
    )}
  />
);

export { Input, type InputProps };
