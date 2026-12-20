import { createContext, useContext } from "solid-js";
import type { TemplatePath } from "~/lib/templatePaths";

/**
 * What a template editor in the node dialog can use: the paths of the Input
 * sample, and a way to insert a placeholder at its cursor. Outside the dialog
 * there is none, and the editor has no completions.
 */
export interface InputSample {
  paths: () => readonly TemplatePath[];
  /** Registers the editor that receives inserts; returns an unregister. */
  registerInsert: (insert: (path: string) => void) => () => void;
  /** Inserts `{path}` at the registered editor's cursor. */
  insert: (path: string) => void;
}

export const InputSampleContext = createContext<InputSample | null>(null);

export function useInputSample(): InputSample | null {
  return useContext(InputSampleContext);
}

/** The context value for a dialog whose Input paths are `paths`. */
export function createInputSample(
  paths: () => readonly TemplatePath[],
): InputSample {
  let target: ((path: string) => void) | null = null;
  return {
    paths,
    registerInsert: (insert) => {
      target = insert;
      return () => {
        if (target === insert) target = null;
      };
    },
    insert: (path) => target?.(path),
  };
}
