import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Editing code in the page writes real files in the playground; they're put back afterwards.
const FILE = path.resolve(import.meta.dirname, "../apps/playground/src/components/Topbar.tsx");
const original = fs.readFileSync(FILE, "utf8");
const onDisk = () => fs.readFileSync(FILE, "utf8");

test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  if (onDisk() !== original) fs.writeFileSync(FILE, original);
});

const editor = (page: Page) => page.getByRole("dialog", { name: "Code editor" });
const text = (page: Page) => editor(page).getByRole("textbox", { name: /^Code of/ });
const save = (page: Page) => editor(page).getByRole("button", { name: /^Save/ }).last();

async function editHeading(page: Page) {
  await page.addInitScript(() => localStorage.setItem("pe:view", "page"));
  await page.goto("/?pointedit");
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toBeVisible();
  await page.getByRole("heading", { name: "Overview" }).dispatchEvent("click");
  await page
    .getByRole("figure", { name: /^Code of/ })
    .getByRole("button", { name: "Edit" })
    .click();
  await expect(text(page)).toContainText("Overview");
}

/** Puts the cursor right after `after` and types. */
async function typeAfter(page: Page, after: string, insert: string) {
  const line = text(page).locator(".cm-line").filter({ hasText: after }).first();
  const [x, y] = await line.evaluate((el, after) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let left = el.textContent!.indexOf(after) + after.length;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const length = n.textContent!.length;
      if (left <= length) {
        const range = document.createRange();
        range.setStart(n, left);
        const r = range.getBoundingClientRect();
        return [r.left, r.top + r.height / 2];
      }
      left -= length;
    }
    throw new Error(`No "${after}" in the line`);
  }, after);
  await page.mouse.click(x, y);
  await page.keyboard.type(insert);
}

test("typing in the code panel and saving updates the file and the page, and undoes", async ({ page }) => {
  await editHeading(page);
  await typeAfter(page, "Overview", " today");
  await expect(editor(page).getByRole("img", { name: "Unsaved" })).toBeVisible();
  expect(onDisk()).toBe(original);

  await page.keyboard.press("ControlOrMeta+s");
  await expect(editor(page)).toContainText("✓ Saved", { timeout: 20_000 });
  expect(onDisk()).toBe(original.replace("Overview", "Overview today"));
  await expect(page.getByRole("heading", { name: "Overview today" })).toBeVisible();

  // The cursor stays put, so typing goes on where it was.
  await page.keyboard.type("!");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("heading", { name: "Overview today!" })).toBeVisible({ timeout: 20_000 });
  await expect(editor(page)).toContainText("✓ Saved");

  await editor(page).getByRole("button", { name: "Undo save" }).click();
  await expect(editor(page)).toContainText("Undone");
  expect(onDisk()).toBe(original.replace("Overview", "Overview today"));
  await expect(page.getByRole("heading", { name: "Overview today", exact: true })).toBeVisible();
});

