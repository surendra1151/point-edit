import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run the real overlay on the playground app in Chromium.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://localhost:5180",
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
    // Unlocks Dev Mode on the test server, as the printed link does for a person.
    extraHTTPHeaders: { Authorization: "Bearer e2e-access-token-0123456789" },
  },
  projects: [
    {
      name: "chromium",
      testIgnore: /(apply|edit|parts)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      // Apply to code writes the playground's source, which hot-reloads every open page,
      // so it runs alone after the other tests.
      name: "apply",
      testMatch: /apply\.spec\.ts/,
      dependencies: ["chromium"],
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      // The code editor writes source too, so it waits for those.
      name: "edit",
      testMatch: /edit\.spec\.ts/,
      dependencies: ["apply"],
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      // Edits made on the preview write source as well.
      name: "parts",
      testMatch: /parts\.spec\.ts/,
      dependencies: ["edit"],
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    command: "npm run dev -w apps/playground",
    url: "http://localhost:5180",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // No real AI calls in tests: the AI endpoint is mocked per test.
    env: { GROQ_API_KEY: "", POINT_EDIT_TOKEN: "e2e-access-token-0123456789" },
  },
});
