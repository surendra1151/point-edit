import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// What shows while something is dragged: the box model, the space it takes and the places that can't take it.
const at = (file: string) => path.resolve(process.env.PE_TEST_APP!, "src", file);
const WELCOME = at("components/Welcome.tsx");
const GRID = at("components/ProjectGrid.tsx");
const FILES = [WELCOME, GRID].map((file) => ({ file, code: fs.readFileSync(file, "utf8") }));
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
const LIST = "Things to do";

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
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 8 });
}
/** Other code for Welcome, once the page has it. */
async function withCode(page: Page, code: string, shows: string) {
  await page.goto("/?pointedit");
  await expect(page.locator(SECTION).first()).toBeAttached(saved);
  fs.writeFileSync(WELCOME, code);
  await expect(page.locator(`${SECTION} ${shows}`).first()).toBeAttached(saved);
}
/** The page as it is, for knowing that measuring left nothing behind. */
const html = (page: Page) => page.evaluate((s) => document.querySelector(s)!.outerHTML, SECTION);

test("a drag shows the box it goes in, and the space it will take", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  const p = await spot(page, SECTION, "p");
  const before = await html(page);
  await grab(page, tile(page, "Button"), p.x + p.w / 2, p.y + p.h - 2);
  const numbers = full.locator("[data-box-numbers]");
  await expect(numbers).toContainText(/In section \d+ × \d+ · padding \d+/);
  await expect(numbers).toContainText(/Next to p \d+ × \d+ · margin 8 0 0 0/);
  await expect(full.locator("[data-band=padding]")).toHaveCount(4);
  const ghost = full.locator("[data-ghost]");
  await expect(ghost).toHaveAttribute("data-ghost", "ok");
  const box = (await ghost.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(p.y + p.h - 1);
  expect(box.y).toBeLessThan(p.y + p.h + 30);
  // Among the buttons there's a gap, and the space is as wide as a button.
  const b = await spot(page, SECTION, "button", "Read the docs");
  await page.mouse.move(b.x + b.w - 4, b.y + b.h / 2, { steps: 4 });
  await expect(numbers).toContainText(/In div .* gap 12/);
  await expect(full.locator("[data-band=gap]")).toHaveCount(1);
  await expect.poll(async () => (await ghost.boundingBox())?.x ?? 0).toBeGreaterThan(b.x + b.w);
  expect(await html(page)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(numbers).toHaveCount(0);
  await expect(ghost).toHaveCount(0);
  await page.mouse.up();
  expect(welcome()).toBe(original);
});

test("what doesn't fit is orange before it's dropped", async ({ page }) => {
  // Room for its buttons only.
  await withCode(page, original.replace('"mt-6 flex gap-3"', '"mt-6 flex h-10 w-64 gap-3 overflow-hidden whitespace-nowrap"'), ".w-64");
  const full = await openFull(page, "Welcome");
  const b = await spot(page, SECTION, "button", "Read the docs");
  await grab(page, tile(page, "Button"), b.x + b.w - 8, b.y + b.h / 2);
  await expect(full.locator("[data-ghost=bad]")).toBeVisible();
  await expect(full.locator("[data-box-numbers]")).toContainText(/would (?:be cut off|stick out|overlap)/);
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("a list is shaded for a button; there it says why, and a drop does nothing", async ({ page }) => {
  await withCode(page, original.replace("</section>", `  <ul className="mt-6 space-y-6 py-4">\n        <li>${LIST}</li>\n        <li>Another thing</li>\n      </ul>\n    </section>`), "li");
  const now = welcome();
  const full = await openFull(page, "Welcome");
  const h = await spot(page, SECTION, "h2");
  const li = await spot(page, SECTION, "li", LIST);
  await grab(page, tile(page, "Button"), h.x + 60, h.y + h.h - 3);
  await expect(full.locator("[data-blocked]")).toHaveAttribute("data-blocked", "1");
  await expect(full.locator("[data-refused]")).toHaveCount(0);
  await page.mouse.move(li.x + li.w / 2, li.y + li.h - 3, { steps: 4 });
  const mark = full.locator("[data-refused]");
  await expect(mark).toContainText("A list holds only list items");
  await expect(full.locator("[data-ghost]")).toHaveCount(0);
  await page.mouse.up();
  await expect(status(page)).toContainText("A list holds only list items. Try another place.");
  await page.waitForTimeout(500);
  expect(welcome()).toBe(now);
});

test("a part that uses its list's data can't leave it, and says so before it's dropped", async ({ page }) => {
  const full = await openFull(page, "ProjectGrid");
  const root = '[data-pe-id*="ProjectGrid.tsx"][data-pe-id$=":ProjectGrid"]';
  await full.getByRole("button", { name: "Move", exact: true }).click();
  const title = await spot(page, root, "h3");
  const heading = await spot(page, root, "h2");
  await page.mouse.move(title.x + 12, title.y + title.h / 2);
  await page.mouse.down();
  await page.mouse.move(title.x + 30, title.y + title.h / 2, { steps: 4 });
  await expect(full.locator("[data-blocked]")).toBeVisible();
  await page.mouse.move(heading.x + 40, heading.y + 3, { steps: 6 });
  await expect(full.locator("[data-refused]")).toContainText(/It uses \w+.*exist there/);
  await page.mouse.up();
  await expect(status(page)).toContainText("Try another place.");
  expect(fs.readFileSync(GRID, "utf8")).toBe(FILES[1].code);
});

test("on a phone's screen, and right to left, the guides are where the page is", async ({ page }) => {
  await page.goto("/?pointedit");
  await page.getByRole("button", { name: "Open the whole page" }).click();
  await page.getByRole("button", { name: "Phone", exact: true }).click();
  await expect(page.getByText("390 px · edits apply to all sizes")).toBeVisible(saved);
  await page.getByRole("button", { name: "Add element" }).click();
  const frame = page.frameLocator("iframe[data-pe-frame]");
  const buttons = frame.locator(SECTION).locator("button");
  await expect(buttons.nth(1)).toBeVisible();
  const where = () => buttons.nth(1).evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left / innerWidth, y: r.top, w: r.width / innerWidth, h: r.height }; });
  for (const dir of ["ltr", "rtl"]) {
    await frame.locator("html").evaluate((e, dir) => ((e as HTMLElement).dir = dir), dir);
    // The view is drawn again once the page has changed.
    await page.waitForTimeout(1200);
    const r = await where();
    const s = (await page.locator("[data-screen]").boundingBox())!;
    const scale = s.width / 390;
    // The far end of the last button, whichever side that is.
    const end = dir === "ltr" ? r.x + r.w - 0.015 : r.x + 0.015;
    await grab(page, tile(page, "Badge"), s.x + end * s.width, s.y + (r.y + r.h / 2) * scale);
    await expect(page.locator("[data-box-numbers]")).toContainText(/gap 12/);
    const band = (await page.locator("[data-band=gap]").first().boundingBox())!;
    const button = { left: s.x + r.x * s.width, right: s.x + (r.x + r.w) * s.width };
    // The gap is on the side of the other button, 12 wide on the page.
    expect(Math.abs(dir === "ltr" ? band.x + band.width - button.left : band.x - button.right)).toBeLessThan(2);
    expect(band.width / scale).toBeCloseTo(12, 0);
    await expect(page.locator("[data-ghost]")).toBeVisible();
    // The row is full: the buttons will make room, so it doesn't stick out.
    const ghost = (await page.locator("[data-ghost]").boundingBox())!;
    const row = await buttons.nth(1).evaluate((e) => { const r = e.parentElement!.getBoundingClientRect(); return { x: r.left / innerWidth, w: r.width / innerWidth }; });
    expect(ghost.x).toBeGreaterThan(s.x + row.x * s.width - 3);
    expect(ghost.x + ghost.width).toBeLessThan(s.x + (row.x + row.w) * s.width + 3);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  }
  expect(welcome()).toBe(original);
});

