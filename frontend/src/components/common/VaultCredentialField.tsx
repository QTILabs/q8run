import {
  Check,
  ChevronDown,
  Dices,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
} from "@lucide/solid";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { For, Show, createSignal } from "solid-js";
import { vaultApi } from "~/api/vault";
import { Spinner } from "~/components/common/Spinner";
import { notifyError } from "~/components/common/notify";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { generateRandomSecret } from "~/lib/crypto";
import { cn } from "~/lib/utils";
import { useVault } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";

interface VaultCredentialFieldProps {
  /** Current value: either "vault:key-name" or a raw string. */
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Suggested name for a new vault key (e.g. "openai-api-key"). */
  suggestedKeyName?: string;
  /** Accessible name from the owning node field. */
  ariaLabel?: string;
  /** Prevents raw secret entry for fields that must use the workspace vault. */
  vaultOnly?: boolean;
}

/** Picks a credential from the workspace vault or takes a raw value. */
export function VaultCredentialField(props: VaultCredentialFieldProps) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const vault = useVault();
  const isVaultRef = () => props.value.startsWith("vault:");
  const [manual, setManual] = createSignal(!props.vaultOnly && !isVaultRef());
  const [open, setOpen] = createSignal(false);
  const [showValue, setShowValue] = createSignal(false);
  const [showNew, setShowNew] = createSignal(false);
  const [newName, setNewName] = createSignal(props.suggestedKeyName ?? "");
  const [newValue, setNewValue] = createSignal("");

  const selectedKey = () => (isVaultRef() ? props.value.slice(6) : "");
  const keys = () => (vault.status === "success" ? vault.data : []);
  const vaultMode = () => props.vaultOnly || !manual();

  const save = useMutation(() => ({
    mutationFn: (input: { key: string; value: string }) =>
      vaultApi.store(input.key, input.value),
    onSuccess: async (_res, input) => {
      const slug = auth.activeSlug();
      if (slug)
        await queryClient.invalidateQueries({ queryKey: qk.vault(slug) });
      props.onChange(`vault:${input.key}`);
      setNewName("");
      setNewValue("");
      setShowNew(false);
      setOpen(false);
    },
    onError: (err) => notifyError(err, "Could not store the credential"),
  }));

  const modeButton = (active: boolean) =>
    cn(
      "h-5 px-2 text-[10px]",
      active ? "bg-accent text-accent-foreground" : "text-muted-foreground",
    );

  return (
    <div class="flex flex-col gap-1.5">
      <div class="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          class={modeButton(vaultMode())}
          onClick={() => {
            setManual(false);
            setOpen(true);
          }}
        >
          <KeyRound /> Vault
        </Button>
        <Show when={!props.vaultOnly}>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            class={modeButton(!vaultMode())}
            onClick={() => {
              setManual(true);
              if (isVaultRef()) props.onChange("");
              setOpen(false);
            }}
          >
            Manual
          </Button>
        </Show>
      </div>

      <Show
        when={vaultMode()}
        fallback={
          <div class="relative">
            <Input
              type={showValue() ? "text" : "password"}
              value={isVaultRef() ? "" : props.value}
              onValueChange={(v) => props.onChange(v)}
              aria-label={props.ariaLabel}
              placeholder={
                props.placeholder ?? "Enter value or select from Vault"
              }
              class="pr-8 font-mono"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              class="absolute right-1 top-1/2 -translate-y-1/2"
              aria-label={
                showValue()
                  ? `Hide ${props.ariaLabel ?? "credential"}`
                  : `Show ${props.ariaLabel ?? "credential"}`
              }
              onClick={() => setShowValue(!showValue())}
            >
              {showValue() ? <EyeOff /> : <Eye />}
            </Button>
          </div>
        }
      >
        <Popover open={open()} onOpenChange={setOpen}>
          <PopoverTrigger
            aria-label={
              props.ariaLabel
                ? `${props.ariaLabel}: ${selectedKey() || "select from vault"}`
                : undefined
            }
            class="flex h-7 w-full items-center justify-between rounded-md border border-input bg-input/20 px-2 text-left font-mono text-xs dark:bg-input/30"
          >
            <span
              class={cn(
                "flex items-center gap-1.5 truncate",
                selectedKey() ? "text-warning" : "text-muted-foreground",
              )}
            >
              <Show when={selectedKey()} fallback="Select credential…">
                <KeyRound class="size-3" /> {selectedKey()}
              </Show>
            </span>
            {vault.status === "pending" ? (
              <Spinner />
            ) : (
              <ChevronDown class="size-3" />
            )}
          </PopoverTrigger>
          <PopoverContent class="max-h-72 w-72 gap-1 overflow-y-auto p-1">
            <Show when={keys().length === 0 && vault.status !== "pending"}>
              <p class="px-2 py-1.5 text-[11px] italic text-muted-foreground">
                {vault.status === "error"
                  ? "Could not load credentials"
                  : "No credentials stored yet"}
              </p>
            </Show>
            <For each={keys()}>
              {(key) => (
                <button
                  type="button"
                  class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent"
                  onClick={() => {
                    props.onChange(`vault:${key}`);
                    setOpen(false);
                  }}
                >
                  <KeyRound class="size-3 shrink-0 text-warning" />
                  <span class="truncate font-mono">{key}</span>
                  <Show when={selectedKey() === key}>
                    <Check class="ml-auto size-3 shrink-0 text-success" />
                  </Show>
                </button>
              )}
            </For>
            <div class="mt-1 border-t pt-1">
              <Show
                when={showNew()}
                fallback={
                  <button
                    type="button"
                    class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs font-medium text-foreground hover:bg-accent"
                    onClick={() => setShowNew(true)}
                  >
                    <Plus class="size-3" /> New credential
                  </button>
                }
              >
                <div class="flex flex-col gap-1.5 p-1">
                  <Input
                    value={newName()}
                    onValueChange={setNewName}
                    aria-label={`${props.ariaLabel ?? "Credential"} key name`}
                    placeholder="Key name (e.g. openai-api-key)"
                    class="font-mono"
                  />
                  <div class="flex gap-1">
                    <Input
                      type="password"
                      value={newValue()}
                      onValueChange={setNewValue}
                      aria-label={`${props.ariaLabel ?? "Credential"} value`}
                      placeholder="Secret value"
                      class="flex-1 font-mono"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      title="Generate random 256-bit secret"
                      onClick={() => setNewValue(generateRandomSecret())}
                    >
                      <Dices /> Generate
                    </Button>
                  </div>
                  <div class="flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      class="flex-1"
                      disabled={
                        save.isPending ||
                        !newName().trim() ||
                        !newValue().trim()
                      }
                      onClick={() =>
                        save.mutate({
                          key: newName().trim(),
                          value: newValue().trim(),
                        })
                      }
                    >
                      {save.isPending ? <Spinner /> : <Plus />} Save
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setShowNew(false);
                        setNewName("");
                        setNewValue("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              </Show>
            </div>
          </PopoverContent>
        </Popover>
      </Show>

      <Show when={props.vaultOnly && props.value && !isVaultRef()}>
        <p role="alert" class="text-[10px] text-warning">
          Move this value to the workspace vault.
        </p>
      </Show>
      <Show when={vaultMode()}>
        <p class="text-[10px] text-muted-foreground">
          Credentials are encrypted with AES-256-GCM and resolved at execution
          time.
        </p>
      </Show>
    </div>
  );
}
