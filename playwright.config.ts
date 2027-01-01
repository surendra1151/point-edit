import path from "node:path";
import { defineConfig, devices, type Project } from "@playwright/test";

const fixture = process.env.PE_TEST_APP;
if (!fixture) throw new Error("Use npm run test:e2e to create an isolated playground.");
// End-to-end tests run the real overlay on the playground app in Chromium, or in the browser
// PE_TEST_PORT lets two groups run side by side.
const port = Number(process.env.PE_TEST_PORT ?? 5181);
// E2E_BROWSER names: firefox, or webkit (Safari's engine). Get one with `npx playwright install firefox`.
const DEVICES = { chromium: "Desktop Chrome", firefox: "Desktop Firefox", webkit: "Desktop Safari" } as const;
const device = devices[DEVICES[(process.env.E2E_BROWSER ?? "chromium") as keyof typeof DEVICES]];
if (!device) throw new Error("E2E_BROWSER is chromium, firefox or webkit.");

/** CI runs the groups as two jobs side by side: PE_TEST_PART=1 for those before SECOND, 2 for the rest. */
const SECOND = "actions";
const inPart = (projects: Project[]) => {
  const part = process.env.PE_TEST_PART;
  if (!part) return projects;
  if (part !== "1" && part !== "2") throw new Error("PE_TEST_PART is 1 or 2.");
  const at = projects.findIndex((p) => p.name === SECOND);
  // The first of the second part has nothing to wait for.
  return part === "1" ? projects.slice(0, at) : projects.slice(at).map((p, i) => (i ? p : { ...p, dependencies: [] }));
};

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
    // Most tests work on the cards of one component, with the panel on the left folded. workspace.spec.ts starts as a new person does.
    storageState: {
      cookies: [],
      origins: [{ origin: `http://localhost:${port}`, localStorage: [{ name: "pe:open", value: "components" }, { name: "pe:left", value: "" }] }],
    },
  },
  projects: inPart([
    {
      name: "main",
      testIgnore: /(apply|edit|parts|drops|layers|settings|actions|connect|kit|pages|words|sizes|layout|design|beside|guides|empty|workspace|newElement)\.spec\.ts/,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Apply to code writes the playground's source, which hot-reloads every open page,
      // so it runs alone after the other tests.
      name: "apply",
      testMatch: /apply\.spec\.ts/,
      dependencies: ["main"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // The code editor writes source too, so it waits for those.
      name: "edit",
      testMatch: /edit\.spec\.ts/,
      dependencies: ["apply"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Edits made on the preview write source as well.
      name: "parts",
      testMatch: /parts\.spec\.ts/,
      dependencies: ["edit"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Drops write source as soon as they're made.
      name: "drops",
      testMatch: /drops\.spec\.ts/,
      dependencies: ["parts"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Grouping and reordering write source too.
      name: "layers",
      testMatch: /layers\.spec\.ts/,
      dependencies: ["drops"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Settings, lists and new components write source, and add components to the app.
      name: "settings",
      testMatch: /settings\.spec\.ts/,
      dependencies: ["layers"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Actions and state too.
      name: "actions",
      testMatch: /actions\.spec\.ts/,
      dependencies: ["settings"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Actions and state too.
      name: "connect",
      testMatch: /connect\.spec\.ts/,
      dependencies: ["actions"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Adds a page of its own to the app, which the other tests would see.
      name: "kit",
      testMatch: /kit\.spec\.ts/,
      dependencies: ["connect"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Turns the app into one with several pages.
      name: "pages",
      testMatch: /pages\.spec\.ts/,
      dependencies: ["kit"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Adds its own page too.
      name: "words",
      testMatch: /words\.spec\.ts/,
      dependencies: ["pages"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Edits made at a phone's width write source as well.
      name: "sizes",
      testMatch: /sizes\.spec\.ts/,
      dependencies: ["words"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // So do changes to spacing, text and arrangement.
      name: "layout",
      testMatch: /layout\.spec\.ts/,
      dependencies: ["sizes"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // And to color, border, corners and size, and whole styles.
      name: "design",
      testMatch: /design\.spec\.ts/,
      dependencies: ["layout"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Drops that make a new row or column.
      name: "beside",
      testMatch: /beside\.spec\.ts/,
      dependencies: ["design"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // What a drag shows on the way.
      name: "guides",
      testMatch: /guides\.spec\.ts/,
      dependencies: ["beside"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Drops in empty space.
      name: "empty",
      testMatch: /empty\.spec\.ts/,
      dependencies: ["guides"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Dev Mode as someone new gets it.
      name: "workspace",
      testMatch: /workspace\.spec\.ts/,
      dependencies: ["empty"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
    {
      // Dev Mode as someone new gets it.
      name: "newElement",
      testMatch: /newElement\.spec\.ts/,
      dependencies: ["workspace"],
      fullyParallel: false,
      use: { ...device, viewport: { width: 1280, height: 800 } },
    },
  ]),
  webServer: {
    cwd: fixture,
    command: `node ../../node_modules/vite/bin/vite.js --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
    // No real AI calls in tests: the AI endpoint is mocked per test, and Claude Code is a stand-in.
    env: { POINT_EDIT_API_KEY: "", GROQ_API_KEY: "", POINT_EDIT_CLAUDE: path.resolve(import.meta.dirname, "e2e/fake-agent.mjs"), POINT_EDIT_CODEX: "/none" },
  },
});
