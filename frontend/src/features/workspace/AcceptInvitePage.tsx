import { useNavigate, useParams } from "@solidjs/router";
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { HTTPError } from "ky";
import { Errored, Loading, Show, createSignal } from "solid-js";
import { workspacesApi } from "~/api/workspaces";
import { PageLoading, Spinner } from "~/components/common/Spinner";
import { Logo } from "~/components/layout/Logo";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button, buttonVariants } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { useInvitePreview } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";

export function AcceptInvitePage() {
  const params = useParams();
  const token = () => params.token ?? "";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const auth = useAuth();
  const preview = useInvitePreview(token);
  const [error, setError] = createSignal<string | null>(null);

  const accept = useMutation(() => ({
    mutationFn: () => workspacesApi.acceptInvite(token()),
    onSuccess: async (res) => {
      // The new membership is not in the workspace list yet.
      await queryClient.invalidateQueries({ queryKey: qk.workspaces() });
      auth.switchWorkspace(res.workspace_slug);
      navigate("/", { replace: true });
    },
    onError: (err) => {
      const status = err instanceof HTTPError ? err.response.status : 0;
      setError(
        status === 403
          ? "This invite is for a different email address."
          : status === 409
            ? "You are already a member of this workspace."
            : "This invite is invalid or has expired.",
      );
    },
  }));

  return (
    <div class="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
      <div class="w-full max-w-sm">
        <div class="mb-8 flex justify-center">
          <Logo class="h-14" />
        </div>
        <Card>
          <CardHeader>
            <CardTitle class="text-base">Workspace invitation</CardTitle>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <Errored
              fallback={
                <Alert variant="destructive" role="alert">
                  <AlertDescription>
                    This invite is invalid or has expired.
                  </AlertDescription>
                </Alert>
              }
            >
              <Loading fallback={<PageLoading label="Checking invite…" />}>
                <p class="text-sm">
                  Join <strong>{preview.data.workspace_name}</strong> as{" "}
                  <strong>{preview.data.role}</strong>.
                </p>
                <Show when={error()}>
                  <Alert variant="destructive" role="alert">
                    <AlertDescription>{error()}</AlertDescription>
                  </Alert>
                </Show>
                <div class="flex gap-2">
                  <Button
                    disabled={accept.isPending}
                    onClick={() => {
                      setError(null);
                      accept.mutate();
                    }}
                  >
                    {accept.isPending ? <Spinner /> : null}
                    {accept.isPending ? "Joining…" : "Accept invitation"}
                  </Button>
                  <a href="/" class={buttonVariants({ variant: "ghost" })}>
                    Back
                  </a>
                </div>
              </Loading>
            </Errored>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
