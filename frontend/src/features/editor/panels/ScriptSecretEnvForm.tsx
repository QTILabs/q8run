import { Plus, Trash2 } from "@lucide/solid";
import {
  For,
  Show,
  createEffect,
  createSignal,
  createUniqueId,
} from "solid-js";
import { VaultCredentialField } from "~/components/common/VaultCredentialField";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  MAX_SCRIPT_FIELDS,
  isValidScriptEnvName,
  isVaultReference,
} from "~/lib/scriptValidation";
import { cn } from "~/lib/utils";

interface SecretRow {
  id: string;
  name: string;
  reference: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Environment-name → vault-reference rows for a script job. */
export function ScriptSecretEnvForm(props: {
  value: unknown;
  onChange: (secretEnv: Record<string, unknown>) => void;
}) {
  const id = createUniqueId();
  let nextRowId = 0;
  const newId = () => `${id}-${nextRowId++}`;
  const [rows, setRows] = createSignal<SecretRow[]>(
    Object.entries(asRecord(props.value)).map(([name, reference]) => ({
      id: newId(),
      name,
      reference,
    })),
  );

  // Adopt outside changes while keeping row identity (and focus) by name.
  createEffect(
    () => props.value,
    (value) => {
      const byName = new Map(rows().map((row) => [row.name, row]));
      setRows(
        Object.entries(asRecord(value)).map(([name, reference]) => {
          const current = byName.get(name);
          return current
            ? { ...current, name, reference }
            : { id: newId(), name, reference };
        }),
      );
    },
  );

  const commit = (next: SecretRow[]) => {
    setRows(next);
    props.onChange(
      Object.fromEntries(next.map(({ name, reference }) => [name, reference])),
    );
  };

  const addSecret = () => {
    const names = new Set(rows().map((row) => row.name));
    let index = 1;
    while (names.has(`SCRIPT_SECRET_${index}`)) index += 1;
    commit([
      ...rows(),
      { id: newId(), name: `SCRIPT_SECRET_${index}`, reference: "" },
    ]);
  };

  return (
    <div class="flex flex-col gap-3">
      <p class="text-xs text-muted-foreground">
        Choose workspace vault credentials. Only selected values are injected
        into the isolated script job.
      </p>
      <Show when={rows().length >= MAX_SCRIPT_FIELDS}>
        <p
          role={rows().length > MAX_SCRIPT_FIELDS ? "alert" : undefined}
          class="text-xs text-warning"
        >
          Script jobs support at most {MAX_SCRIPT_FIELDS} secrets.
        </p>
      </Show>
      <For each={rows()} keyed={(row) => row.id}>
        {(row, index) => {
          const envNameId = `${id}-env-${index()}`;
          const envName = () => `script secret ${row().name || index() + 1}`;
          const validName = () => isValidScriptEnvName(row().name);
          const validReference = () => isVaultReference(row().reference);
          return (
            <div class="flex flex-col gap-2 rounded-md border bg-muted/30 p-2">
              <div class="flex items-start gap-2">
                <div class="flex-1">
                  {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- Solid labels use `for`, which the rule only recognises as `htmlFor` */}
                  <label
                    for={envNameId}
                    class="mb-1 block text-xs text-muted-foreground"
                  >
                    Environment name
                  </label>
                  <Input
                    id={envNameId}
                    value={row().name}
                    spellcheck={false}
                    aria-describedby={`${envNameId}-hint`}
                    aria-invalid={validName() ? "false" : "true"}
                    class="font-mono"
                    onValueChange={(name) => {
                      const current = row();
                      if (
                        name !== current.name &&
                        rows().some(
                          (c) => c.id !== current.id && c.name === name,
                        )
                      ) {
                        return;
                      }
                      commit(
                        rows().map((c) =>
                          c.id === current.id ? { ...c, name } : c,
                        ),
                      );
                    }}
                  />
                  <p
                    id={`${envNameId}-hint`}
                    role={validName() ? undefined : "alert"}
                    class={cn(
                      "mt-1 text-xs",
                      validName()
                        ? "text-muted-foreground"
                        : "text-destructive",
                    )}
                  >
                    {validName()
                      ? "Uppercase letters, digits, and underscores; reserved runtime names are blocked."
                      : "Use a valid, non-reserved environment name such as API_TOKEN."}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${envName()}`}
                  onClick={() =>
                    commit(rows().filter((c) => c.id !== row().id))
                  }
                >
                  <Trash2 />
                </Button>
              </div>
              <div>
                <span class="mb-1 block text-xs text-muted-foreground">
                  Vault credential
                </span>
                <VaultCredentialField
                  value={
                    isVaultReference(row().reference)
                      ? (row().reference as string)
                      : ""
                  }
                  onChange={(reference) =>
                    commit(
                      rows().map((c) =>
                        c.id === row().id ? { ...c, reference } : c,
                      ),
                    )
                  }
                  placeholder="Select a workspace credential"
                  suggestedKeyName={row()
                    .name.toLowerCase()
                    .replaceAll("_", "-")}
                  ariaLabel={`Vault credential for ${envName()}`}
                  vaultOnly
                />
                <Show when={!validReference()}>
                  <p role="alert" class="mt-1 text-xs text-warning">
                    Choose a non-reserved workspace vault credential.
                  </p>
                </Show>
              </div>
            </div>
          );
        }}
      </For>
      <Button
        type="button"
        variant="outline"
        class="w-full border-dashed"
        disabled={rows().length >= MAX_SCRIPT_FIELDS}
        onClick={addSecret}
      >
        <Plus /> Add secret
      </Button>
    </div>
  );
}
