import type { ComponentProps } from "@solidjs/web";
import { merge, omit } from "solid-js";

import { cn } from "~/lib/utils";

type CardProps = ComponentProps<"div"> & {
  size?: "default" | "sm";
};

const Card = (props: CardProps) => {
  const local = merge({ size: "default" } as const, props);
  const others = omit(props, "class", "size");
  return (
    <div
      class={cn(
        "gap-(--card-spacing) overflow-hidden rounded-lg bg-card py-(--card-spacing) text-xs/relaxed text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] *:[img:first-child]:rounded-t-lg *:[img:last-child]:rounded-b-lg group/card flex flex-col",
        local.class,
      )}
      data-size={local.size}
      data-slot="card"
      {...others}
    />
  );
};

const CardHeader = (props: ComponentProps<"div">) => (
  <div
    data-slot="card-header"
    {...props}
    class={cn(
      "gap-1 rounded-t-lg px-(--card-spacing) [.border-b]:pb-(--card-spacing) group/card-header @container/card-header grid auto-rows-min items-start has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto]",
      props.class,
    )}
  />
);

const CardTitle = (props: ComponentProps<"div">) => (
  <div
    data-slot="card-title"
    {...props}
    class={cn("text-sm font-medium", props.class)}
  />
);

const CardDescription = (props: ComponentProps<"div">) => (
  <div
    data-slot="card-description"
    {...props}
    class={cn("text-xs/relaxed text-muted-foreground", props.class)}
  />
);

const CardAction = (props: ComponentProps<"div">) => (
  <div
    data-slot="card-action"
    {...props}
    class={cn(
      "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
      props.class,
    )}
  />
);

const CardContent = (props: ComponentProps<"div">) => (
  <div
    data-slot="card-content"
    {...props}
    class={cn("px-(--card-spacing)", props.class)}
  />
);

const CardFooter = (props: ComponentProps<"div">) => (
  <div
    data-slot="card-footer"
    {...props}
    class={cn(
      "rounded-b-lg px-(--card-spacing) [.border-t]:pt-(--card-spacing) flex items-center",
      props.class,
    )}
  />
);

export {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  type CardProps,
};
