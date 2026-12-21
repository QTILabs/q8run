import { expect, test } from "@playwright/test";
import { FLOW_ID, mockApi } from "./mockApi";

test("session expiry preserves the flow return destination", async ({
  page,
}) => {
  await mockApi(page);
  let sessionExpired = false;
  await page.route("**/api/v1/auth/session", (route) =>
    sessionExpired
      ? route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ user: null }),
        })
      : route.fallback(),
  );
  await page.route(
    (url) => url.pathname === `/api/v1/w/ada/flows/${FLOW_ID}`,
    async (route) => {
      sessionExpired = true;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Session expired" }),
      });
    },
  );

  await page.goto(`/flow/${FLOW_ID}`);
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  const url = new URL(page.url());
  expect(url.pathname).toBe("/login");
  expect(url.searchParams.get("return_to")).toBe(`/flow/${FLOW_ID}`);
});

test("session expiry does not preserve a vault return destination", async ({
  page,
}) => {
  await mockApi(page);
  let sessionExpired = false;
  await page.route("**/api/v1/auth/session", (route) =>
    sessionExpired
      ? route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ user: null }),
        })
      : route.fallback(),
  );
  await page.route(
    (url) => url.pathname === "/api/v1/w/ada/vault",
    async (route) => {
      sessionExpired = true;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Session expired" }),
      });
    },
  );

  await page.goto("/vault");
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  const url = new URL(page.url());
  expect(url.pathname).toBe("/login");
  expect(url.searchParams.has("return_to")).toBe(false);
});
