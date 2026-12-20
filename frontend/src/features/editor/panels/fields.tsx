import type { JSX } from "@solidjs/web";
import { Show, createEffect, createSignal } from "solid-js";
import { CodeEditor, type CodeLanguage } from "~/components/common/CodeEditor";
import { OptionSelect } from "~/components/common/OptionSelect";
import { VaultCredentialField } from "~/components/common/VaultCredentialField";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import type { FieldDescriptor } from "~/lib/fieldRegistry";
import { cn } from "~/lib/utils";
import { useInputSample } from "./inputSample";

export interface Opt {
  value: string | number;
  label: string;
}

/** Convert camelCase or snake_case key to a human-friendly label. */
export function humanizeKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function Hint(props: { children: JSX.Element; class?: string }) {
  return (
    <p class={cn("text-xs leading-snug text-muted-foreground", props.class)}>
      {props.children}
    </p>
  );
}

/** Single choice. Numeric options keep their number type on change. */
export function SelectField(props: {
  value: unknown;
  options: readonly Opt[];
  onChange: (value: string | number) => void;
  fallback?: string | number;
  ariaLabel?: string;
  name?: string;
}) {
  const current = () => String(props.value ?? props.fallback ?? "");
  const options = () => {
    // Keep a stored value that is not in the list selectable.
    const cur = current();
    return cur === "" || props.options.some((o) => String(o.value) === cur)
      ? props.options
      : [...props.options, { value: cur, label: cur }];
  };
  return (
    <OptionSelect
      aria-label={props.ariaLabel ?? props.name}
      value={current()}
      options={options()}
      onChange={(next) => {
        const opt = props.options.find((o) => String(o.value) === next);
        props.onChange(
          opt && typeof opt.value === "number" ? Number(next) : next,
        );
      }}
    />
  );
}

export function TextField(props: {
  value: unknown;
  onChange: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  ariaLabel?: string;
  name?: string;
  type?: string;
}) {
  return (
    <Input
      name={props.name}
      aria-label={props.ariaLabel}
      type={props.type ?? "text"}
      value={String(props.value ?? "")}
      placeholder={props.placeholder}
      onValueChange={props.onChange}
      class={cn(props.mono !== false && "font-mono")}
    />
  );
}

export function NumberField(props: {
  value: unknown;
  onChange: (value: number) => void;
  fallback?: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  ariaLabel?: string;
  name?: string;
}) {
  return (
    <div class="flex items-center gap-1.5">
      <Input
        name={props.name}
        aria-label={props.ariaLabel}
        type="number"
        value={String(Number(props.value ?? props.fallback ?? 0))}
        min={props.min}
        max={props.max}
        step={props.step}
        onValueChange={(v) => props.onChange(Number(v))}
        class="flex-1 font-mono"
      />
      <Show when={props.unit}>
        <span class="shrink-0 text-xs text-muted-foreground">{props.unit}</span>
      </Show>
    </div>
  );
}

export function AreaField(props: {
  value: unknown;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  resizable?: boolean;
  mono?: boolean;
  ariaLabel?: string;
  name?: string;
}) {
  return (
    <Textarea
      name={props.name}
      aria-label={props.ariaLabel}
      value={String(props.value ?? "")}
      placeholder={props.placeholder}
      rows={props.rows ?? 3}
      spellcheck={false}
      class={cn("font-mono", props.resizable ? "resize-y" : "resize-none")}
      onInput={(e) => props.onChange(e.currentTarget.value)}
    />
  );
}

export function CheckField(props: {
  value: unknown;
  onChange: (value: boolean) => void;
  label?: string;
  ariaLabel?: string;
}) {
  return (
    // oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the SolidUI Checkbox renders the control
    <label class="flex cursor-pointer items-center gap-2">
      <Checkbox
        aria-label={props.ariaLabel ?? props.label}
        checked={Boolean(props.value)}
        onCheckedChange={(checked) => props.onChange(checked === true)}
      />
      <Show when={props.label}>
        <span class="text-xs">{props.label}</span>
      </Show>
    </label>
  );
}

