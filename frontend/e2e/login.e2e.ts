import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";

test("OIDC sign-in navigates as a document and follows the redirect", async ({
  page,
}) => {
  let redirectTo = "";
  const redirectServer = createServer((_request, response) => {
    response.writeHead(303, { Location: redirectTo });
    response.end();
  });
  const serverStarted = Promise.withResolvers<void>();
  redirectServer.listen(0, "127.0.0.1", () => serverStarted.resolve());
  await serverStarted.promise;
  const redirectPort = (redirectServer.address() as AddressInfo).port;

  try {
    await page.route("**/api/v1/auth/session", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ user: null }),
      }),
    );
    await page.route("**/api/v1/auth/config", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          oidcEnabled: true,
          localEnabled: true,
          oidcOnly: false,
          oidcButtonLabel: "Sign in with SSO",
        }),
      }),
    );

    let oidcRequest:
      | { method: string; navigation: boolean; returnTo: string | null }
      | undefined;
    await page.route(
      (url) => url.pathname === "/api/v1/auth/oidc/login",
      async (route) => {
        const request = route.request();
        oidcRequest = {
          method: request.method(),
          navigation: request.isNavigationRequest(),
          returnTo: new URL(request.url()).searchParams.get("return_to"),
        };
        redirectTo = new URL("/login?test_idp=1", request.url()).href;
        await route.continue({
          url: `http://127.0.0.1:${redirectPort}/oidc`,
        });
      },
    );

    await page.goto(
      "/login?return_to=%2Fflow%2Ff1111111-1111-4111-8111-111111111111",
    );
    await page.getByRole("link", { name: "Sign in with SSO" }).click();

    await expect(page).toHaveURL(/\/login\?test_idp=1$/);
    expect(oidcRequest).toEqual({
      method: "GET",
      navigation: true,
      returnTo: "/flow/f1111111-1111-4111-8111-111111111111",
    });
  } finally {
    const serverClosed = Promise.withResolvers<void>();
    redirectServer.close((error) => {
      if (error) serverClosed.reject(error);
      else serverClosed.resolve();
    });
    await serverClosed.promise;
  }
});
