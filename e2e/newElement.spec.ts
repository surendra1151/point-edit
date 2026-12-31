import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// One element designed by itself, as a draft, then put on the page.
const file = (name: string) => path.resolve(process.env.PE_TEST_APP!, `src/components/${name}.tsx`);
const WELCOME = file("Welcome");
const SETTINGS = file("Settings");
const APP = path.resolve(process.env.PE_TEST_APP!, "src/App.tsx");
const original = new Map([WELCOME, SETTINGS, APP].map((f) => [f, fs.readFileSync(f, "utf8")]));
const MADE = ["GetADemoButton", "DemoButton", "NewTabs"];
const read = (f: string) => fs.readFileSync(f, "utf8");
const saved = { timeout: 15_000 };

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });
test.afterEach(async ({ request }) => {
  for (const [f, text] of original) if (read(f) !== text) fs.writeFileSync(f, text);
  const made = MADE.map(file).filter((f) => fs.existsSync(f));
  if (made.length) await new Promise((r) => setTimeout(r, 300));
  for (const f of made) fs.rmSync(f);
  const { drafts } = (await (await request.post("/__point-edit/compose", { data: { action: "list" } })).json()) as { drafts: { id: string; element?: string }[] };
  for (const d of drafts) if (d.element) await request.post("/__point-edit/compose", { data: { action: "discard", draftId: d.id } });
});

const dock = (page: Page) => page.getByRole("dialog", { name: "Point and Edit inspector" });
const draft = (page: Page, name = "New button") => page.getByRole("region", { name: `Draft ${name}, full size` });
const picture = (page: Page) => page.locator("[data-screen]");
const menu = (page: Page) => page.getByRole("dialog", { name: "New element" });

async function open(page: Page) {
  await page.goto("/?pointedit");
  await expect(picture(page)).toBeVisible(saved);
}
async function newElement(page: Page) {
  if (!(await page.getByRole("button", { name: "New element" }).isVisible())) await page.getByRole("button", { name: "Add element", exact: true }).click();
  await page.getByRole("button", { name: "New element" }).click();
  await expect(menu(page)).toBeVisible();
}
/** Where a part of the app shows in the page being edited. */
async function shown(page: Page, text: string, tag = "button") {
  const r = await page.evaluate(
    ([text, tag]) => {
      const top = document.querySelector("#root > *")!.getBoundingClientRect();
      const r = [...document.querySelectorAll(`#root ${tag}`)].find((b) => b.textContent === text)!.getBoundingClientRect();
      return { x: (r.left - top.left) / top.width, y: (r.top - top.top) / top.height, w: r.width / top.width, h: r.height / top.height };
    },
    [text, tag],
  );
  const s = (await picture(page).boundingBox())!;
  return { x: s.x + r.x * s.width, y: s.y + r.y * s.height, w: r.w * s.width, h: r.h * s.height };
}

