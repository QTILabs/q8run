import { createRouter } from "@solidjs/router";
import { useLocation } from "@solidjs/router";
import { QueryClientProvider } from "@tanstack/solid-query";
import { useQueryClient } from "@tanstack/solid-query";
import { Loading, type ParentProps, Show } from "solid-js";
import { getActiveWorkspaceSlug } from "~/api/client";
import { Redirect } from "~/components/common/Redirect";
import { PageLoading } from "~/components/common/Spinner";
import { Toaster } from "~/components/ui/sonner";
import { LoginPage } from "~/features/auth/LoginPage";
import { RegisterPage } from "~/features/auth/RegisterPage";
import { EditorPage } from "~/features/editor/EditorPage";
import { FlowListPage } from "~/features/flows/FlowListPage";
import { VaultPage } from "~/features/vault/VaultPage";
import { AcceptInvitePage } from "~/features/workspace/AcceptInvitePage";
import { WorkspaceSettingsPage } from "~/features/workspace/WorkspaceSettingsPage";
import { findNodeDefinitionIn } from "~/lib/nodeDefinitions";
import type { NodeDefinition } from "~/lib/nodeDefinitions";
import { loginUrl } from "~/lib/returnTo";
import { qk } from "~/queries/keys";
import { AuthProvider, useAuth } from "~/state/auth";
import { EditorProvider, useEditor } from "~/state/editor";
import { EngineProvider } from "~/state/engine";
import { createQueryClient } from "./queryClient";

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
        <Loading fallback={<PageLoading />}>
          <Router>{(props) => props.children}</Router>
        </Loading>
      </EditorSession>
      <Toaster position="bottom-right" richColors closeButton />
    </QueryClientProvider>
  );
}
