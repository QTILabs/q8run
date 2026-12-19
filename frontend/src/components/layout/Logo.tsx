import icon from "~/assets/logo/q8run-icon.svg?raw";
import wordmark from "~/assets/logo/q8run-wordmark.svg?raw";
import { cn } from "~/lib/utils";

/*
 * The brand files in src/assets/logo are static, pre-outlined SVGs: never
 * redrawn or re-spaced here. They are inlined (not <img>) because an <img>
 * SVG cannot see the page's text colour: the wordmark's letters are drawn in
 * `currentColor`, which follows the theme's foreground, while the mark that
 * reads as "q8" keeps its vermilion. The markup is a bundled constant, never
 * user input. This is the only place vermilion appears in the UI.
 *
 * The wordmark's viewBox already includes the q-tail below the baseline, so
 * sizing by height keeps the letters' baseline where the artwork puts it.
 */
const VARIANTS = {
  /** The mark is "q8", followed by "run": sign-in, register, invite, expanded sidebar, editor header. */
  wordmark,
  /** Orange tile: collapsed sidebar. Never shown beside the wordmark ("q8" twice). */
  icon,
} as const;

export type LogoVariant = keyof typeof VARIANTS;

/** A brand file, sized by height (`class="h-8"`); never shorter than 20px. */
export function Logo(props: { variant?: LogoVariant; class?: string }) {
  return (
    <span
      class={cn(
        "inline-flex min-h-5 shrink-0 text-foreground [&>svg]:h-full [&>svg]:w-auto",
        props.class ?? "h-8",
      )}
      innerHTML={VARIANTS[props.variant ?? "wordmark"]}
    />
  );
}
