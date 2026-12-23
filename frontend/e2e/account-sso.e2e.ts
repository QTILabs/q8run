import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mockApi";

const profile = {
  id: "u1",
  email: "ada@example.test",
  username: "ada",
  roles: ["user"],
  workspaces: [{ id: "w1", name: "Ada", slug: "ada", role: "owner" }],
  default_workspace_slug: "ada",
};

/** Later routes win, so these override mockApi's /auth/me and /auth/config. */
async function setup(
  page: Page,
  opts: { me: { status?: number; body?: unknown }; oidcEnabled?: boolean },
) {
  await mockApi(page);
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      status: opts.me.status ?? 200,
      contentType: "application/json",
      body: JSON.stringify(opts.me.body ?? {}),
    }),
  );
  await page.route("**/api/v1/auth/config", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        oidcEnabled: opts.oidcEnabled ?? true,
        localEnabled: true,
        oidcOnly: false,
        oidcButtonLabel: "Sign in with SSO",
      }),
    }),
  );
  await page.goto("/account");
}

const link = (page: Page) =>
  page.getByRole("button", { name: "Link single sign-on" });
const unknown = "Could not determine single sign-on link status.";

test("linked account shows status and no link action", async ({ page }) => {
  await setup(page, { me: { body: { ...profile, oidc_linked: true } } });
  await expect(page.getByText("Single sign-on linked")).toBeVisible();
  await expect(link(page)).toHaveCount(0);
});

test("unlinked account offers the link action", async ({ page }) => {
  await setup(page, { me: { body: { ...profile, oidc_linked: false } } });
  await expect(page.getByText("Single sign-on not linked")).toBeVisible();
  await expect(link(page)).toBeVisible();
});

test("pending profile shows checking status without a link action", async ({
  page,
}) => {
  await mockApi(page);
  const release = Promise.withResolvers<void>();
  await page.route("**/api/v1/auth/me", async (route) => {
    await release.promise;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...profile, oidc_linked: false }),
    });
  });
  await page.goto("/account");
  await expect(page.getByText("Checking single sign-on link…")).toBeVisible();
  await expect(link(page)).toHaveCount(0);
  release.resolve();
  await expect(page.getByText("Single sign-on not linked")).toBeVisible();
  await expect(link(page)).toBeVisible();
});

test("older server without the field is unknown, not unlinked", async ({
  page,
}) => {
  await setup(page, { me: { body: profile } });
  await expect(page.getByText(unknown)).toBeVisible();
  await expect(link(page)).toHaveCount(0);
});

test("failed profile request is unknown and keeps Retry", async ({ page }) => {
  await setup(page, { me: { status: 500, body: { error: "boom" } } });
  await expect(page.getByText(unknown)).toBeVisible();
  await expect(link(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("OIDC disabled shows no link status", async ({ page }) => {
  await setup(page, {
    oidcEnabled: false,
    me: { body: { ...profile, oidc_linked: null } },
  });
  await expect(page.getByText("Single sign-on not configured")).toBeVisible();
  await expect(page.getByText(unknown)).toHaveCount(0);
  await expect(link(page)).toHaveCount(0);
});
