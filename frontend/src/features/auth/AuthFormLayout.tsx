import type { JSX } from "@solidjs/web";
import { type ParentProps, Show } from "solid-js";
import { Logo } from "~/components/layout/Logo";
import { ThemeToggle } from "~/components/layout/ThemeToggle";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";

/** Centered card used by sign-in and registration. */
export function AuthFormLayout(
  props: ParentProps<{
    title: string;
    error?: string | null;
    footer?: JSX.Element;
  }>,
) {
  return (
    <div class="relative flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
      <div class="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <div class="w-full max-w-sm">
        <div class="mb-8 flex justify-center">
          <Logo class="h-14" />
        </div>
        <Card>
          <CardHeader>
            <CardTitle class="text-base">{props.title}</CardTitle>
          </CardHeader>
          <CardContent class="flex flex-col gap-4">
            <Show when={props.error}>
              <Alert variant="destructive" role="alert">
                <AlertDescription>{props.error}</AlertDescription>
              </Alert>
            </Show>
            {props.children}
            <Show when={props.footer}>
              <p class="text-center text-xs text-muted-foreground">
                {props.footer}
              </p>
            </Show>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