test("a syntax error is never written; other problems only with Save anyway", async ({ page }) => {
  await editHeading(page);
  await typeAfter(page, "Overview", "<b");
  await save(page).click();
  const problems = editor(page).getByRole("list", { name: "Problems" });
  await expect(problems).toContainText("Parses", { timeout: 20_000 });
  await expect(editor(page).getByRole("button", { name: "Save anyway" })).toHaveCount(0);
  expect(onDisk()).toBe(original);

  await page.keyboard.press("ControlOrMeta+z");
  await text(page).focus();
  for (let i = 0; i < 6 && (await text(page).textContent())!.includes("<b"); i++) await page.keyboard.press("ControlOrMeta+z");
  await typeAfter(page, "Overview", "{missing}");
  await save(page).click();
  await expect(problems).toContainText("Cannot find name 'missing'", { timeout: 20_000 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/edit-problem.png` });
  expect(onDisk()).toBe(original);
  await expect(editor(page).getByRole("button", { name: "Save anyway" })).toBeVisible();

  // Closing asks before dropping the edits.
  await editor(page).getByRole("button", { name: "Close editor" }).click();
  await editor(page).getByRole("button", { name: "Discard edits" }).click();
  await expect(editor(page)).toHaveCount(0);
});

test("a save that crashes the app is undone, and the code is kept", async ({ page }) => {
  await editHeading(page);
  await typeAfter(page, "Overview", "{missing}");
  await save(page).click();
  await editor(page).getByRole("button", { name: "Save anyway" }).click({ timeout: 20_000 });
  await expect.poll(onDisk, { timeout: 20_000 }).not.toBe(original);
  await expect.poll(onDisk, { timeout: 20_000 }).toBe(original);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(text(page)).toContainText("{missing}");
  await expect(editor(page)).toContainText("Your code is still here");
});

test("unsaved edits survive a reload, and a file changed elsewhere isn't overwritten", async ({ page }) => {
  await editHeading(page);
  await typeAfter(page, "Overview", " mine");
  await page.reload();
  await expect(text(page)).toContainText("Overview mine");
  await expect(editor(page).getByRole("img", { name: "Unsaved" })).toBeVisible();

  const theirs = original.replace("All systems normal", "All good");
  fs.writeFileSync(FILE, theirs);
  await save(page).click();
  await expect(editor(page)).toContainText("This file changed since you opened it", { timeout: 20_000 });
  expect(onDisk()).toBe(theirs);
  await editor(page).getByRole("button", { name: "Load the new one" }).click();
  await expect(text(page)).toContainText("All good");
  await expect(text(page)).not.toContainText("mine");
});

test("shows one component or the whole file, and follows the selection", async ({ page }) => {
  await editHeading(page);
  const scope = editor(page).getByRole("radiogroup", { name: "How much to show" });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/edit-page.png` });
  await expect(scope.getByRole("radio", { name: "Component" })).toBeChecked();
  await scope.getByRole("radio", { name: "Whole file" }).click();
  await expect(scope.getByRole("radio", { name: "Whole file" })).toBeChecked();

  await page.getByRole("heading", { name: "Welcome back, Sam" }).dispatchEvent("click");
  await expect(editor(page)).toContainText("Welcome.tsx");
  await typeAfter(page, "Welcome back", "!");
  await page.getByRole("heading", { name: "Overview" }).dispatchEvent("click");
  await expect(editor(page)).toContainText("Save or discard these edits to open it.");
  await editor(page).getByRole("button", { name: "Discard and open" }).click();
  await expect(editor(page)).toContainText("Topbar.tsx");
});

