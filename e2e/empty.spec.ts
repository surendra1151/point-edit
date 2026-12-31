import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// A drop in a container's empty space stays where it's let go, in the layout.
const at = (file: string) => path.resolve(process.env.PE_TEST_APP!, "src", file);
const WELCOME = at("components/Welcome.tsx");
const FILES = [WELCOME].map((file) => ({ file, code: fs.readFileSync(file, "utf8") }));
const welcome = () => fs.readFileSync(WELCOME, "utf8");
const [original] = FILES.map((f) => f.code);

test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  for (const { file, code } of FILES) if (fs.readFileSync(file, "utf8") !== code) fs.writeFileSync(file, code);
});

const saved = { timeout: 15_000 };
const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const tile = (page: Page, name: string) => page.getByRole("button", { name: `${name}: drag it where it goes` });
const SECTION = "section:has(h2.text-3xl)";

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
async function grab(page: Page, from: Locator, x: number, y: number) {
  await from.scrollIntoViewIfNeeded();
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 8 });
}
const undo = async (page: Page) => {
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
};
/** Where the whole of Welcome shows, and a point in it by its share. */
const box = (page: Page) => page.evaluate((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return { w: r.width, h: r.height }; }, SECTION);
/** How far an element on the page is from the buttons above it, and from the section's inside. */
const measure = (page: Page, selector: string, text?: string) =>
  page.evaluate(
    ([section, selector, text]) => {
      const top = document.querySelector(section!)!;
      const el = Array.from(top.querySelectorAll(selector!)).find((e) => !text || e.textContent === text)!;
      const [o, r] = [top.getBoundingClientRect(), el.getBoundingClientRect()];
      const above = top.querySelector(".flex.gap-3")!.getBoundingClientRect();
      return { below: r.top - above.bottom, left: r.left - o.left - 32, right: o.right - 32 - r.right, width: r.width, height: o.height };
    },
    [SECTION, selector, text] as const,
  );
const mark = (page: Page) => page.locator("[data-insertion=loose]");
/** Drags to a point in the empty space, `across` and `below` the buttons in the page's pixels, and says what the preview shows. */
async function toEmpty(page: Page, from: Locator | { x: number; y: number }, across: number, below: number) {
  const b = await spot(page, SECTION, ".flex.gap-3");
  const s = (await page.locator("[data-screen]").boundingBox())!;
  const k = s.width / (await box(page)).w;
  const to = { x: s.x + across * s.width, y: b.y + b.h + below * k };
  if ("x" in from) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
  } else await grab(page, from, to.x, to.y);
  // The page may still be drawing the change before: the next move finds the place.
  await expect(async () => {
    await page.mouse.move(to.x + 1, to.y);
    await page.mouse.move(to.x, to.y);
    await expect(mark(page)).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  return { k, to };
}

test("a divider stays at the height it's let go", async ({ page }) => {
  await openFull(page, "Welcome");
  const height = (await box(page)).h;
  const { k, to } = await toEmpty(page, tile(page, "Divider"), 0.3, 150);
  await expect(mark(page)).toContainText(/1[45]\d px below|160 px below/);
  // As wide as its box, it has no side.
  await expect(mark(page)).not.toContainText("left");
  // What it shows is measured, and where it lands.
  await expect(page.locator("[data-insertion=loose][data-measured]")).toBeVisible();
  const shown = (await mark(page).boundingBox())!;
  expect(Math.abs(shown.y - to.y)).toBeLessThan(12 * k);
  await page.mouse.up();
  await expect(status(page)).toContainText("Added the Divider", saved);
  await expect.poll(welcome, saved).toMatch(/<hr[^>]*className="[^"]*\bmt-6 md:mt-(?:36|40|\[1[45]\dpx\])/);
  await expect(page.locator(`${SECTION} hr`)).toBeAttached(saved);
  await expect.poll(async () => Math.abs((await measure(page, "hr")).below - 150), saved).toBeLessThan(12);
  const m = await measure(page, "hr");
  expect(m.left).toBeLessThan(1);
  expect(m.right).toBeLessThan(1);
  // There was room for it, so nothing grew.
  expect(Math.abs(m.height - height)).toBeLessThan(1);
  await undo(page);
});

