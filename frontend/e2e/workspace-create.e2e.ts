import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mockApi";

const existingWorkspaces = [
  { id: "w1", name: "Ada", slug: "ada", role: "owner" },
  { id: "w2", name: "Team", slug: "team", role: "viewer" },
];
const createdWorkspace = {
  id: "w3",
  name: "Operations",
  slug: "operations",
  role: "owner",
};
const managerRoles = ["owner", "admin"] as const;
const nonManagerRoles = ["developer", "viewer"] as const;

for (const role of [...managerRoles, ...nonManagerRoles]) {
  test(`${role} workspace role controls Admin navigation`, async ({ page }) => {
    await mockApi(page, {
      workspaces: [{ id: "w1", name: "Target", slug: "target", role }],
    });
    await page.goto("/workspace/settings");

    await expect(page.locator('a[href="/workspace/settings"]')).toBeVisible();
    const admin = page.getByRole("link", { name: "Admin" });
    if ((managerRoles as readonly string[]).includes(role)) {
      await expect(admin).toBeVisible();
    } else {
      await expect(admin).toHaveCount(0);
    }
  });
}

test("owner sees only one of Workspace settings and Admin highlighted", async ({
  page,
}) => {
  await mockApi(page, {
    workspaces: [{ id: "w1", name: "Ops", slug: "ops", role: "owner" }],
  });
  const settings = page.locator('a[href="/workspace/settings"]');
  const admin = page.getByRole("link", { name: "Admin" });

  await page.goto("/workspace/settings");
  await expect(settings).toHaveAttribute("data-current", "");
  await expect(admin).not.toHaveAttribute("data-current");

  await page.goto("/workspace/settings?tab=members");
  await expect(admin).toHaveAttribute("data-current", "");
  await expect(settings).not.toHaveAttribute("data-current");
});