/** A field described by a registry descriptor (`~/lib/fieldRegistry`). */
export function RegistryField(props: {
  desc: FieldDescriptor;
  value: unknown;
  onChange: (value: unknown) => void;
  ariaLabel?: string;
}) {
  const inputSample = useInputSample();
  const withHint = (inner: JSX.Element) =>
    props.desc.hint ? (
      <div class="flex flex-col gap-1">
        {inner}
        <Hint>{props.desc.hint}</Hint>
      </div>
    ) : (
      inner
    );

  const d = props.desc;
  switch (d.type) {
    case "select":
      return (
        <SelectField
          ariaLabel={props.ariaLabel}
          value={props.value}
          fallback={d.defaultValue as string | number | undefined}
          options={d.options ?? []}
          onChange={props.onChange}
        />
      );
    case "number":
      return (
        <NumberField
          ariaLabel={props.ariaLabel}
          value={props.value}
          fallback={Number(d.defaultValue ?? 0)}
          min={d.min}
          max={d.max}
          step={d.step}
          onChange={props.onChange}
        />
      );
    case "number-unit":
      return (
        <NumberField
          ariaLabel={props.ariaLabel}
          value={props.value}
          fallback={Number(d.defaultValue ?? 0)}
          min={d.min}
          max={d.max}
          step={d.step}
          unit={d.unit}
          onChange={props.onChange}
        />
      );
    case "code-editor": {
      const language: CodeLanguage = d.language === "json" ? "json" : "text";
      return withHint(
        <CodeEditor
          code={
            typeof props.value === "string"
              ? props.value
              : JSON.stringify(props.value ?? {}, null, 2)
          }
          language={language}
          onCodeChange={(code) => props.onChange(code)}
          onLanguageChange={() => {}}
          placeholder={d.placeholder}
          minHeight={d.rows ? `${d.rows * 18}px` : "120px"}
          maxHeight={d.rows ? `${d.rows * 32}px` : "300px"}
          availableLanguages={[language]}
          ariaLabel={props.ariaLabel}
          inputSample={d.inputPaths ? inputSample : null}
        />,
      );
    }
    case "textarea":
      return withHint(
        <AreaField
          ariaLabel={props.ariaLabel}
          value={props.value}
          placeholder={d.placeholder}
          rows={d.rows}
          resizable={d.resizable}
          onChange={props.onChange}
        />,
      );
    case "checkbox":
      return (
        <CheckField
          ariaLabel={props.ariaLabel}
          value={props.value}
          label={d.checkboxLabel}
          onChange={props.onChange}
        />
      );
    case "vault":
      return (
        <VaultCredentialField
          ariaLabel={props.ariaLabel}
          vaultOnly={d.vaultOnly}
          value={String(props.value ?? "")}
          onChange={props.onChange}
          placeholder={d.placeholder}
          suggestedKeyName={d.suggestedKeyName}
        />
      );
    default:
      return withHint(
        <TextField
          ariaLabel={props.ariaLabel}
          value={props.value ?? d.defaultValue}
          placeholder={d.placeholder}
          mono={d.mono}
          onChange={props.onChange}
        />,
      );
  }
}

/** Edits a JSON object in a code editor; commits only valid objects. */
export function JsonObjectConfigField(props: {
  value: unknown;
  onChange: (value: unknown) => void;
  ariaLabel: string;
  placeholder?: string;
  hint?: string;
}) {
  const objectValue = (): Record<string, unknown> =>
    typeof props.value === "object" &&
    props.value !== null &&
    !Array.isArray(props.value)
      ? (props.value as Record<string, unknown>)
      : {};
  const compact = () => JSON.stringify(objectValue());
  const formatted = () => JSON.stringify(objectValue(), null, 2);
  const [draft, setDraft] = createSignal(formatted());
  const [error, setError] = createSignal<string | null>(null);

  // Adopt outside changes, but keep an in-progress edit that still parses
  // to the stored value.
  createEffect(
    () => [compact(), formatted()] as const,
    ([stored, pretty]) => {
      setDraft((current) => {
        try {
          const parsed: unknown = JSON.parse(current);
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            !Array.isArray(parsed) &&
            JSON.stringify(parsed) === stored
          ) {
            return current;
          }
        } catch {
          // Keep invalid local edits until the stored value changes.
        }
        return pretty;
      });
      setError(null);
    },
  );

  const handleChange = (code: string) => {
    setDraft(code);
    try {
      const parsed: unknown = code.trim() === "" ? {} : JSON.parse(code);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        setError("Params must be a JSON object.");
        return;
      }
      setError(null);
      props.onChange(parsed);
    } catch {
      setError("Enter a valid JSON object.");
    }
  };

  return (
    <div class="flex flex-col gap-1">
      <CodeEditor
        ariaLabel={props.ariaLabel}
        code={draft()}
        language="json"
        onCodeChange={handleChange}
        onLanguageChange={() => {}}
        minHeight="144px"
        maxHeight="256px"
        placeholder={props.placeholder}
        availableLanguages={["json"]}
      />
      <Show when={props.hint}>
        <Hint>{props.hint}</Hint>
      </Show>
      <Show when={error()}>
        <p role="alert" class="text-xs text-destructive">
          {error()}
        </p>
      </Show>
    </div>
  );
}
