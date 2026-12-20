import icon from "~/assets/logo/icon.png";
import wordmarkDark from "~/assets/logo/wordmark-dark.png";
import wordmarkLight from "~/assets/logo/wordmark-light.png";
import { cn } from "~/lib/utils";

/*
 * Brand files are raster PNGs rendered from assets/logo/*.svg by
 * scripts/make-icons.ts (never redrawn or re-spaced by hand), so the app ships
 * no SVG logo markup and the browser caches them as hashed assets. The wordmark
 * exists once per theme because its letters follow the theme's foreground; the
 * `dark:` variant shows the matching one; the other is display:none (so it is
 * not exposed to assistive tech) and, for the dark copy, lazy-loaded so it costs
 * nothing until the theme changes.
 *
 * The wordmark's art includes the q-tail below the baseline, so sizing by
 * height keeps the baseline where the artwork puts it. Both files are 2x the
 * largest use (h-14).
 */
export type LogoVariant = "wordmark" | "icon";

/** A brand file, sized by height (`class="h-8"`); never shorter than 20px. */
export function Logo(props: { variant?: LogoVariant; class?: string }) {
  const size = () => props.class ?? "h-8";
  return (
    <span class={cn("inline-flex min-h-5 shrink-0", size())}>
      {props.variant === "icon" ? (
        <img
          src={icon}
          alt="q8run"
          width={64}
          height={64}
          class="h-full w-auto"
        />
      ) : (
        <>
          <img
            src={wordmarkLight}
            alt="q8run"
            width={234}
            height={112}
            class="h-full w-auto dark:hidden"
          />
          <img
            src={wordmarkDark}
            alt="q8run"
            width={234}
            height={112}
            loading="lazy"
            class="hidden h-full w-auto dark:block"
          />
        </>
      )}
    </span>
  );
}
