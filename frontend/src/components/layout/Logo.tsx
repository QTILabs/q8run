import { cn } from "~/lib/utils";

/**
 * The q8run mark (public/q8run-mark.svg), inline so it follows the theme:
 * vermilion on the dark theme, near-black on the light one (`--logo-mark`).
 * Two stacked rings and a tail; the viewBox is cropped to the glyph so it is
 * sized by height like an icon (the SVG files keep their 256 square artboard).
 */
export function LogoMark(props: { class?: string }) {
  return (
    <svg
      viewBox="72 38 112 192"
      fill="none"
      role="img"
      aria-label="q8run"
      class={cn("h-6 w-auto shrink-0", props.class)}
    >
      <g stroke="var(--logo-mark)" stroke-width="20" stroke-linecap="round">
        <circle cx="128" cy="92" r="34" />
        <circle cx="128" cy="156" r="34" />
        <path d="M162 156v52" />
      </g>
      <circle cx="162" cy="214" r="13" fill="var(--logo-mark)" />
    </svg>
  );
}

/** Mark plus wordmark. `md` is the sign-in / register size. */
export function Logo(props: { size?: "sm" | "md" }) {
  const md = () => props.size === "md";
  return (
    <div class="flex items-center gap-2">
      <LogoMark class={md() ? "h-10" : "h-6"} />
      <div class="leading-tight">
        <div class={md() ? "text-lg font-semibold" : "text-sm font-semibold"}>
          q8run
        </div>
        {md() ? (
          <div class="text-xs text-muted-foreground">Flow Engine</div>
        ) : null}
      </div>
    </div>
  );
}
