import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Drops write real files at once; they're put back afterwards.
const at = (file: string) => path.resolve(process.env.PE_TEST_APP!, "src", file);
const WELCOME = at("components/Welcome.tsx");
const GRID = at("components/ProjectGrid.tsx");
const FILES = [WELCOME, GRID, at("App.tsx")].map((file) => ({ file, code: fs.readFileSync(file, "utf8") }));
const [original, originalGrid] = FILES.map((f) => f.code);
const welcome = () => fs.readFileSync(WELCOME, "utf8");
const OWN = at("components/ui/Button.tsx");

test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  for (const { file, code } of FILES) if (fs.readFileSync(file, "utf8") !== code) fs.writeFileSync(file, code);
  fs.rmSync(path.dirname(OWN), { recursive: true, force: true });
});

const saved = { timeout: 15_000 };
const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const review = (page: Page) => page.getByRole("region", { name: "Code change" });
const tile = (page: Page, name: string) => page.getByRole("button", { name: `${name}: drag it where it goes` });

async function openFull(page: Page, name: string) {
  await page.goto("/?pointedit");
  await page.getByRole("button", { name: "Add element" }).click();
  await page.getByRole("treeitem", { name, exact: true }).first().getByRole("button", { name: `Select ${name}` }).click();
  const full = page.getByRole("region", { name: `${name}, full size` });
  await expect(full.locator("[data-screen]")).toBeVisible();
  return full;
}
/** Where a live-page element shows in the open preview. */
async function spot(page: Page, root: string, selector: string, text?: string) {
  const r = await page.evaluate(
    ([root, selector, text]) => {
      const top = Array.from(document.querySelectorAll(root)).find((e) => !e.closest("[data-point-edit-overlay]"))!;
      const el = Array.from(top.querySelectorAll(selector)).find((e) => !text || e.textContent === text)!;
      const o = top.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { x: (r.left - o.left) / o.width, y: (r.top - o.top) / o.height, w: r.width / o.width, h: r.height / o.height };
    },
    [root, selector, text] as const,
  );
  const s = (await page.locator("[data-screen]").boundingBox())!;
  return { x: s.x + r.x * s.width, y: s.y + r.y * s.height, w: r.w * s.width, h: r.h * s.height };
}
const SECTION = "section:has(> h2.text-3xl)";

async function grab(page: Page, from: Locator, x: number, y: number) {
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 8 });
}

test("a drop is in the code at once, survives a reload, and undoes and redoes", async ({ page }) => {
  await openFull(page, "Welcome");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await grab(page, tile(page, "Button"), docs.x + docs.w - 4, docs.y + docs.h / 2);
  await page.mouse.up();
  await expect(status(page)).toContainText("Added the Button after", saved);
  await expect(review(page)).toHaveCount(0);
  const after = welcome();
  expect(after.indexOf("New button")).toBeGreaterThan(after.indexOf("Read the docs"));
  await expect(page.getByRole("button", { name: "New button" }).first()).toBeAttached(saved);

  await page.reload();
  await expect(page.getByRole("button", { name: "New button" }).first()).toBeAttached(saved);
  // The app is drawn before Dev Mode, which hears the keys.
  await expect(page.getByRole("button", { name: "Add element" })).toBeVisible(saved);
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
  await expect(status(page)).toContainText("Undone");
  await page.locator("body").press("ControlOrMeta+Shift+z");
  await expect.poll(welcome, saved).toBe(after);
  await expect(status(page)).toContainText("Done again");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
  await page.locator("body").press("ControlOrMeta+z");
  await expect(status(page)).toContainText("Nothing to undo");
});

test("drops made faster than they're saved all land where they were dropped", async ({ page }) => {
  await openFull(page, "Welcome");
  const title = await spot(page, SECTION, "h2");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await grab(page, tile(page, "Divider"), title.x + 40, title.y + 4);
  await page.mouse.up();
  await grab(page, tile(page, "Button"), docs.x + docs.w - 4, docs.y + docs.h / 2);
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/<hr[\s\S]*Welcome back, Sam/);
  await expect.poll(welcome, saved).toMatch(/Read the docs[\s\S]*New button/);
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).not.toContain("New button");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
});

