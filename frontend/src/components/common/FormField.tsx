import type { JSX } from "@solidjs/web";
import { type ParentProps, Show } from "solid-js";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "~/components/ui/field";

/** Label + control + inline help + validation message. */
export function FormField(
  props: ParentProps<{
    label: JSX.Element;
    htmlFor?: string;
    hint?: JSX.Element;
    error?: string | null;
    class?: string;
  }>,
) {
  return (
    <Field class={props.class} data-invalid={props.error ? "" : undefined}>
      <FieldLabel for={props.htmlFor}>{props.label}</FieldLabel>
      {props.children}
      <Show when={props.hint}>
        <FieldDescription>{props.hint}</FieldDescription>
      </Show>
      <Show when={props.error}>
        <FieldError>{props.error}</FieldError>
      </Show>
    </Field>
  );
}
