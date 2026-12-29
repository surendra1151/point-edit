import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// These write real files at once; they're put back afterwards.
const WELCOME = path.resolve(process.env.PE_TEST_APP!, "src/components/Welcome.tsx");
const original = fs.readFileSync(WELCOME, "utf8");
const welcome = () => fs.readFileSync(WELCOME, "utf8");
const saved = { timeout: 15_000 };

test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  if (welcome() !== original) fs.writeFileSync(WELCOME, original);
});

const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const tree = (page: Page) => page.getByRole("tree", { name: "Layers of what's open" });
const layer = (page: Page, name: string | RegExp) => tree(page).getByRole("treeitem", { name }).first();
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Layout" });
const undo = async (page: Page) => {
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
  // The layers follow the page a moment later. Until then their rows are in the old order.
  await expect(tree(page).getByRole("treeitem").nth(1)).toHaveAttribute("aria-label", /^h2/, saved);
};

async function openLayers(page: Page) {
  await page.goto("/?pointedit");
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await page.getByRole("treeitem", { name: "Welcome", exact: true }).first().getByRole("button", { name: "Select Welcome" }).click();
  const full = page.getByRole("region", { name: "Welcome, full size" });
  await expect(full.locator("[data-screen]")).toBeVisible();
  await expect(layer(page, /^h2/)).toBeVisible();
  return full;
}
async function dragLayer(page: Page, from: Locator, to: Locator, part: number) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * part, { steps: 6 });
}
const before = (a: string, b: string) => welcome().indexOf(a) < welcome().indexOf(b);

