import { useLocation, useNavigate } from "@solidjs/router";
import { Show } from "solid-js";
import { OptionSelect } from "~/components/common/OptionSelect";
import { useAuth } from "~/state/auth";
import { useEditor } from "~/state/editor";

/** Switches the workspace the UI works in (every request names its slug). */
export function WorkspaceSelector() {
  const auth = useAuth();
  const editor = useEditor();
  const navigate = useNavigate();
  const location = useLocation();

  const options = () =>
    auth.workspaces().map((w) => ({
      value: w.slug,
      label: `${w.name} (${w.role})`,
    }));

  return (
    <Show when={auth.workspaces().length > 0}>
      <OptionSelect
        aria-label="Workspace"
        class="w-48"
        value={auth.activeSlug()}
        options={options()}
        placeholder="No access"
        onChange={(slug) => {
          if (
            editor.meta.dirty &&
            !window.confirm("Discard unsaved changes and switch workspace?")
          ) {
            return;
          }
          auth.switchWorkspace(slug);
          if (location.pathname.startsWith("/flow/")) navigate("/");
        }}
      />
    </Show>
  );
}