test("Admin opens Members and promotes an existing developer", async ({
  page,
}) => {
  await mockApi(page, {
    workspaces: [{ id: "w1", name: "Ops", slug: "ops", role: "owner" }],
  });
  const members = [
    {
      user_id: "u1",
      email: "ada@example.com",
      username: "ada",
      role: "owner",
      source: "manual",
    },
    {
      user_id: "u3",
      email: "dev@example.com",
      username: "dev",
      role: "developer",
      source: "manual",
    },
  ];
  const additions: { path: string; body: unknown }[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!path.endsWith("/members")) return route.fallback();
    if (route.request().method() === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ members }),
      });
    }
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as {
        email: string;
        role: string;
      };
      additions.push({ path, body });
      const existing = members.find((member) => member.email === body.email);
      if (existing) existing.role = body.role;
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({}),
      });
    }
    return route.fallback();
  });

  await page.goto("/workspace/settings");
  await page.getByRole("link", { name: "Admin" }).click();
  await expect(page).toHaveURL(/tab=members/);
  await expect(page.getByRole("link", { name: "Admin" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    page.locator('a[href="/workspace/settings"]'),
  ).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("Existing user email")).toBeVisible();
  await expect(
    page.getByText(
      "To set up a workspace admin, enter an existing user's email and choose admin. For someone without an account, create an admin invite or map an SSO group.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Invites" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Group mappings" })).toBeVisible();

  const role = page.getByLabel("Role");
  await expect(role).toContainText("viewer");
  await page.getByLabel("Existing user email").fill("dev@example.com");
  await role.click();
  await page.getByRole("option", { name: /admin/ }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();

  await expect(
    page.getByRole("row").filter({ hasText: "dev@example.com" }),
  ).toContainText("admin");
  expect(additions).toEqual([
    {
      path: "/api/v1/w/ops/members",
      body: { email: "dev@example.com", role: "admin" },
    },
  ]);
});

test("settings tabs follow URL and active workspace role", async ({ page }) => {
  await mockApi(page, {
    workspaces: [
      { id: "w1", name: "Owner workspace", slug: "owner", role: "owner" },
      { id: "w2", name: "Viewer workspace", slug: "viewer", role: "viewer" },
    ],
  });
  await page.goto("/workspace/settings?view=compact");
  await page.getByRole("tab", { name: "Group mappings" }).click();
  await expect(
    page.getByText("SSO group mappings", { exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("view")).toBe("compact");

  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  await page.getByRole("menuitem", { name: /Viewer workspace/ }).click();
  await expect(page.getByRole("tab", { name: "Group mappings" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  await expect(page.locator('a[href="/workspace/settings"]')).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    page.getByRole("tabpanel").getByText("Name", { exact: true }),
  ).toBeVisible();

  await page.getByRole("tab", { name: "Members" }).click();
  await expect(
    page
      .getByRole("tabpanel")
      .getByText("People with access to this workspace."),
  ).toBeVisible();
  await expect(page.getByLabel("Existing user email")).toHaveCount(0);
  await expect(
    page.getByText(
      "To set up a workspace admin, enter an existing user's email and choose admin. For someone without an account, create an admin invite or map an SSO group.",
    ),
  ).toHaveCount(0);
  const memberUrl = new URL(page.url());
  expect(memberUrl.searchParams.get("tab")).toBe("members");
  expect(memberUrl.searchParams.get("view")).toBe("compact");

  await page.getByRole("tab", { name: "General" }).click();
  const generalUrl = new URL(page.url());
  expect(generalUrl.searchParams.has("tab")).toBe(false);
  expect(generalUrl.searchParams.get("view")).toBe("compact");
});

test("unknown and repeated settings tabs select General", async ({ page }) => {
  await mockApi(page);
  for (const query of ["?tab=unknown", "?tab=members&tab=groups"]) {
    await page.goto(`/workspace/settings${query}`);
    await expect(
      page.getByRole("tabpanel").getByText("Name", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Admin" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.locator('a[href="/workspace/settings"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
});

test("Admin navigation works in the mobile sidebar drawer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, {
    workspaces: [{ id: "w1", name: "Ops", slug: "ops", role: "owner" }],
  });
  await page.goto("/workspace/settings");
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page.getByRole("link", { name: "Admin" }).click();
  await expect(page).toHaveURL(/tab=members/);
  await expect(page.getByLabel("Existing user email")).toBeVisible();
});

async function createWorkspaceAt(
  page: Page,
  viewport: { width: number; height: number },
  screenshotPath: (name: string) => string,
) {
  await page.setViewportSize(viewport);
  await mockApi(page);

  let created = false;
  const postBodies: unknown[] = [];
  const firstPostStarted = Promise.withResolvers<void>();
  const firstPostResponse = Promise.withResolvers<void>();
  await page.route("**/api/v1/workspaces", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      if (!created) return route.fallback();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          workspaces: [...existingWorkspaces, createdWorkspace],
        }),
      });
    }
    if (request.method() !== "POST") return route.fallback();

    postBodies.push(request.postDataJSON());
    if (postBodies.length === 1) {
      firstPostStarted.resolve();
      await firstPostResponse.promise;
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Workspace creation unavailable" }),
      });
    }

    created = true;
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(createdWorkspace),
    });
  });

  await page.goto("/workspace/settings");
  const newWorkspaceButton = page.getByRole("button", {
    name: "New workspace",
  });
  await expect(newWorkspaceButton).toBeVisible();
  await newWorkspaceButton.click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: screenshotPath("workspace-dialog.png") });

  const nameInput = page.getByLabel("Workspace name");
  await nameInput.fill("   ");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Enter a workspace name")).toBeVisible();
  expect(postBodies).toEqual([]);

  await nameInput.fill("  Operations  ");
  const createButton = page.getByRole("button", {
    name: "Create",
    exact: true,
  });
  await createButton.click();
  await firstPostStarted.promise;
  await expect(createButton).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  firstPostResponse.resolve();

  await expect(page.getByRole("alert")).toContainText(
    "Could not create workspace",
  );
  await expect(nameInput).toHaveValue("  Operations  ");
  expect(postBodies).toEqual([{ name: "Operations" }]);

  await createButton.click();
  await expect(dialog).not.toBeVisible();
  expect(postBodies).toEqual([{ name: "Operations" }, { name: "Operations" }]);

  const general = page.getByRole("tabpanel");
  await expect(general.getByText("Operations", { exact: true })).toBeVisible();
  await expect(general.getByText("owner", { exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Invites" })).toBeVisible();
  await page.screenshot({ path: screenshotPath("workspace-selected.png") });
}

test("new workspace can be created on desktop", async ({ page }, testInfo) => {
  await createWorkspaceAt(page, { width: 1280, height: 800 }, (name) =>
    testInfo.outputPath(name),
  );
});

test("new workspace can be created at 390px", async ({ page }, testInfo) => {
  await createWorkspaceAt(page, { width: 390, height: 844 }, (name) =>
    testInfo.outputPath(name),
  );
});
