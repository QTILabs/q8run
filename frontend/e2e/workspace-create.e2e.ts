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