test("a button keeps to the left, the center or the right, and can be moved again", async ({ page }) => {
  await openFull(page, "Welcome");
  for (const [across, at, classes] of [
    [0.15, "left", /block w-fit/],
    [0.5, "center", /mx-auto w-fit/],
    [0.87, "right", /ml-auto w-fit/],
  ] as const) {
    await toEmpty(page, tile(page, "Button"), across, 120);
    await expect(page.locator(`[data-loose=${at}]`)).toBeAttached();
    await expect(page.locator("[data-side-guide]")).toBeVisible();
    await expect(page.locator("[data-insertion=loose][data-measured]")).toBeVisible();
    const shown = (await mark(page).boundingBox())!;
    await page.mouse.up();
    await expect.poll(welcome, saved).toMatch(classes);
    await expect(page.locator(`${SECTION} button`)).toHaveCount(3, saved);
    // It lands where it was shown.
    await expect.poll(async () => { const b = await spot(page, SECTION, "button", "New button"); return Math.max(Math.abs(b.x - shown.x), Math.abs(b.y - shown.y), Math.abs(b.w - shown.width)); }, saved).toBeLessThan(2);
    const m = await measure(page, "button", "New button");
    if (at === "left") expect(m.left).toBeLessThan(1);
    if (at === "right") expect(m.right).toBeLessThan(1);
    if (at === "center") expect(Math.abs(m.left - m.right)).toBeLessThan(2);
    if (at === "right") break;
    await undo(page);
    await expect(page.locator(`${SECTION} button`)).toHaveCount(2, saved);
  }
  // Moved to another height and side, it has only the new ones.
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Move", exact: true }).click();
  let b = await spot(page, SECTION, "button", "New button");
  await toEmpty(page, { x: b.x + b.w / 2, y: b.y + b.h / 2 }, 0.5, 220);
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/mx-auto/);
  expect(welcome()).not.toMatch(/ml-auto/);
  expect(welcome().match(/md:mt-/g)).toHaveLength(1);
  await expect.poll(async () => Math.abs((await measure(page, "button", "New button")).below - 200), saved).toBeLessThan(14);
  // Next to the others it's one of them.
  await page.waitForTimeout(1000);
  b = await spot(page, SECTION, "button", "New button");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2);
  await page.mouse.down();
  await page.mouse.move(docs.x + docs.w - 4, docs.y + docs.h / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(welcome, saved).not.toMatch(/mx-auto|md:mt-/);
  await expect.poll(async () => Math.abs((await measure(page, "button", "New button")).below), saved).toBeLessThan(80);
});

test("a button stays as far across as it's let go, also next to others in a row", async ({ page }) => {
  await openFull(page, "Welcome");
  const lands = async () => {
    await expect(page.locator("[data-insertion=loose][data-measured]")).toBeVisible();
    const shown = (await mark(page).boundingBox())!;
    await page.mouse.up();
    await expect(page.locator(`${SECTION} button`)).toHaveCount(3, saved);
    await expect.poll(async () => { const b = await spot(page, SECTION, "button", "New button"); return Math.max(Math.abs(b.x - shown.x), Math.abs(b.y - shown.y)); }, saved).toBeLessThan(2);
    return shown;
  };
  for (const [across, side, classes] of [
    [0.33, "left", /mt-\S+ md:ml-\S+ w-fit/],
    [0.7, "right", /ml-auto md:mr-\S+ w-fit/],
  ] as const) {
    const { to, k } = await toEmpty(page, tile(page, "Button"), across, 120);
    await expect(page.locator("[data-loose=exact]")).toBeAttached();
    await expect(page.locator(`[data-distance=${side}]`)).toHaveText(/^\d+$/);
    await expect(mark(page)).toContainText(`px from the ${side}`);
    const shown = await lands();
    // Under the pointer, give or take a step.
    expect(Math.abs(shown.x + shown.width / 2 - to.x)).toBeLessThan(14 * k);
    expect(welcome()).toMatch(classes);
    await undo(page);
    await expect(page.locator(`${SECTION} button`)).toHaveCount(2, saved);
    await page.waitForTimeout(600);
  }
  const row = await spot(page, SECTION, ".flex.gap-3");
  await grab(page, tile(page, "Button"), row.x + row.w * 0.7, row.y + row.h / 2);
  await expect(mark(page)).toContainText("px from the last one");
  await lands();
  expect(welcome()).toMatch(/\b(?:md:)?ml-\S+ w-fit/);
  await undo(page);
  await expect(page.locator(`${SECTION} button`)).toHaveCount(2, saved);
  // What's far from the side on a large screen starts at it on a phone, so it stays in its box.
  await page.waitForTimeout(600);
  await toEmpty(page, tile(page, "Button"), 0.42, 120);
  await lands();
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(async () => (await measure(page, "button", "New button")).left, saved).toBeLessThan(1);
  expect((await measure(page, "button", "New button")).right).toBeGreaterThan(0);
});

test("at the far end of a row a part goes to that side", async ({ page }) => {
  await openFull(page, "Welcome");
  const row = await spot(page, SECTION, ".flex.gap-3");
  await grab(page, tile(page, "Button"), row.x + row.w * 0.88, row.y + row.h / 2);
  await expect(page.locator("[data-loose=right]")).toBeAttached();
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/ml-auto/);
  await expect(page.locator(`${SECTION} button`)).toHaveCount(3, saved);
  await expect.poll(async () => (await measure(page, "button", "New button")).right, saved).toBeLessThan(1);
  await undo(page);
});