test("a new button is designed as a draft, kept, and then clicked into place", async ({ page }) => {
  await open(page);
  await newElement(page);
  await menu(page).getByRole("option", { name: "Button" }).click();
  await expect(draft(page)).toBeVisible(saved);
  // Its words are there to be typed over.
  const words = draft(page).getByRole("textbox", { name: "Text", exact: true });
  await expect(words).toBeFocused(saved);
  await page.keyboard.type("Get a demo");
  await page.keyboard.press("Enter");
  await expect(draft(page).getByRole("button", { name: "Get a demo" })).toBeVisible(saved);
  await expect(dock(page)).toContainText("Button");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/n1.png` });
  // Nothing of it is in the app.
  for (const [f, text] of original) expect(read(f)).toBe(text);
  expect(fs.existsSync(file("NewButton"))).toBe(false);

  await draft(page).getByRole("button", { name: "Keep as draft" }).click();
  const card = page.getByRole("article", { name: "Draft New button" });
  await expect(card).toBeVisible();
  await expect(page.getByRole("tab", { name: "Elements", exact: true })).toHaveAttribute("aria-selected", "true");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/n2.png` });
  await page.getByRole("tab", { name: "Components", exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("tab", { name: "Elements", exact: true }).click();

  // It comes along with the pointer to the page.
  await card.getByRole("button", { name: "Add to…" }).click();
  await expect(picture(page)).toBeVisible(saved);
  await expect(page.getByRole("status").filter({ hasText: "Click where new button goes" })).toBeVisible();
  const by = await shown(page, "Read the docs");
  await page.mouse.move(by.x + by.w - 3, by.y + by.h / 2, { steps: 5 });
  await expect(page.locator("[data-insertion]")).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/n3.png` });
  await page.mouse.click(by.x + by.w - 3, by.y + by.h / 2);
  await expect.poll(() => read(WELCOME), saved).toMatch(/Read the docs\s*<\/button>\s*<button [^>]*>\s*Get a demo\s*<\/button>/);
  expect(read(WELCOME)).not.toContain("NewButton");
  expect(fs.existsSync(file("NewButton"))).toBe(false);
  await expect(dock(page)).toContainText("Get a demo", saved);

  // The draft is still there, and one undo takes the button off the page.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => read(WELCOME), saved).toBe(original.get(WELCOME));
  await page.getByRole("tab", { name: "Elements", exact: true }).click();
  await expect(card).toBeVisible();
});

test("Escape while placing keeps the draft, and nothing is written", async ({ page }) => {
  await open(page);
  await newElement(page);
  await menu(page).getByRole("option", { name: "Badge" }).click();
  await expect(draft(page, "New badge")).toBeVisible(saved);
  await draft(page, "New badge").getByRole("button", { name: "Add to…" }).click();
  await expect(picture(page)).toBeVisible(saved);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("status").filter({ hasText: "stays a draft" })).toBeVisible();
  for (const [f, text] of original) expect(read(f)).toBe(text);
});

test("a new element starts from the one that's selected", async ({ page }) => {
  await open(page);
  const from = await shown(page, "New project");
  await page.mouse.click(from.x + from.w / 2, from.y + from.h / 2);
  await expect(dock(page)).toContainText("New project");
  await newElement(page);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/n4.png` });
  await menu(page).getByRole("option", { name: "Like button “New project”" }).click();
  await expect(draft(page).getByRole("button", { name: "New project" })).toBeVisible(saved);
});

test("the command bar adds an element where it's told, or makes a draft of it", async ({ page }) => {
  await open(page);
  const bar = page.getByRole("combobox", { name: "Command bar" });
  await bar.fill("add a Cancel button next to Save changes");
  await page.keyboard.press("Enter");
  await expect.poll(() => read(SETTINGS), saved).toMatch(/Save changes\s*<\/button>\s*<button [^>]*>\s*Cancel\s*<\/button>/);
  await expect.poll(() => page.evaluate(() => {
    const [a, b] = ["Save changes", "Cancel"].map((t) => [...document.querySelectorAll("#root button")].find((e) => e.textContent?.trim() === t)?.getBoundingClientRect());
    return a && b ? b.left >= a.right && Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 2 : false;
  }), saved).toBe(true);

  // No place, and nothing selected: it's designed first.
  await expect(dock(page)).toContainText("Cancel", saved);
  // It's further down the page, so the page moves there.
  await expect.poll(async () => { const at = await shown(page, "Cancel"); return at.y > 110 && at.y < 760; }, saved).toBe(true);
  await page.reload();
  await expect(picture(page)).toBeVisible(saved);
  await bar.fill("add a button that says “Talk to us”");
  await page.keyboard.press("Enter");
  await expect(draft(page).getByRole("button", { name: "Talk to us" })).toBeVisible(saved);
  // A place that isn't there: a draft too, and it says so.
  await draft(page).getByRole("button", { name: "Keep as draft" }).click();
  await bar.fill("add a badge below Nonsense");
  await page.keyboard.press("Enter");
  await expect(draft(page, "New badge")).toBeVisible(saved);
  await expect(page.getByRole("status").filter({ hasText: "There's no “Nonsense” on this page" })).toBeVisible();
});