test("a draft's code is edited on the canvas and its card follows", async ({ page }) => {
  const name = `E2eEdit${Date.now() % 100000}`;
  await page.goto("/?pointedit");
  const made = await page.evaluate(async (name) => {
    const r = await fetch("/__point-edit/compose", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "blank", name }),
    });
    return (await r.json()) as { draft: { id: string } };
  }, name);
  try {
    await page.reload();
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    const full = page.getByRole("region", { name: `Draft ${name}, full size` });
    await page
      .getByRole("figure", { name: /^Code of/ })
      .getByRole("button", { name: "Edit" })
      .click();
    await expect(editor(page)).toContainText(`src/components/${name}.tsx`);
    await text(page).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(
      `export default function ${name}() {\n  return <section className="p-6"><h2 className="text-5xl">By hand</h2></section>;\n}`,
    );
    await page.keyboard.press("ControlOrMeta+s");
    await expect(editor(page)).toContainText("✓ Saved", { timeout: 20_000 });
    await expect(full.getByRole("heading", { name: "By hand" })).toBeVisible();
    // The preview's classes get their CSS too, and stays next to the editor, not under it.
    await expect(full.getByRole("heading", { name: "By hand" })).toHaveCSS("font-size", "48px");
    const right = (await full.boundingBox())!;
    expect(right.x + right.width).toBeLessThanOrEqual((await editor(page).boundingBox())!.x);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/edit-draft.png` });

    // Zooming the draft keeps its outline on the part.
    const part = full.getByRole("heading", { name: "By hand" });
    const before = (await part.boundingBox())!;
    await page.mouse.move(before.x + 20, before.y + 20);
    await page.mouse.wheel(0, -200);
    await expect.poll(async () => (await part.boundingBox())!.height).toBeGreaterThan(before.height * 1.3);
    await page.mouse.click(before.x + 20, before.y + 20);
    const big = (await part.boundingBox())!;
    const outline = full.locator('[style*="rgb(251, 191, 36)"]');
    await expect.poll(async () => Math.abs((await outline.boundingBox())!.width - big.width)).toBeLessThan(2);
  } finally {
    await page.evaluate(
      (draftId) =>
        fetch("/__point-edit/compose", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "discard", draftId }),
        }),
      made.draft.id,
    );
  }
});

test("the code editor goes full screen, and Exit full screen or Esc returns to the side panel", async ({ page }) => {
  await editHeading(page);
  const box = async () => (await editor(page).boundingBox())!;
  const side = await box();
  const viewport = page.viewportSize()!;
  const fullScreen = () => editor(page).getByRole("button", { name: "Full screen" }).click();
  const back = editor(page).getByRole("button", { name: "Exit full screen" });

  await fullScreen();
  await expect.poll(async () => (await box()).width).toBe(viewport.width);
  expect((await box()).height).toBe(viewport.height);
  await expect(editor(page)).toContainText("Esc twice exits full screen.");
  await back.click();
  await expect.poll(async () => (await box()).width).toBe(side.width);

  // From the code: Esc twice comes back, and the editor stays open.
  await fullScreen();
  await text(page).click();
  await page.keyboard.press("Escape");
  expect((await box()).width).toBe(viewport.width);
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await box()).width).toBe(side.width);
  await expect(text(page)).toContainText("Overview");

  // It opens in the side panel again next time.
  await fullScreen();
  await editor(page).getByRole("button", { name: /^Close/ }).click();
  await page.getByRole("figure", { name: /^Code of/ }).getByRole("button", { name: "Edit" }).click();
  await expect(text(page)).toContainText("Overview");
  await expect.poll(async () => (await box()).width).toBe(side.width);
});

test("code copies from the inspector and the editor, unsaved edits included", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Read past the page's own navigator.clipboard, which this test takes away at the end.
  const copied = () =>
    page.evaluate(() => (Object.getOwnPropertyDescriptor(Navigator.prototype, "clipboard")!.get!.call(navigator) as Clipboard).readText());
  await editHeading(page);
  await editor(page).getByRole("button", { name: "Back to inspector" }).click();
  const code = page.getByRole("figure", { name: /^Code of/ });
  await code.getByRole("button", { name: "Copy code" }).click();
  await expect(code.getByRole("button", { name: "Copied" })).toBeVisible();
  expect((await copied()).trim()).toBe(original.trim());

  await code.getByRole("button", { name: "Edit" }).click();
  await expect(text(page)).toContainText("Overview");
  await typeAfter(page, "Overview", " today");
  await editor(page).getByRole("button", { name: "Copy component" }).click();
  await expect.poll(copied).toContain("Overview today");
  await editor(page).getByRole("radio", { name: "Whole file" }).click();

  // A page opened over plain http from another computer has no clipboard API.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await editor(page).getByRole("button", { name: "Copy file" }).click();
  await expect.poll(copied).toBe(original.replace("Overview", "Overview today"));
  expect(onDisk()).toBe(original);
});

test("Back returns from the code editor to the inspector, asking first about unsaved edits", async ({ page }) => {
  await editHeading(page);
  const inspector = page.getByRole("figure", { name: /^Code of/ });
  await editor(page).getByRole("button", { name: "Back to inspector" }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(inspector).toBeVisible();

  // With an unsaved edit, Back asks before leaving; the file is unchanged.
  await inspector.getByRole("button", { name: "Edit" }).click();
  await typeAfter(page, "Overview", "!");
  await editor(page).getByRole("button", { name: "Back to inspector" }).click();
  await expect(editor(page)).toContainText(/unsaved|Discard/i);
  expect(onDisk()).toBe(original);
});

test("on the live page, the page narrows beside the code editor and comes back when it closes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await editHeading(page);
  const margin = () => page.evaluate(() => getComputedStyle(document.documentElement).marginRight);
  const editorLeft = (await editor(page).boundingBox())!.x;
  await expect.poll(margin).not.toBe("0px");
  // The margin eases in, so wait for the page to settle beside the editor.
  await expect
    .poll(() => page.evaluate(() => document.querySelector("main")!.getBoundingClientRect().right))
    .toBeLessThanOrEqual(editorLeft);

  await editor(page).getByRole("button", { name: "Back to inspector" }).click();
  await expect.poll(margin).toBe("0px");

  // Too narrow a window to share: the editor sits on top, as before.
  await page.setViewportSize({ width: 900, height: 800 });
  await page.getByRole("figure", { name: /^Code of/ }).getByRole("button", { name: "Edit" }).click();
  await expect(text(page)).toContainText("Overview");
  expect(await margin()).toBe("0px");
});