test("a layer is dragged to a new place in the tree, and nowhere it can't be", async ({ page }) => {
  await openLayers(page);
  await dragLayer(page, layer(page, /Read the docs/), layer(page, /^h2/), 0.1);
  await expect(tree(page).locator("[data-place=before]")).toBeVisible();
  await page.mouse.up();
  await expect.poll(() => before("Read the docs", "<h2"), saved).toBe(true);
  await expect(status(page)).toContainText("Moved the button");
  await undo(page);

  // Not inside a paragraph: it isn't offered, and Escape gives up without closing anything.
  await dragLayer(page, layer(page, /^h2/), layer(page, /New project/), 0.4);
  await expect(tree(page).locator("[data-place]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(tree(page).locator("[data-place]")).toHaveCount(0);
  await page.mouse.up();
  await expect(tree(page)).toBeVisible();
  expect(welcome()).toBe(original);
});

test("two parts picked together are grouped, named, taken apart and undone", async ({ page }) => {
  await openLayers(page);
  await layer(page, /^h2/).click();
  await layer(page, /^p /).click({ modifiers: ["Shift"] });
  await expect(toolbar(page)).toContainText("2 selected");
  await page.locator("body").press("ControlOrMeta+g");
  await expect(status(page)).toContainText("Grouped 2 parts", saved);
  const grouped = welcome();
  expect(grouped).toMatch(/<div[^>]*>\s*<h2[\s\S]*<\/h2>\s*\{\/\*[^\n]*\s*<p[\s\S]*?<\/p>\s*<\/div>/);

  // The new group is what's selected now.
  const group = tree(page).locator('[aria-selected="true"]');
  await expect(group).toHaveCount(1);
  await expect(group).toHaveAttribute("aria-label", /^div/);
  await group.press("F2");
  await page.getByRole("textbox", { name: "Layer name" }).fill("Intro");
  await page.keyboard.press("Enter");
  await expect.poll(welcome, saved).toContain('data-layer="Intro"');
  await expect(layer(page, /^Intro/)).toBeVisible();

  await layer(page, /^Intro/).click();
  await page.locator("body").press("ControlOrMeta+Shift+g");
  await expect.poll(welcome, saved).toBe(original);
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toContain("Intro");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(grouped);
  await undo(page);
});

test("several are picked on the picture with Shift, moved together, and deleted after one warning", async ({ page }) => {
  const full = await openLayers(page);
  const screen = full.locator("[data-screen]");
  await layer(page, /New project/).click();
  const point = await page.evaluate(() => {
    const top = [...document.querySelectorAll("section")].find((e) => e.querySelector(":scope > h2.text-3xl"))!.getBoundingClientRect();
    const docs = [...document.querySelectorAll("section button")].find((b) => b.textContent === "Read the docs")!.getBoundingClientRect();
    return { x: (docs.left + docs.width / 2 - top.left) / top.width, y: (docs.top + docs.height / 2 - top.top) / top.height };
  });
  const s = (await screen.boundingBox())!;
  await page.keyboard.down("Shift");
  await page.mouse.click(s.x + point.x * s.width, s.y + point.y * s.height);
  await page.keyboard.up("Shift");
  await expect(toolbar(page)).toContainText("2 selected");
  await expect(full.locator("[data-marker=also]")).toHaveCount(1);

  await dragLayer(page, layer(page, /New project/), layer(page, /^h2/), 0.1);
  await page.mouse.up();
  await expect(status(page)).toContainText("Moved 2 parts", saved);
  expect(before("New project", "Read the docs") && before("Read the docs", "<h2")).toBe(true);
  await undo(page);

  await layer(page, /New project/).click();
  await layer(page, /Read the docs/).click({ modifiers: ["Shift"] });
  await page.locator("body").press("Delete");
  const warning = page.getByRole("alertdialog", { name: "Delete 2 parts?" });
  await expect(warning).toContainText("can't be undone", saved);
  expect(welcome()).toBe(original);
  await warning.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(status(page)).toContainText("Deleted 2 parts", saved);
  await expect.poll(() => /New project|Read the docs/.test(welcome()), saved).toBe(false);
  await undo(page);
});

test("a locked layer can't be picked or deleted on the canvas, also after a reload", async ({ page }) => {
  await openLayers(page);
  await layer(page, /^h2/).hover();
  await layer(page, /^h2/).getByRole("button", { name: /^Lock/ }).click();
  await layer(page, /^h2/).click();
  await expect(toolbar(page).getByRole("button", { name: "Delete" })).toHaveCount(0);
  await page.locator("body").press("Delete");
  await expect(status(page)).toContainText("Unlock it in Layers");
  await openLayers(page);
  await expect(layer(page, /^h2/).getByRole("button", { name: /^Unlock/ })).toBeVisible();
  await layer(page, /^h2/).getByRole("button", { name: /^Unlock/ }).click();
  await layer(page, /^h2/).click();
  await expect(toolbar(page).getByRole("button", { name: "Delete" })).toBeVisible();
  expect(welcome()).toBe(original);
});

test("a row is dropped in empty, shows on the canvas, and takes what's dropped into it", async ({ page }) => {
  await page.goto("/?pointedit");
  await page.getByRole("button", { name: "Add element" }).click();
  await page.getByRole("treeitem", { name: "Welcome", exact: true }).first().getByRole("button", { name: "Select Welcome" }).click();
  const full = page.getByRole("region", { name: "Welcome, full size" });
  const s = (await full.locator("[data-screen]").boundingBox())!;
  const drop = async (name: string, x: number, y: number) => {
    const b = (await page.getByRole("button", { name: `${name}: drag it where it goes` }).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 6 });
    await page.mouse.up();
  };
  await drop("Row", s.x + s.width / 2, s.y + s.height - 3);
  await expect(status(page)).toContainText("Added the Row", saved);
  await expect.poll(welcome, saved).toContain("flex min-h-16 flex-wrap items-center gap-4");
  const empty = full.locator("[data-marker=empty]");
  await expect(empty).toBeVisible(saved);
  for (const name of ["Button", "Badge"]) {
    const box = await page.evaluate(() => {
      const top = [...document.querySelectorAll("section")].find((e) => e.querySelector(":scope > h2.text-3xl"))!.getBoundingClientRect();
      const row = document.querySelector("section div.min-h-16.flex-wrap")!;
      const r = (row.lastElementChild ?? row).getBoundingClientRect();
      return { x: ((row.children.length ? r.right + 6 : r.left + r.width / 2) - top.left) / top.width, y: (r.top + r.height / 2 - top.top) / top.height };
    });
    const now = (await full.locator("[data-screen]").boundingBox())!;
    await drop(name, now.x + box.x * now.width, now.y + box.y * now.height);
    await expect(status(page)).toContainText(`Added the ${name}`, saved);
    await expect(page.locator("section div.min-h-16.flex-wrap > *").nth(name === "Button" ? 0 : 1)).toBeAttached(saved);
  }
  await expect(empty).toHaveCount(0);
  expect(welcome()).toMatch(/gap-4">\s*<button[\s\S]*?<\/button>\s*<span[\s\S]*?<\/span>\s*<\/div>/);
});