test("with a Button of the project's own, the draft uses it and changes stay in the draft", async ({ page }) => {
  const ui = path.resolve(process.env.PE_TEST_APP!, "src/ui");
  const own = 'import type { ReactNode } from "react";\n\nexport default function Button({ children }: { children: ReactNode }) {\n  return <button type="button" className="rounded-lg bg-slate-900 px-4 py-2 text-white">{children}</button>;\n}\n';
  fs.mkdirSync(ui, { recursive: true });
  fs.writeFileSync(path.join(ui, "Button.tsx"), own);
  fs.writeFileSync(path.join(ui, "Uses.tsx"), 'import Button from "./Button";\n\nexport default function Uses() {\n  return <Button>Go</Button>;\n}\n');
  try {
    await open(page);
    await newElement(page);
    await menu(page).getByRole("option", { name: "Button" }).click();
    await expect(draft(page).getByRole("textbox", { name: "Text", exact: true })).toBeFocused(saved);
    await page.keyboard.type("Book a call");
    await page.keyboard.press("Enter");
    await expect(draft(page).getByRole("button", { name: "Book a call" })).toBeVisible(saved);
    expect(read(path.join(ui, "Button.tsx"))).toBe(own);
    await draft(page).getByRole("button", { name: "Add to…" }).click();
    const by = await shown(page, "Read the docs");
    await page.mouse.move(by.x + by.w - 3, by.y + by.h / 2, { steps: 5 });
    await page.mouse.click(by.x + by.w - 3, by.y + by.h / 2);
    await expect.poll(() => read(WELCOME), saved).toMatch(/import Button from "[^"]*ui\/Button";[\s\S]*<Button>\s*Book a call\s*<\/Button>/);
    expect(read(path.join(ui, "Button.tsx"))).toBe(own);
  } finally {
    // The page first: it must never import what is gone.
    for (const [f, text] of original) if (read(f) !== text) fs.writeFileSync(f, text);
    await page.waitForTimeout(300);
    fs.rmSync(ui, { recursive: true, force: true });
    // A deleted file can reload the page a moment later. That mustn't happen in the next test.
    await page.waitForTimeout(1000);
  }
});

/** Takes the open draft or its card to the page, and puts it down after a button there. */
async function putAfter(page: Page, name: string, words: string) {
  await expect(picture(page)).toBeVisible(saved);
  await expect(page.getByRole("status").filter({ hasText: `Click where ${name} goes` })).toBeVisible();
  // The page still finds its size when it has just opened.
  let by = await shown(page, words);
  await expect(async () => {
    by = await shown(page, words);
    await page.mouse.move(by.x + by.w - 3, by.y + by.h / 2, { steps: 5 });
    await expect(page.getByText("After button", { exact: true })).toBeVisible({ timeout: 500 });
    await page.waitForTimeout(150);
    expect((await shown(page, words)).x).toBe(by.x);
  }).toPass(saved);
  await page.mouse.click(by.x + by.w - 3, by.y + by.h / 2);
}
async function demoButton(page: Page) {
  await newElement(page);
  await menu(page).getByRole("option", { name: "Button" }).click();
  await expect(draft(page).getByRole("textbox", { name: "Text", exact: true })).toBeFocused(saved);
  await page.keyboard.type("Get a demo");
  await page.keyboard.press("Enter");
  await expect(draft(page).getByRole("button", { name: "Get a demo" })).toBeVisible(saved);
}
const dialog = (page: Page) => page.getByRole("dialog", { name: "Save as reusable" });
const card = (page: Page, name: string) => page.getByRole("article", { name: `Draft ${name}` });