test("a page that's slow to show a change loses no drop and no edit made meanwhile", async ({ page }) => {
  await openFull(page, "Welcome");
  // Longer than an edit waits for the page before the next one goes.
  await page.route("**/Welcome.tsx*", async (route) => {
    await new Promise((r) => setTimeout(r, 3500));
    await route.continue();
  });
  const title = await spot(page, SECTION, "h2");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await grab(page, tile(page, "Divider"), title.x + 40, title.y + 4);
  await page.mouse.up();
  await grab(page, tile(page, "Button"), docs.x + docs.w - 4, docs.y + docs.h / 2);
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/<hr[\s\S]*Welcome back, Sam/);
  await expect.poll(welcome, saved).toMatch(/Read the docs[\s\S]*New button/);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await expect(page.getByRole("button", { name: "New button" }).first()).toBeAttached(saved);
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).not.toContain("New button");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
});

test("a part is moved in one go, and Escape gives up a drag without closing anything", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  const first = await spot(page, SECTION, "button", "New project");
  const mark = full.locator("[data-insertion]");

  await grab(page, tile(page, "Button"), docs.x + docs.w - 4, docs.y + docs.h / 2);
  await expect(mark).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mark).toHaveCount(0);
  await page.mouse.up();

  await full.getByRole("button", { name: "Move", exact: true }).click();
  const drag = async () => {
    await page.mouse.move(docs.x + docs.w / 2, docs.y + docs.h / 2);
    await page.mouse.down();
    await page.mouse.move(first.x + 6, first.y + first.h / 2, { steps: 8 });
    await expect(mark).toBeVisible();
  };
  await drag();
  await page.keyboard.press("Escape");
  await expect(mark).toHaveCount(0);
  await page.mouse.up();
  await expect(full).toBeVisible();
  await page.waitForTimeout(500);
  expect(welcome()).toBe(original);

  await drag();
  await page.mouse.up();
  await expect(status(page)).toContainText("Moved the button", saved);
  await expect(review(page)).toHaveCount(0);
  expect(welcome().indexOf("Read the docs")).toBeLessThan(welcome().indexOf("New project"));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
});

test("what changes in several places says so on the line, and is shown before it's written", async ({ page }) => {
  const full = await openFull(page, "ProjectGrid");
  const root = '[data-pe-id*="ProjectGrid.tsx"][data-pe-id$=":ProjectGrid"]';
  const title = await spot(page, root, "h3");
  await grab(page, tile(page, "Badge"), title.x + 10, title.y + title.h - 2);
  await expect(full.locator("[data-insertion]")).toContainText(/in all \d+ places/);
  await page.mouse.up();
  await expect(review(page).getByRole("list", { name: "Review notes" })).toContainText(/shows in \d+ places/, saved);
  expect(fs.readFileSync(GRID, "utf8")).toBe(originalGrid);
  await review(page).getByRole("button", { name: "Discard" }).click();
});

test("a new button is the project's own Button when it has one", async ({ page }) => {
  fs.mkdirSync(path.dirname(OWN), { recursive: true });
  fs.writeFileSync(
    OWN,
    'import type { ReactNode } from "react";\n\nexport function Button({ children }: { children: ReactNode }) {\n  return <button type="button" className="rounded bg-emerald-700 px-3 py-2 text-white">{children}</button>;\n}\n',
  );
  await openFull(page, "Welcome");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await grab(page, tile(page, "Button"), docs.x + docs.w - 4, docs.y + docs.h / 2);
  await page.mouse.up();
  await expect(status(page)).toContainText("It's your own Button component", saved);
  expect(welcome()).toContain("<Button>New button</Button>");
  expect(welcome()).toContain('import { Button } from "./ui/Button";');
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
});

