import type { JSX } from "@solidjs/web";
import type { ParentProps } from "solid-js";
import { Field, FieldLabel } from "~/components/ui/field";

/**
 * Form layout contract: fields sit on a 12-column grid inside a fixed form
 * width, so every control in a row shares a top edge and every row shares the
 * left and right edges of the page title. Give each field a `sm:col-span-*`.
 */
export const FORM_GRID =
  "grid max-w-3xl grid-cols-1 gap-x-3 gap-y-4 sm:grid-cols-12";

/**
 * Puts a button on the control line of a field row. It renders the same label
 * the neighbouring fields have (invisible) so the button's top edge matches
 * their controls whether or not a field above shows an error.
 */
export function FormAction(
  props: ParentProps<{ class?: string }>,
): JSX.Element {
  return (
    <Field class={props.class}>
      <FieldLabel aria-hidden="true" class="invisible select-none">
        &nbsp;
      </FieldLabel>
      <div>{props.children}</div>
    </Field>
  );
}
