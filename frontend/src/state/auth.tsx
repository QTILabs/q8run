import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query";
import {
  type Accessor,
  type ParentProps,
  createContext,
  createMemo,
  createSignal,
  flush,
  useContext,
} from "solid-js";
import {
  type AuthResponse,
  type UserInfo,
  type Workspace,
  authService,
} from "~/api/auth";
import { setActiveWorkspaceSlug } from "~/api/client";
import { flowsApi } from "~/api/flows";
import { extractErrorMessage } from "~/lib/extractError";
import { qk } from "~/queries/keys";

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

export interface AuthState {
  user: Accessor<UserInfo | null>;
  workspaces: Accessor<Workspace[]>;
  /** Workspace the UI works in. Client-side only: every request names it in
   *  its URL and the server re-checks membership each time. */
  activeSlug: Accessor<string | null>;
  activeWorkspace: Accessor<Workspace | undefined>;
  /** Live role in the active workspace; null when there is none. */
  activeRole: Accessor<Workspace["role"] | null>;
  /** Work in another workspace, then drop all workspace-bound state. */
  switchWorkspace: (slug: string) => void;
  /** Switch to the member workspace that holds `flowId`. Resolves true when
   *  the active workspace changed, false when no other workspace has it. */
  switchForFlow: (flowId: string) => Promise<boolean>;
}

/**
 * Client-side session state derived from the server reads (`['auth','me']`
 * and `['workspaces']`): which workspace is active and the caller's role in
 * it. Pure of hooks so it can run under any owner.
 */
export function createAuthState(deps: {
  user: Accessor<UserInfo | null>;
  workspaces: Accessor<Workspace[]>;
  /** Whether the flow exists in the named workspace. */
  flowExists: (slug: string, flowId: string) => Promise<boolean>;
  /** Called after the active workspace changed (clear editor, reconnect). */
  onWorkspaceChange?: () => void;
}): AuthState {
  const [chosen, setChosen] = createSignal<string | null>(storedSlug());

  // The remembered workspace while still a member, else the server's default
  // (the personal workspace). A removed membership never leaves the UI
  // pointing at it. The request layer reads the slug synchronously, so it is
  // updated right here rather than in a later effect.
  const activeSlug = createMemo(() => {
    const workspaces = deps.workspaces();
    const wanted = chosen();
    const slug =
      wanted && workspaces.some((w) => w.slug === wanted)
        ? wanted
        : (deps.user()?.default_workspace_slug ?? workspaces[0]?.slug ?? null);
    setActiveWorkspaceSlug(slug);
    rememberSlug(slug);
    return slug;
  });

  const activeWorkspace = createMemo(() =>
    deps.workspaces().find((w) => w.slug === activeSlug()),
  );

  const switchWorkspace = (slug: string) => {
    if (slug === activeSlug()) return;
    if (!deps.workspaces().some((w) => w.slug === slug)) return;
    setChosen(slug);
    flush();
    deps.onWorkspaceChange?.();
  };

  const switchForFlow = async (flowId: string) => {
    for (const w of deps.workspaces()) {
      if (w.slug === activeSlug()) continue;
      if (await deps.flowExists(w.slug, flowId)) {
        switchWorkspace(w.slug);
        return true;
      }
    }
    return false;
  };

  return {
    user: deps.user,
    workspaces: deps.workspaces,
    activeSlug,
    activeWorkspace,
    activeRole: () => activeWorkspace()?.role ?? null,
    switchWorkspace,
    switchForFlow,
  };
}

/** Signed-in snapshot the server hands back on login/register. */
function applyUser(queryClient: QueryClient, res: AuthResponse) {
  queryClient.setQueryData(qk.me(), res.user);
  queryClient.setQueryData(qk.workspaces(), res.user.workspaces);
}

async function withMessage<T>(run: () => Promise<T>, fallback: string) {
  try {
    return await run();
  } catch (err) {
    throw new Error(await extractErrorMessage(err, fallback));
  }
}

export interface AuthContextValue extends AuthState {
  /** True once the initial session probe has completed. */
  initialized: Accessor<boolean>;
  login: ReturnType<typeof createLoginMutation>;
  register: ReturnType<typeof createRegisterMutation>;
  logout: ReturnType<typeof createLogoutMutation>;
}

function createLoginMutation(queryClient: QueryClient) {
  return useMutation(() => ({
    mutationFn: (input: { email: string; password: string }) =>
      withMessage(
        () => authService.login(input.email, input.password),
        "Login failed",
      ),
    onSuccess: (res: AuthResponse) => applyUser(queryClient, res),
  }));
}

function createRegisterMutation(queryClient: QueryClient) {
  return useMutation(() => ({
    mutationFn: (input: {
      email: string;
      username: string;
      password: string;
    }) =>
      withMessage(
        () => authService.register(input.email, input.username, input.password),
        "Registration failed",
      ),
    onSuccess: (res: AuthResponse) => applyUser(queryClient, res),
  }));
}

function createLogoutMutation(queryClient: QueryClient) {
  return useMutation(() => ({
    mutationFn: async () => {
      try {
        await authService.logout();
      } catch {
        // Clear local state even if the network call fails.
      }
    },
    onSettled: () => {
      queryClient.removeQueries({
        predicate: (q) => q.queryKey[0] !== "auth",
      });
      queryClient.setQueryData(qk.me(), null);
    },
  }));
}

const AuthContext = createContext<AuthContextValue>();

export function AuthProvider(
  props: ParentProps<{ onWorkspaceChange?: () => void }>,
) {
  const queryClient = useQueryClient();

  // The session lives in an HttpOnly cookie set by the server (SEC-009); the
  // token is never stored in JS. Missing/invalid sessions return
  // `{ user: null }`; a failed probe (e.g. deleted user) counts as signed out.
  const me = useQuery(() => ({
    queryKey: qk.me(),
    queryFn: async (): Promise<UserInfo | null> => {
      try {
        return (await authService.session()).user;
      } catch {
        return null;
      }
    },
    staleTime: Number.POSITIVE_INFINITY,
  }));
  const user = createMemo(() =>
    me.status === "success" ? (me.data as UserInfo | null) : null,
  );

  const workspaceList = useQuery(() => ({
    queryKey: qk.workspaces(),
    queryFn: async () => (await authService.workspaces()).workspaces,
    enabled: user() !== null,
  }));
  const workspaces = createMemo<Workspace[]>(() => {
    const current = user();
    if (!current) return [];
    // Pick up workspaces created or joined since the session was loaded.
    return workspaceList.status === "success"
      ? (workspaceList.data as Workspace[])
      : current.workspaces;
  });

  const state = createAuthState({
    user,
    workspaces,
    flowExists: (slug, flowId) =>
      queryClient.fetchQuery({
        queryKey: qk.flowExists(slug, flowId),
        queryFn: () => flowsApi.existsIn(slug, flowId),
        staleTime: 0,
      }),
    onWorkspaceChange: props.onWorkspaceChange,
  });

  const value: AuthContextValue = {
    ...state,
    initialized: () => me.status !== "pending",
    login: createLoginMutation(queryClient),
    register: createRegisterMutation(queryClient),
    logout: createLogoutMutation(queryClient),
  };

  return <AuthContext value={value}>{props.children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