test("the whole page opens readable from the top, and scrolls on while something is dragged at its edge", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto("/?pointedit");
  await page.getByRole("button", { name: "Add element" }).click();
  await page.getByRole("tab", { name: "Page", exact: true }).click();
  const full = page.getByRole("region", { name: "App, full size" });
  const screen = full.locator("[data-screen]");
  await expect(screen).toBeVisible();
  const frame = (await full.boundingBox())!;
  // Bigger than the frame, whatever the page's height, so there's somewhere to scroll to.
  for (let i = 0; i < 4; i++) await full.getByRole("button", { name: "Zoom the preview in" }).click();
  const before = (await screen.boundingBox())!;
  expect(before.y + before.height).toBeGreaterThan(frame.y + frame.height);

  await grab(page, tile(page, "Button"), frame.x + frame.width / 2, frame.y + frame.height - 24);
  await expect.poll(async () => (await screen.boundingBox())!.y).toBeLessThan(before.y - 40);
  await page.keyboard.press("Escape");
  // The step it was on may still show.
  await page.waitForTimeout(100);
  const stopped = (await screen.boundingBox())!.y;
  await page.waitForTimeout(300);
  expect((await screen.boundingBox())!.y).toBeCloseTo(stopped, 0);
  await page.mouse.up();
});

/** On the page itself; the inspector has them too. */
const words = (page: Page) => page.locator("[data-screen]").getByRole("textbox", { name: "Text", exact: true });

test("a new element's words are there to type over as soon as it's added", async ({ page }) => {
  await openFull(page, "Welcome");
  const title = await spot(page, SECTION, "h2");
  await grab(page, tile(page, "Heading"), title.x + 40, title.y + 4);
  await page.mouse.up();
  await expect(words(page)).toHaveValue("New heading", saved);
  await expect(words(page)).toBeFocused();
  await page.keyboard.type("Your week");
  await page.keyboard.press("Enter");
  await expect.poll(welcome, saved).toMatch(/<h2[^>]*>Your week<\/h2>/);
  expect(welcome()).not.toContain("New heading");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toContain("New heading");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);

  // Left as they are, undo is for the element itself.
  await grab(page, tile(page, "Heading"), title.x + 40, title.y + 4);
  await page.mouse.up();
  await expect(words(page)).toBeFocused(saved);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
});

test("a new element that's looked at first can be given its words there", async ({ page }) => {
  const STATS = at("components/Stats.tsx");
  const before = fs.readFileSync(STATS, "utf8");
  try {
    await openFull(page, "StatCard");
    const card = (await page.locator("[data-screen]").boundingBox())!;
    await grab(page, tile(page, "Heading"), card.x + 40, card.y + card.height / 2 + 12);
    await page.mouse.up();
    const text = review(page).getByRole("textbox", { name: "Text" });
    await expect(text).toHaveValue("New heading", saved);
    await text.fill("Last 30 days");
    await expect(review(page)).toContainText("Last 30 days</h", saved);
    // Typed right before writing counts too.
    await text.fill("Last 7 days");
    await review(page).getByRole("button", { name: /^Write to/ }).click();
    await expect.poll(() => fs.readFileSync(STATS, "utf8"), saved).toContain(">Last 7 days</h");
    expect(fs.readFileSync(STATS, "utf8")).not.toContain("New heading");
  } finally {
    fs.writeFileSync(STATS, before);
  }
});

test("a page that missed a file's update gets it by itself, and nothing goes to the wrong place meanwhile", async ({ page }) => {
  let lost = 0;
  // Updates the page never hears of, as when one is sent while it's still loading.
  await page.routeWebSocket(/.*/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((message) => {
      if (lost === 0 && String(message).includes("Welcome.tsx")) lost++;
      else ws.send(message);
    });
  });
  await openFull(page, "Welcome");
  // Two lines more above everything, on disk only.
  const moved = original.replace(/^/, "// One\n// Two\n");
  fs.writeFileSync(WELCOME, moved);
  await expect.poll(() => lost, saved).toBe(1);
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await grab(page, tile(page, "Button"), docs.x + docs.w - 4, docs.y + docs.h / 2);
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/^\/\/ One\n\/\/ Two\n[\s\S]*Read the docs\s*<\/button>\s*<button[^>]*>\s*New button/);
});
