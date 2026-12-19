import { For, createMemo } from "solid-js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

export interface Option {
  value: string | number;
  label: string;
}

/** Single-choice dropdown over a flat option list (SolidUI Select). */
export function OptionSelect(props: {
  value: string | number | null | undefined;
  options: readonly Option[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  class?: string;
}) {
  const items = createMemo(() =>
    props.options.map((o) => ({ value: String(o.value), label: o.label })),
  );
  return (
    <Select
      items={items()}
      value={
        props.value === null || props.value === undefined
          ? null
          : String(props.value)
      }
      onValueChange={(next) => {
        if (typeof next === "string") props.onChange(next);
      }}
      disabled={props.disabled}
      placeholder={props.placeholder}
    >
      <SelectTrigger
        id={props.id}
        aria-label={props["aria-label"]}
        class={props.class ?? "w-full"}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <For each={items()}>
          {(option) => (
            <SelectItem value={option.value}>{option.label}</SelectItem>
          )}
        </For>
      </SelectContent>
    </Select>
  );
}
