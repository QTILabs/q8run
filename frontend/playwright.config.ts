import { defineConfig, devices } from "@playwright/test";

/*
 * Layout and browser-engine checks against the production build. API traffic
 * is mocked inside the tests, so no backend is needed. Run with
 * `bun run test:layout` (build first). Safari's engine is WebKit.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  outputDir: "test-results",
  reporter: "list",
  fullyParallel: true,
  webServer: {
    command: "bun run preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: true,
  },
  use: { baseURL: "http://localhost:4173" },
  projects: [
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
});
