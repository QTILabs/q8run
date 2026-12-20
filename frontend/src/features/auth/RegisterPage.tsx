import { Field, Form, createForm } from "@formisch/solid/v2";
import { UserPlus } from "@lucide/solid";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { Show, createEffect } from "solid-js";
import { FormField } from "~/components/common/FormField";
import { Spinner } from "~/components/common/Spinner";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { RegisterFormSchema } from "~/lib/formSchemas";
import { formInput } from "~/lib/formisch";
import { loginUrl, safeReturnTo } from "~/lib/returnTo";
import { useAuthConfig } from "~/queries/hooks";
import { useAuth } from "~/state/auth";
import { AuthFormLayout } from "./AuthFormLayout";

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export function RegisterPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const config = useAuthConfig();
  const returnTo = () => safeReturnTo(first(searchParams.return_to)) ?? "/";
  const form = createForm({ schema: RegisterFormSchema });
  const localEnabled = () =>
    config.status !== "success" || config.data.localEnabled;

  createEffect(
    () => auth.user(),
    (user) => {
      if (user) navigate(returnTo(), { replace: true });
    },
  );

  return (
    <AuthFormLayout
      title="Create account"
      error={auth.register.error?.message}
      footer={
        <>
          Already have an account?{" "}
          <a
            href={loginUrl(returnTo(), "/login")}
            class="font-medium text-foreground underline underline-offset-4 hover:no-underline"
          >
            Sign in
          </a>
        </>
      }
    >
      <Show
        when={localEnabled()}
        fallback={
          <p class="text-sm text-muted-foreground">
            Account registration is disabled. Use single sign-on from the
            sign-in page.
          </p>
        }
      >
        <Form
          of={form}
          class="flex flex-col gap-4"
          onSubmit={(output) => auth.register.mutate(output)}
        >
          <Field of={form} path={["email"]}>
            {(field) => (
              <FormField
                label="Email"
                htmlFor="register-email"
                error={field.errors?.[0]}
              >
                <Input
                  {...formInput(field)}
                  id="register-email"
                  type="email"
                  autocomplete="email"
                  placeholder="you@example.com"
                  value={field.input ?? ""}
                />
              </FormField>
            )}
          </Field>
          <Field of={form} path={["username"]}>
            {(field) => (
              <FormField
                label="Username"
                htmlFor="register-username"
                error={field.errors?.[0]}
              >
                <Input
                  {...formInput(field)}
                  id="register-username"
                  type="text"
                  autocomplete="username"
                  placeholder="username"
                  value={field.input ?? ""}
                />
              </FormField>
            )}
          </Field>
          <Field of={form} path={["password"]}>
            {(field) => (
              <FormField
                label="Password"
                htmlFor="register-password"
                error={field.errors?.[0]}
              >
                <Input
                  {...formInput(field)}
                  id="register-password"
                  type="password"
                  autocomplete="new-password"
                  placeholder="••••••••"
                  value={field.input ?? ""}
                />
              </FormField>
            )}
          </Field>
          <Button type="submit" size="lg" disabled={auth.register.isPending}>
            {auth.register.isPending ? <Spinner /> : <UserPlus />}
            {auth.register.isPending ? "Creating account…" : "Create account"}
          </Button>
        </Form>
      </Show>
    </AuthFormLayout>
  );
}
