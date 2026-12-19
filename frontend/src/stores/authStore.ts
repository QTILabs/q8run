import { type UserInfo, type Workspace, authService } from "@/api/auth";
import { setActiveWorkspaceSlug } from "@/api/client";
import { flowsApi } from "@/api/flows";
import { reconnectEngineSocket } from "@/hooks/useEngineSocket";
import { extractErrorMessage } from "@/lib/extractError";
import { useFlowListStore } from "@/stores/flowListStore";
import { useFlowStore } from "@/stores/flowStore";
import { create } from "zustand";

interface AuthState {
  user: UserInfo | null;
  workspaces: Workspace[];
  /** Workspace the UI works in. Client-side only: every request names it in
   *  its URL and the server re-checks membership each time. */
  activeWorkspaceSlug: string | null;
  loading: boolean;
  error: string | null;
  /** True once the initial session check (/api/v1/auth/session) has completed. */
  initialized: boolean;

  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    username: string,
    password: string,
  ) => Promise<void>;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
  clearError: () => void;
  loadWorkspaces: () => Promise<void>;
  /** Work in another workspace, then drop all workspace-bound state. */
  switchWorkspace: (slug: string) => void;
  /** Switch to the member workspace that holds `flowId`. Resolves true when
   *  the active workspace changed, false when no other workspace has it. */
  switchForFlow: (flowId: string) => Promise<boolean>;
}

export const selectActiveWorkspace = (
  s: Pick<AuthState, "workspaces" | "activeWorkspaceSlug">,
): Workspace | undefined =>
  s.workspaces.find((w) => w.slug === s.activeWorkspaceSlug);

/** Live role in the active workspace; null when there is none. */
export const selectActiveRole = (
  s: Pick<AuthState, "workspaces" | "activeWorkspaceSlug">,
) => selectActiveWorkspace(s)?.role ?? null;

const STORED_SLUG_KEY = "q8.activeWorkspace";

/** Per-tab memory of the chosen workspace, so a reload stays in it. */
function storedSlug(): string | null {
  try {
    return sessionStorage.getItem(STORED_SLUG_KEY);
  } catch {
    return null;
  }
}

function rememberSlug(slug: string | null) {
  try {
    if (slug) sessionStorage.setItem(STORED_SLUG_KEY, slug);
    else sessionStorage.removeItem(STORED_SLUG_KEY);
  } catch {
    // Storage may be unavailable (private mode); the default still works.
  }
}

/** Flow/vault/socket state belongs to one workspace: clear it so pages
 *  refetch under the new one. */
function resetWorkspaceState() {
  useFlowStore.getState().clear();
  useFlowListStore.getState().reset();
  reconnectEngineSocket();
}

/** Workspace to start in: the remembered one while still a member, else the
 *  server's default (the personal workspace). */
function initialSlug(user: UserInfo | null): string | null {
  const remembered = storedSlug();
  if (remembered && user?.workspaces.some((w) => w.slug === remembered)) {
    return remembered;
  }
  return user?.default_workspace_slug ?? null;
}

function applyUser(user: UserInfo | null) {
  const slug = initialSlug(user);
  setActiveWorkspaceSlug(slug);
  rememberSlug(slug);
  return {
    user,
    workspaces: user?.workspaces ?? [],
    activeWorkspaceSlug: slug,
  };
}

// The session lives in an HttpOnly cookie set by the server (SEC-009); the
// token is never stored in JS. Auth state is derived from /api/v1/auth/session.
export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  workspaces: [],
  activeWorkspaceSlug: null,
  loading: false,
  error: null,
  initialized: false,

  login: async (email, password) => {
    set({ loading: true, error: null });
    try {
      const res = await authService.login(email, password);
      set({ ...applyUser(res.user), loading: false, initialized: true });
    } catch (err: unknown) {
      const msg = await extractErrorMessage(err, "Login failed");
      set({ error: msg, loading: false });
    }
  },

  register: async (email, username, password) => {
    set({ loading: true, error: null });
    try {
      const res = await authService.register(email, username, password);
      set({ ...applyUser(res.user), loading: false, initialized: true });
    } catch (err: unknown) {
      const msg = await extractErrorMessage(err, "Registration failed");
      set({ error: msg, loading: false });
    }
  },

  logout: async () => {
    try {
      await authService.logout();
    } catch {
      // Clear local state even if the network call fails.
    }
    set(applyUser(null));
  },

  checkAuth: async () => {
    try {
      // Missing/invalid sessions return { user: null }; deleted users return 401.
      const { user } = await authService.session();
      set({ ...applyUser(user), initialized: true });
    } catch {
      // A deleted user or failed session probe clears local auth state.
      set({ ...applyUser(null), initialized: true });
    }
  },

  clearError: () => set({ error: null }),

  loadWorkspaces: async () => {
    try {
      const { workspaces } = await authService.workspaces();
      const active = get().activeWorkspaceSlug;
      set({
        workspaces,
        // A removed membership must not leave the UI pointing at it.
        activeWorkspaceSlug: workspaces.some((w) => w.slug === active)
          ? active
          : (workspaces[0]?.slug ?? null),
      });
      const next = get().activeWorkspaceSlug;
      setActiveWorkspaceSlug(next);
      rememberSlug(next);
    } catch {
      set({ workspaces: [] });
    }
  },

  switchWorkspace: (slug) => {
    if (slug === get().activeWorkspaceSlug) return;
    if (!get().workspaces.some((w) => w.slug === slug)) return;
    setActiveWorkspaceSlug(slug);
    rememberSlug(slug);
    set({ activeWorkspaceSlug: slug });
    resetWorkspaceState();
  },

  switchForFlow: async (flowId) => {
    const { workspaces, activeWorkspaceSlug } = get();
    for (const w of workspaces) {
      if (w.slug === activeWorkspaceSlug) continue;
      if (await flowsApi.existsIn(w.slug, flowId)) {
        get().switchWorkspace(w.slug);
        return true;
      }
    }
    return false;
  },
}));
