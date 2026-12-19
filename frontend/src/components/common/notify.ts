import { toast } from "solid-sonner";
import { extractErrorMessage } from "~/lib/extractError";

/** Shows the backend's message for a failed request as an error toast. */
export async function notifyError(err: unknown, fallback: string) {
  toast.error(await extractErrorMessage(err, fallback));
}

export function notifySuccess(message: string) {
  toast.success(message);
}

/** A short confirmation with an Undo button — for edits that are one step to take back. */
export function notifyUndo(message: string, undo: () => void) {
  toast(message, { action: { label: "Undo", onClick: undo }, duration: 5000 });
}
