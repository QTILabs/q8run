export function Logo(props: { size?: "sm" | "md" }) {
  return (
    <div class="flex items-center gap-2">
      <div
        class={
          props.size === "md"
            ? "flex size-10 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground"
            : "flex size-6 items-center justify-center rounded-md bg-primary text-[10px] font-bold text-primary-foreground"
        }
      >
        q8
      </div>
      <div class="leading-tight">
        <div
          class={
            props.size === "md"
              ? "text-lg font-semibold"
              : "text-sm font-semibold"
          }
        >
          q8run
        </div>
        {props.size === "md" ? (
          <div class="text-xs text-muted-foreground">Flow Engine</div>
        ) : null}
      </div>
    </div>
  );
}
