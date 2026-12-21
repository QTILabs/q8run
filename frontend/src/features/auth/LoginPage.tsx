import { Field, Form, createForm } from "@formisch/solid/v2";
import { LogIn } from "@lucide/solid";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { Show, createEffect } from "solid-js";
import { FormField } from "~/components/common/FormField";
import { Spinner } from "~/components/common/Spinner";
import { Button, buttonVariants } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { LoginFormSchema } from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import { loginUrl, safeReturnTo, ssoErrorMessage } from "~/lib/returnTo";
import { cn } from "~/lib/utils";
import { useAuthConfig } from "~/queries/hooks";
import { useAuth } from "~/state/auth";
import { AuthFormLayout } from "./AuthFormLayout";

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const config = useAuthConfig();
  const returnTo = () => safeReturnTo(first(searchParams.return_to)) ?? "/";
  const form = createForm({ schema: LoginFormSchema });

  const oidcEnabled = () =>
    config.status === "success" && config.data.oidcEnabled;
  // Password sign-in stays available until the server says it is disabled.
  const localEnabled = () =>
    config.status !== "success" || config.data.localEnabled;
  const oidcLabel = () =>
    (config.status === "success" ? config.data.oidcButtonLabel : null) ??
    "Continue with single sign-on";

  createEffect(
    () => auth.user(),
    (user) => {
      if (user) navigate(returnTo(), { replace: true });
    },
  );

  return (
    <AuthFormLayout
      title="Sign in"
      error={
        auth.login.error?.message ??
        ssoErrorMessage(first(searchParams.sso_error) ?? null)
      }
      footer={
        <Show when={localEnabled()}>
          Don't have an account?{" "}
          <a
            href={loginUrl(returnTo(), "/register")}
            class="font-medium text-foreground underline underline-offset-4 hover:no-underline"
          >
            Create one
          </a>
        </Show>
      }
    >
      <Show when={oidcEnabled()}>
        <a
          rel="external"
          href={`/api/v1/auth/oidc/login?return_to=${encodeURIComponent(returnTo())}`}
          class={cn(
            buttonVariants({ variant: "outline", size: "lg" }),
            "w-full",
          )}
        >
          {oidcLabel()}
        </a>
        <Show when={localEnabled()}>
          <div class="flex items-center gap-3 text-xs text-muted-foreground">
            <span aria-hidden="true" class="h-px flex-1 bg-border" />
            <span>or with email</span>
            <span aria-hidden="true" class="h-px flex-1 bg-border" />
          </div>
        </Show>
      </Show>
      <Show when={localEnabled()}>
        <Form
          of={form}
          class="flex flex-col gap-4"
          onSubmit={(output) => auth.login.mutate(output)}
        >
          <Field of={form} path={["email"]}>
            {(field) => (
              <FormField
                label="Email"
                htmlFor="login-email"
                error={field.errors?.[0]}
              >
                <Input
                  {...formInput(field)}
                  id="login-email"
                  type="email"
                  autocomplete="username"
                  placeholder="you@example.com"
                  value={field.input ?? ""}
                />
              </FormField>
            )}
          </Field>
          <Field of={form} path={["password"]}>
            {(field) => (
              <FormField
                label="Password"
                htmlFor="login-password"
                error={field.errors?.[0]}
              >
                <Input
                  {...formInput(field)}
                  id="login-password"
                  type="password"
                  autocomplete="current-password"
                  placeholder="••••••••"
                  value={field.input ?? ""}
                />
              </FormField>
            )}
          </Field>
          <Button type="submit" size="lg" disabled={auth.login.isPending}>
            {auth.login.isPending ? <Spinner /> : <LogIn />}
            {auth.login.isPending ? "Signing in…" : "Sign in"}
          </Button>
        </Form>
      </Show>
    </AuthFormLayout>
  );
}
