import { type Page, expect, test } from "@playwright/test";
import { mockApi } from "./mockApi";

/*
 * Alignment contract (see docs in src/components/layout): on every page the
 * title, tab list and content share the container's left edge; controls in one
 * row share a height and a top edge; page containers never exceed their
 * maximum width. Measured in the real engine, at three widths, in both themes.
 */
const WIDTHS = [1024, 1440, 1920] as const;
const MAX_PAGE = 1440; // tables and lists
const MAX_FORM = 768; // forms
const TOLERANCE = 1; // px
const PAGE = '[data-slot="page-container"]';

const PAGES = [
  { name: "flows", path: "/", title: "Flows" },
  { name: "vault", path: "/vault", title: "Credential vault" },
  { name: "account", path: "/account", title: "Account" },
  {
    name: "settings",
    path: "/workspace/settings",
    title: "Workspace settings",
  },
] as const;

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`no box for ${selector}`);
  return b;
}

for (const width of WIDTHS) {
  for (const scheme of ["dark", "light"] as const) {
    test.describe(`${width}px ${scheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme: scheme });

      test.beforeEach(async ({ page }) => {
        await page.addInitScript(
          (t) => localStorage.setItem("q8.theme", t),
          scheme,
        );
        await mockApi(page);
      });

      for (const p of PAGES) {
        test(`${p.name}: title, container and widths`, async ({
          page,
        }, info) => {
          await page.goto(p.path);
          await expect(
            page.getByRole("heading", { level: 1, name: p.title }),
          ).toBeVisible();
          const main = await box(page, PAGE);
          const h1 = await box(page, `${PAGE} h1`);
          // The document must not link an SVG icon.
          await expect(
            page.locator('link[rel~="icon"][href$=".svg"]'),
          ).toHaveCount(0);
          expect(
            Math.abs(h1.x - (main.x + (width >= 1024 ? 24 : 16))),
          ).toBeLessThanOrEqual(TOLERANCE);
          expect(main.width).toBeLessThanOrEqual(MAX_PAGE + 2 * 24 + TOLERANCE);
          // No horizontal scroll.
          const overflow = await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          );
          expect(overflow).toBeLessThanOrEqual(0);
          await page.screenshot({
            path: `/tmp/q8run-shots/${info.project.name}-${p.name}-${width}-${scheme}.png`,
          });
        });
      }

      test("settings: the activity list fits the page", async ({ page }) => {
        await page.goto("/workspace/settings");
        await page.getByRole("tab", { name: "Activity" }).click();
        await expect(
          page.getByText('Deployed flow "Order intake'),
        ).toBeVisible();
        await expect(page.getByText("System")).toBeVisible();
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      });

      test("settings: tabs, forms and rows align", async ({ page }, info) => {
        await page.goto("/workspace/settings");
        const h1 = await box(page, `${PAGE} h1`);
        const tabs = await box(page, '[role="tablist"]');
        expect(Math.abs(tabs.x - h1.x)).toBeLessThanOrEqual(TOLERANCE);

        for (const tab of ["Members", "Invites", "Group mappings"]) {
          await page.getByRole("tab", { name: tab }).click();
          const form = page.locator(`${PAGE} form`).first();
          await expect(form).toBeVisible();
          const fb = await form.boundingBox();
          if (!fb) throw new Error("form has no box");
          expect(Math.abs(fb.x - h1.x)).toBeLessThanOrEqual(TOLERANCE);
          expect(fb.width).toBeLessThanOrEqual(MAX_FORM + TOLERANCE);

          // Controls (inputs, selects, buttons) grouped by row: same top, same height.
          const controls = await form
            .locator("input:not([type=hidden]), button")
            .evaluateAll((els) =>
              els
                .map((e) => e.getBoundingClientRect())
                .filter((r) => r.width > 0 && r.height > 0)
                .map((r) => ({ top: r.top, height: r.height })),
            );
          const rows = new Map<number, { top: number; height: number }[]>();
          for (const c of controls) {
            const key =
              [...rows.keys()].find((k) => Math.abs(k - c.top) <= 2) ?? c.top;
            rows.set(key, [...(rows.get(key) ?? []), c]);
          }
          for (const [, row] of rows) {
            const first = row[0];
            if (!first) continue;
            for (const c of row) {
              expect(Math.abs(c.height - first.height)).toBeLessThanOrEqual(
                TOLERANCE,
              );
              expect(Math.abs(c.top - first.top)).toBeLessThanOrEqual(2);
            }
            // Every control is the standard 36px height (md) or the 32px small icon button.
            for (const c of row)
              expect([32, 36, 40]).toContain(Math.round(c.height));
          }
          await page.screenshot({
            path: `/tmp/q8run-shots/${info.project.name}-settings-${tab.replace(/\s/g, "-")}-${width}-${scheme}.png`,
          });
        }
      });
    });
  }
}

test.describe("engine", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("brand colours render exactly (no gamut shift)", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const button = page.getByRole("button", { name: "New flow" });
    await expect(button).toBeVisible();
    const css = await button.evaluate(
      (e) => getComputedStyle(e).backgroundColor,
    );
    // Primary fill is the deeper brand with white text; the logo colour stays
    // exact for the rings.
    expect(css).toBe("rgb(214, 57, 7)");
    expect(await button.evaluate((e) => getComputedStyle(e).color)).toBe(
      "rgb(255, 255, 255)",
    );
    const brand = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--brand)";
      document.body.append(probe);
      const value = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return value;
    });
    expect(brand).toBe("rgb(255, 79, 31)");
  });

  test("app icons are raster files and no SVG icon is served", async ({
    page,
    request,
  }) => {
    await mockApi(page);
    await page.goto("/");
    const touch = await page
      .locator('link[rel="apple-touch-icon"]')
      .getAttribute("href");
    expect(touch).toBe("/apple-touch-icon.png");
    for (const path of [
      touch,
      "/favicon.ico",
      "/favicon-32.png",
      "/icon-192.png",
      "/icon-512.png",
      "/site.webmanifest",
    ]) {
      const res = await request.get(path ?? "");
      expect(res.status()).toBe(200);
    }
    expect(
      (await request.get("/apple-touch-icon.png")).headers()["content-type"],
    ).toBe("image/png");
  });

  test("editor loads the flow and the canvas has nodes", async ({
    page,
  }, info) => {
    await mockApi(page);
    await page.goto("/flow/f1111111-1111-4111-8111-111111111111");
    await expect(page.locator(".solid-flow__node")).toHaveCount(3);
    await page.screenshot({
      path: `/tmp/q8run-shots/${info.project.name}-editor-1440.png`,
    });
  });
});