test("a locked area is shaded, and takes nothing", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  const layers = page.getByRole("button", { name: "Layers", exact: true });
  await layers.click();
  const row = page.getByRole("treeitem", { name: /^div/ }).first();
  await row.hover();
  await row.getByRole("button", { name: /^Lock/ }).click();
  await page.getByRole("button", { name: "Add element" }).click();
  const b = await spot(page, SECTION, "button", "Read the docs");
  await grab(page, tile(page, "Button"), b.x + b.w - 4, b.y + b.h / 2);
  await expect(full.locator("[data-blocked]")).toBeVisible();
  await expect(full.locator("[data-refused]")).toContainText(/locked/i);
  await page.mouse.up();
  await page.waitForTimeout(500);
  expect(welcome()).toBe(original);
});

test("a draft has the same guides", async ({ page }) => {
  const name = `E2eGuides${Date.now() % 100000}`;
  await page.goto("/?pointedit");
  const post = (body: object) =>
    page.evaluate(async (body) => {
      const r = await fetch("/__point-edit/compose", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return r.json();
    }, body);
  const { draft } = (await post({ action: "blank", name })) as { draft: { id: string } };
  try {
    for (const kind of ["heading", "list"]) await post({ action: "element", element: { kind, className: "text-2xl" }, target: { draftId: draft.id }, position: "inside-end" });
    await page.reload();
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    const full = page.getByRole("region", { name: `Draft ${name}, full size` });
    const heading = full.locator("[data-frame] h2").first();
    await expect(heading).toBeVisible();
    await page.getByRole("button", { name: "Add element" }).click();
    const h = (await heading.boundingBox())!;
    await grab(page, tile(page, "Button"), h.x + h.width / 2, h.y + h.height - 2);
    await expect(full.locator("[data-box-numbers]")).toContainText(/Next to h2 \d+ × \d+/);
    await expect(full.locator("[data-ghost]")).toBeVisible();
    await expect(full.locator("[data-blocked]")).toBeVisible();
    const li = (await full.locator("[data-frame] li").first().boundingBox())!;
    await page.mouse.move(li.x + li.width / 2, li.y + li.height / 2, { steps: 4 });
    await expect(full.locator("[data-refused]")).toContainText("A list holds only list items");
    await page.keyboard.press("Escape");
    await page.mouse.up();
  } finally {
    await post({ action: "discard", draftId: draft.id });
  }
});
