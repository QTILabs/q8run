import { merge, omit } from "solid-js";

/**
 * Props that bind a SolidUI `Input` to a Formisch field.
 *
 * Formisch's own `props.onInput` is a DOM listener that Solid delegates to the
 * document. Browsers run microtasks between an element's listeners and the
 * delegated ones, and SolidUI re-applies the controlled `value` in exactly such
 * a microtask, so it re-applied the stale value and typed text vanished. The
 * value is therefore pushed to the field from `onValueChange`, which SolidUI
 * calls synchronously before it schedules that microtask.
 */
export function formInput<
  T extends { props: object; onInput: (value: never) => void },
>(field: T, options: { number?: boolean } = {}) {
  const push = field.onInput as (value: unknown) => void;
  return merge(omit(field.props as Record<string, unknown>, "onInput"), {
    onValueChange: (value: string) =>
      push(options.number ? (value === "" ? undefined : Number(value)) : value),
  });
}
