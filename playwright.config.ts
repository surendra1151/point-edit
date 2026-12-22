import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const fixture = process.env.PE_TEST_APP;
if (!fixture) throw new Error("Use npm run test:e2e to create an isolated playground.");

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://localhost:5181",
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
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
    cwd: fixture,
    command: "node ../../node_modules/vite/bin/vite.js --port 5181 --strictPort",
    url: "http://localhost:5181",
    reuseExistingServer: false,
    timeout: 120_000,
    // No real AI calls in tests: the AI endpoint is mocked per test, and Claude Code is a stand-in.
    env: { GROQ_API_KEY: "", POINT_EDIT_CLAUDE: path.resolve(import.meta.dirname, "e2e/fake-agent.mjs"), POINT_EDIT_CODEX: "/none" },
  },
});
