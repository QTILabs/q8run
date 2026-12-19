import { createRouter } from "@solidjs/router";
import { useLocation } from "@solidjs/router";
import { QueryClientProvider } from "@tanstack/solid-query";
import { useQueryClient } from "@tanstack/solid-query";
import { Errored, Loading, type ParentProps, Show } from "solid-js";
import { getActiveWorkspaceSlug } from "~/api/client";
import { CrashFallback } from "~/components/common/CrashFallback";
import { Redirect } from "~/components/common/Redirect";
import { PageLoading } from "~/components/common/Spinner";
import { Toaster } from "~/components/ui/sonner";
import { LoginPage } from "~/features/auth/LoginPage";
import { RegisterPage } from "~/features/auth/RegisterPage";
import { FlowListPage } from "~/features/flows/FlowListPage";
import { findNodeDefinitionIn } from "~/lib/nodeDefinitions";
import type { NodeDefinition } from "~/lib/nodeDefinitions";
import { loginUrl } from "~/lib/returnTo";
import { qk } from "~/queries/keys";
import { AuthProvider, useAuth } from "~/state/auth";
import { EditorProvider, useEditor } from "~/state/editor";
import { EngineProvider } from "~/state/engine";
import { lazyPage } from "./lazyPage";
import { createQueryClient } from "./queryClient";

// Heavy pages load on first visit so the login and list screens stay small.
const EditorPage = lazyPage(() =>
  import("~/features/editor/EditorPage").then((m) => ({
    default: m.EditorPage,
  })),
);
const VaultPage = lazyPage(() =>
  import("~/features/vault/VaultPage").then((m) => ({ default: m.VaultPage })),
);
const WorkspaceSettingsPage = lazyPage(() =>
  import("~/features/workspace/WorkspaceSettingsPage").then((m) => ({
    default: m.WorkspaceSettingsPage,
  })),
);
const AccountPage = lazyPage(() =>
  import("~/features/account/AccountPage").then((m) => ({
    default: m.AccountPage,
  })),
);
const AcceptInvitePage = lazyPage(() =>
  import("~/features/workspace/AcceptInvitePage").then((m) => ({
    default: m.AcceptInvitePage,
  })),
);

/** Signed-in pages. Waits for the session probe before deciding. */
function Protected(props: ParentProps) {
  const auth = useAuth();
  const location = useLocation();
  return (
    <Show when={auth.initialized()} fallback={<PageLoading />}>
      <Show
        when={auth.user()}
        fallback={<Redirect to={loginUrl(location.pathname)} />}
      >
        {props.children}
      </Show>
    </Show>
  );
}

const Router = createRouter({
  routes: [
    { path: "/login", component: LoginPage },
    { path: "/register", component: RegisterPage },
    {
      path: "/",
      component: () => (
        <Protected>
          <FlowListPage />
        </Protected>
      ),
    },
    {
      path: "/flow/:id",
      component: () => (
        <Protected>
          <EditorPage />
        </Protected>
      ),
    },
    {
      path: "/vault",
      component: () => (
        <Protected>
          <VaultPage />
        </Protected>
      ),
    },
    {
      path: "/workspace/settings",
      component: () => (
        <Protected>
          <WorkspaceSettingsPage />
        </Protected>
      ),
    },
    {
      path: "/account",
      component: () => (
        <Protected>
          <AccountPage />
        </Protected>
      ),
    },
    {
      path: "/invite/:token",
      component: () => (
        <Protected>
          <AcceptInvitePage />
        </Protected>
      ),
    },
    { path: "*404", component: () => <Redirect to="/" /> },
  ],
});

/** Auth lives under the editor so a workspace switch can drop the open flow. */
function Session(props: ParentProps) {
  const editor = useEditor();
  return (
    <AuthProvider onWorkspaceChange={() => editor.clear()}>
      <EngineProvider>{props.children}</EngineProvider>
    </AuthProvider>
  );
}

/** Built-in nodes plus plugin nodes already loaded for the workspace. */
function EditorSession(props: ParentProps) {
  const queryClient = useQueryClient();
  const findDefinition = (type: string) =>
    findNodeDefinitionIn(
      type,
      queryClient.getQueryData<NodeDefinition[]>(
        qk.plugins(getActiveWorkspaceSlug() ?? ""),
      ) ?? [],
    );
  return (
    <EditorProvider findDefinition={findDefinition}>
      <Session>{props.children}</Session>
    </EditorProvider>
  );
}

export function App() {
  const queryClient = createQueryClient();
  return (
    <QueryClientProvider client={queryClient}>
      <EditorSession>
        {/* An uncaught render error would halt Solid's reactivity and leave
            every control dead until a refresh; show a recoverable page. */}
        <Errored
          fallback={(error, reset) => {
            console.error("Unhandled UI error:", error());
            return <CrashFallback onRetry={reset} />;
          }}
        >
          <Loading fallback={<PageLoading />}>
            <Router>{(props) => props.children}</Router>
          </Loading>
        </Errored>
      </EditorSession>
      <Toaster position="bottom-right" richColors closeButton />
    </QueryClientProvider>
  );
}
