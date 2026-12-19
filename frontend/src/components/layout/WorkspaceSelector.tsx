import { useAuthStore } from "@/stores/authStore";
import { useFlowStore } from "@/stores/flowStore";
import { ChevronDown } from "lucide-react";
import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

/** Native <select>: keyboard and screen-reader accessible out of the box. */
export function WorkspaceSelector() {
  const activeSlug = useAuthStore((s) => s.activeWorkspaceSlug);
  const workspaces = useAuthStore((s) => s.workspaces);
  const loadWorkspaces = useAuthStore((s) => s.loadWorkspaces);
  const switchWorkspace = useAuthStore((s) => s.switchWorkspace);
  const navigate = useNavigate();
  const location = useLocation();

  // Pick up workspaces created or joined since the session was loaded.
  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);

  if (workspaces.length === 0) return null;

  return (
    <div className="flex items-center gap-2">
      <label htmlFor="workspace-select" className="text-xs text-slate-500">
        Workspace
      </label>
      <div className="relative">
        <select
          id="workspace-select"
          value={activeSlug ?? ""}
          onChange={(e) => {
            if (
              useFlowStore.getState().dirty &&
              !window.confirm("Discard unsaved changes and switch workspace?")
            ) {
              return;
            }
            switchWorkspace(e.target.value);
            if (location.pathname.startsWith("/flow/")) navigate("/");
          }}
          className="appearance-none bg-slate-800 border border-slate-700 rounded-md px-2 pr-7 py-1 text-xs
            text-slate-200 focus:outline-none focus:border-q8-500"
        >
          {!workspaces.some((w) => w.slug === activeSlug) && (
            <option value="" disabled>
              No access
            </option>
          )}
          {workspaces.map((w) => (
            <option key={w.id} value={w.slug}>
              {w.name} ({w.role})
            </option>
          ))}
        </select>
        <ChevronDown
          size={12}
          aria-hidden="true"
          className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-slate-400"
        />
      </div>
      <Link
        to="/workspace/settings"
        className="text-xs text-slate-400 hover:text-slate-200"
      >
        Settings
      </Link>
    </div>
  );
}