test("close to a part it just follows, Alt is exact, and a phone gets a small distance", async ({ page }) => {
  await openFull(page, "Welcome");
  await toEmpty(page, tile(page, "Button"), 0.15, 140);
  // Up close it's the line again.
  const b = await spot(page, SECTION, ".flex.gap-3");
  await page.mouse.move(b.x + 40, b.y + b.h + 5, { steps: 4 });
  await expect(mark(page)).toHaveCount(0);
  await expect(page.locator("[data-insertion]")).toBeVisible();
  // Alt puts it exactly there, out of the layout.
  await page.keyboard.down("Alt");
  await page.mouse.move(b.x + 60, b.y + b.h + 90, { steps: 4 });
  await expect(page.locator("[data-insertion=free]")).toBeVisible();
  await page.keyboard.up("Alt");
  await page.mouse.move(b.x + 60, b.y + b.h + 100, { steps: 4 });
  await expect(mark(page)).toBeVisible();
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/mt-6 md:mt-/);
  await expect(page.locator(`${SECTION} button`)).toHaveCount(3, saved);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(async () => (await measure(page, "button", "New button")).below, saved).toBeCloseTo(24, 0);
});

test("a component goes in empty space too, and can be moved there again", async ({ page }) => {
  await openFull(page, "Welcome");
  await toEmpty(page, page.getByRole("button", { name: /^Topbar: drag/ }), 0.5, 150);
  await page.mouse.up();
  await page.getByRole("button", { name: "Add a copy" }).click();
  await expect(status(page)).toContainText("Added Topbar after row", saved);
  await expect.poll(welcome, saved).toMatch(/<div className="mt-(?:\d+|6 md:mt-(?:\d+|\[\d+px\]))">\s*<Topbar \/>\s*<\/div>/);
  const first = /<div className="([^"]*)">\s*<Topbar/.exec(welcome())![1];
  const held = `div:has(> header, > [data-pe-id*="Topbar.tsx:"]):not([data-pe-id*="Topbar.tsx"])`;
  await expect(page.locator(`${SECTION} ${held}`)).toHaveCount(1, saved);
  await page.waitForTimeout(1200);
  // Picked in the Layers, so the drag is of the whole component and not of something in it.
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const layers = page.getByRole("tree", { name: "Layers of what's open" }).getByRole("treeitem");
  await expect(layers.first()).toHaveAttribute("aria-label", "Welcome", saved);
  await layers.and(page.locator('[aria-label="Topbar"]')).click();
  await page.getByRole("button", { name: "Move", exact: true }).click();
  const b = await spot(page, SECTION, held);
  await page.mouse.move(b.x + b.w / 2, b.y + 12);
  await page.mouse.down();
  // Up a little, the same box gets another distance.
  await page.mouse.move(b.x + b.w / 2, b.y - 26, { steps: 8 });
  await expect(mark(page)).toBeVisible();
  await page.mouse.up();
  await expect.poll(() => /<div className="([^"]*)">\s*<Topbar/.exec(welcome())?.[1], saved).not.toBe(first);
  expect(welcome().match(/<Topbar \/>/g)).toHaveLength(1);
  expect(welcome()).toMatch(/<div className="(?:mt-\d+|mt-6 md:mt-(?:\d+|\[\d+px\]))">\s*<Topbar \/>\s*<\/div>/);
});

test("a flex column and right to left work the same", async ({ page }) => {
  const code = original.replace('"rounded-2xl bg-white p-8', '"flex flex-col rounded-2xl bg-white p-8');
  await page.goto("/?pointedit");
  await expect(page.locator(SECTION).first()).toBeAttached(saved);
  fs.writeFileSync(WELCOME, code);
  await expect(page.locator(`${SECTION}.flex-col`)).toBeAttached(saved);
  const full = await openFull(page, "Welcome");
  await expect(full).toBeVisible();
  await page.evaluate(() => (document.documentElement.dir = "rtl"));
  await page.waitForTimeout(1200);
  // The far side is the left one here.
  await toEmpty(page, tile(page, "Button"), 0.13, 110);
  await expect(page.locator("[data-loose=left]")).toBeAttached();
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/self-end/);
  expect(welcome()).not.toMatch(/ml-auto|w-fit/);
  await expect(page.locator(`${SECTION} button`)).toHaveCount(3, saved);
  await expect.poll(async () => (await measure(page, "button", "New button")).left, saved).toBeLessThan(1);
  await expect.poll(async () => Math.abs((await measure(page, "button", "New button")).below - 90), saved).toBeLessThan(12);
});
