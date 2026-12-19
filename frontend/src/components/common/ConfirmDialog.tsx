import type { JSX } from "@solidjs/web";
import { type ParentProps, Show } from "solid-js";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";

/** Controlled confirmation built on the SolidUI alert dialog. */
export function ConfirmDialog(
  props: ParentProps<{
    open: boolean;
    title: string;
    subtitle?: JSX.Element;
    confirmLabel?: string;
    cancelLabel?: string;
    variant?: "destructive" | "primary";
    onConfirm: () => void;
    onCancel: () => void;
  }>,
) {
  return (
    <AlertDialog
      open={props.open}
      onOpenChange={(open, details) => {
        if (open) return;
        if (details.returnValue === "confirm") props.onConfirm();
        else props.onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <Show when={props.subtitle}>
            <AlertDialogDescription>{props.subtitle}</AlertDialogDescription>
          </Show>
        </AlertDialogHeader>
        <Show when={props.children}>
          <div class="text-xs/relaxed text-muted-foreground">
            {props.children}
          </div>
        </Show>
        <AlertDialogFooter>
          <AlertDialogCancel>{props.cancelLabel ?? "Cancel"}</AlertDialogCancel>
          <AlertDialogAction
            variant={props.variant === "primary" ? "default" : "destructive"}
          >
            {props.confirmLabel ?? "Confirm"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