test("saved as reusable, it's in Add, and a change to its look is one change", async ({ page }) => {
  await open(page);
  await demoButton(page);
  await draft(page).getByRole("button", { name: "Save as reusable" }).click();
  await expect(dialog(page).getByLabel("Name")).toHaveValue("GetADemoButton");
  // Another button looks the same, but nobody asked to change that one.
  await expect(dialog(page).getByRole("checkbox")).not.toBeChecked();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/r1.png` });
  await dialog(page).getByRole("button", { name: "Save as reusable" }).click();
  await expect.poll(() => fs.existsSync(file("GetADemoButton")), saved).toBe(true);
  await expect(draft(page, "Get a demo button")).toContainText("Reusable", saved);
  await expect(draft(page, "Get a demo button").getByRole("button", { name: "Get a demo" })).toBeVisible(saved);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/r3.png` });

  await draft(page, "Get a demo button").getByRole("button", { name: "Add to…" }).click();
  await putAfter(page, "get a demo button", "Read the docs");
  await expect.poll(() => read(WELCOME), saved).toMatch(/Read the docs\s*<\/button>\s*<GetADemoButton[^>]*>\s*Get a demo\s*<\/GetADemoButton>/);
  await expect(page.getByRole("list", { name: "Reusable" }).getByRole("button", { name: /^Get a demo button/ })).toBeVisible(saved);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/r4.png` });

  await expect(page.locator("#root button", { hasText: "Get a demo" })).toHaveCount(1, saved);
  // Its look belongs to the component, its words to each use.
  const placed = read(WELCOME);
  await page.getByRole("tab", { name: "Elements", exact: true }).click();
  await card(page, "Get a demo button").getByRole("button", { name: "Open Get a demo button full size" }).click();
  await draft(page, "Get a demo button").getByRole("button", { name: "Get a demo" }).waitFor(saved);
  const where = () => draft(page, "Get a demo button").getByRole("button", { name: "Get a demo" }).boundingBox();
  let box = (await where())!;
  // It still finds its place while it opens.
  await expect(async () => {
    const before = box;
    await page.waitForTimeout(150);
    box = (await where())!;
    expect(box).toEqual(before);
  }).toPass(saved);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(dock(page)).toContainText("Get a demo", saved);
  await expect(dock(page).getByRole("radiogroup", { name: "What edits change" }).getByRole("radio", { name: /^All/ })).toBeChecked();
  const padding = dock(page).getByRole("combobox", { name: /padding.*left|left.*padding/i }).first();
  await padding.selectOption({ label: "32 px" });
  await expect.poll(() => read(file("GetADemoButton")), saved).toContain("px-8");
  expect(read(WELCOME)).toBe(placed);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/r8.png` });
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Call us");
  await page.keyboard.press("Enter");
  await expect(draft(page, "Get a demo button").getByRole("button", { name: "Call us" })).toBeVisible(saved);
  expect(read(WELCOME)).toBe(placed);
  expect(read(file("GetADemoButton"))).toContain('children = "Get a demo"');
});

test("taking it back makes it a draft again", async ({ page }) => {
  await open(page);
  await demoButton(page);
  await draft(page).getByRole("button", { name: "Keep as draft" }).click();
  await card(page, "New button").getByRole("button", { name: "Save as reusable" }).click();
  await dialog(page).getByRole("button", { name: "Save as reusable" }).click();
  await expect(card(page, "Get a demo button")).toBeVisible(saved);
  await expect(page.getByRole("status").filter({ hasText: "Saved GetADemoButton" })).toBeVisible(saved);
  // The panel shows the one that's there now, not the one that's gone.
  await expect(dock(page)).toContainText("Get a demo", saved);
  await expect(dock(page)).not.toContainText("Couldn't find");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/r5.png` });
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect.poll(() => fs.existsSync(file("GetADemoButton")), saved).toBe(false);
  await expect(card(page, "New button")).toBeVisible(saved);
});

test("the second time it's added, it offers to be reusable in both places", async ({ page }) => {
  await open(page);
  await demoButton(page);
  await draft(page).getByRole("button", { name: "Add to…" }).click();
  await putAfter(page, "new button", "Read the docs");
  await expect.poll(() => read(WELCOME).match(/Get a demo/g)?.length, saved).toBe(1);
  const offer = page.getByRole("button", { name: "Used 2 times: make it reusable" });
  await expect(page.getByRole("status").filter({ hasText: "Added the new button" })).toBeVisible(saved);
  await expect(offer).toHaveCount(0);
  await page.getByRole("tab", { name: "Elements", exact: true }).click();
  await card(page, "New button").getByRole("button", { name: "Add to…" }).click();
  await putAfter(page, "new button", "Read the docs");
  await expect.poll(() => read(WELCOME).match(/Get a demo/g)?.length, saved).toBe(2);
  await expect(offer).toBeVisible(saved);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/r6.png` });
  await offer.click();
  await expect(dialog(page)).toContainText("Also use it in the 3 places that look the same now");
  await expect(dialog(page).getByRole("checkbox")).toBeChecked();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/r7.png` });
  await dialog(page).getByLabel("Name").fill("demo button");
  await dialog(page).getByRole("button", { name: "Save as reusable" }).click();
  // Files the app has change, so it's looked at first.
  await expect(page.getByRole("button", { name: /^Write/ })).toBeVisible(saved);
  expect(fs.existsSync(file("DemoButton"))).toBe(false);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/r2.png` });
  await page.getByRole("button", { name: /^Write/ }).click();
  await expect.poll(() => read(WELCOME).match(/<DemoButton/g)?.length, saved).toBe(3);
  expect(read(WELCOME)).toMatch(/<DemoButton[^>]*>New project<\/DemoButton>/);
  expect(read(WELCOME).match(/Get a demo/g)?.length).toBe(2);
});

test("a dropdown is added ready-made, and its options are changed in the inspector", async ({ page }) => {
  await open(page);
  const at = await shown(page, "Read the docs");
  await page.mouse.click(at.x + at.w / 2, at.y + at.h / 2);
  await expect(dock(page)).toContainText("Read the docs");
  if (!(await page.getByRole("button", { name: "New element" }).isVisible())) await page.getByRole("button", { name: "Add element", exact: true }).click();
  await page.getByRole("button", { name: "Dropdown: drag it where it goes" }).click();
  await expect.poll(() => read(WELCOME), saved).toMatch(/<select[^>]*>\s*<option>First option<\/option>/);
  // It's the one selected, by its kind, and not by all its options in a row.
  const options = dock(page).getByRole("region", { name: "Options" });
  await expect(options.getByRole("textbox")).toHaveCount(3, saved);
  await expect(dock(page)).toContainText(/^Dropdown/);
  await expect(dock(page)).not.toContainText("First optionSecond option");

  await options.getByRole("textbox", { name: "Option 1" }).fill("Overview");
  await page.keyboard.press("Enter");
  await expect.poll(() => read(WELCOME), saved).toContain("<option>Overview</option>");
  await expect(options.getByRole("button", { name: "Add an option" })).toBeEnabled(saved);
  await options.getByRole("button", { name: "Add an option" }).click();
  // The new one is ready to type over.
  await expect(options.getByRole("textbox", { name: "Option 4", exact: true })).toBeFocused(saved);
  await page.keyboard.type("Settings");
  await page.keyboard.press("Enter");
  await expect.poll(() => read(WELCOME), saved).toContain("<option>Settings</option>");
  await expect(options.getByRole("button", { name: "Delete option 2" })).toBeEnabled(saved);
  await options.getByRole("button", { name: "Delete option 2" }).click();
  await expect(options.getByRole("textbox")).toHaveCount(3);
  await expect(options.getByRole("button", { name: "Move option 3 up" })).toBeEnabled(saved);
  await options.getByRole("button", { name: "Move option 3 up" }).click();
  await expect.poll(() => read(WELCOME).replace(/\s+/g, " "), saved).toMatch(/<option>Overview<\/option> <option>Settings<\/option> <option>Third option<\/option> <\/select>/);
  await expect(page.locator("#root select option")).toHaveText(["Overview", "Settings", "Third option"], saved);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/s1.png` });
});

test("a dropdown beside a tall card keeps its own height", async ({ page }) => {
  await open(page);
  // In the grid with the Welcome card: a row there is as tall as the card.
  fs.writeFileSync(APP, read(APP).replace("<Welcome />", '<Welcome />\n            <button type="button" className="self-start">Beside it</button>'));
  await expect(page.locator("#root button", { hasText: "Beside it" })).toBeVisible(saved);
  const at = await shown(page, "Beside it");
  await page.mouse.click(at.x + at.w / 2, at.y + at.h / 2);
  await expect(dock(page)).toContainText("Beside it", saved);
  if (!(await page.getByRole("button", { name: "New element" }).isVisible())) await page.getByRole("button", { name: "Add element", exact: true }).click();
  await page.getByRole("button", { name: "Dropdown: drag it where it goes" }).click();
  await expect.poll(() => read(APP), saved).toMatch(/<select[^>]*className="[^"]*\bself-start\b[^"]*"/);
  const select = page.locator("#root main select");
  await expect(select).toBeAttached(saved);
  expect(await select.evaluate((e: HTMLElement) => e.offsetHeight)).toBeLessThan(60);
});

/** Adds a ready-made block after the "Read the docs" button, by the "@" list. */
async function addBlock(page: Page, name: string) {
  await open(page);
  const by = await shown(page, "Read the docs");
  await page.mouse.click(by.x + by.w / 2, by.y + by.h / 2);
  await expect(dock(page)).toContainText("Button", saved);
  await page.keyboard.press("@");
  const add = page.getByRole("dialog", { name: "Add", exact: true });
  await add.getByRole("option", { name, exact: true }).click();
}

for (const [name, has] of [["Card", "Card title"], ["Accordion", "<details"], ["Modal", "<dialog"], ["Tooltip", 'role="tooltip"']] as const)
  test(`a ready-made ${name.toLowerCase()} goes on the page and works`, async ({ page }) => {
    await addBlock(page, name);
    await expect.poll(() => read(WELCOME), saved).toContain(has);
    // What's closed until it's pressed isn't in the way of anything.
    await expect(page.getByRole("status").filter({ hasText: `Added the ${name}` })).not.toContainText("Look at the layout");
    if (process.env.SHOT) await page.waitForTimeout(700).then(() => page.screenshot({ path: `${process.env.SHOT}/block-${name}.png` }));
    if (name === "Modal") {
      // What's in it is closed on the canvas, and still there to pick in Layers.
      await page.getByRole("button", { name: "Layers", exact: true }).click();
      const layers = page.getByRole("region", { name: "Layers" });
      await layers.getByLabel("Find a layer").fill("Modal title");
      await layers.getByRole("treeitem", { name: /Modal title/ }).last().click();
      const words = dock(page).getByRole("textbox", { name: "Text", exact: true });
      await words.fill("Invite people");
      await words.press("Enter");
      await expect.poll(() => read(WELCOME), saved).toContain("Invite people");
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/block-layers.png` });
    }
    await page.goto("/");
    if (name === "Accordion") {
      const second = page.locator("summary", { hasText: "Second question" });
      await expect(second).toBeVisible(saved);
      await second.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("details[open] p")).toBeVisible();
    }
    if (name === "Modal") {
      const opener = page.getByRole("button", { name: "Open modal" });
      await opener.click();
      const box = page.getByRole("dialog", { name: "Invite people" });
      await expect(box).toBeVisible();
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/block-open.png` });
      await page.keyboard.press("Escape");
      await expect(box).toBeHidden();
      await expect(opener).toBeFocused();
      await opener.click();
      await box.getByRole("button", { name: "Close" }).click();
      await expect(box).toBeHidden();
    }
    if (name === "Tooltip") {
      await page.getByRole("button", { name: "Hover me" }).hover();
      await expect(page.getByRole("tooltip")).toHaveCSS("opacity", "1");
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/block-tip.png` });
    }
  });

test("ready-made tabs get a file of their own, and arrow keys go through them", async ({ page }) => {
  await addBlock(page, "Tabs");
  await expect(page.getByText("Review before writing")).toContainText("NewTabs.tsx", saved);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/block-Tabs.png` });
  await page.getByRole("button", { name: "Write to Welcome.tsx" }).click();
  await expect.poll(() => read(WELCOME), saved).toContain("<NewTabs />");
  await page.goto("/");
  await page.getByRole("tab", { name: "First tab" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Second tab" })).toBeFocused();
  await expect(page.getByRole("tabpanel")).toHaveText("What the second tab shows.");
});

test("the Add panel shows the ready-made ones", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add element", exact: true }).click();
  const list = page.getByRole("list", { name: "Ready-made" });
  await expect(list.getByRole("button")).toHaveText(["Card", "Accordion", "Tabs", "Modal", "Tooltip"]);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/block-panel.png` });
});
