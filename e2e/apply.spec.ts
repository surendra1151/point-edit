import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// These tests write real files in the playground and put them back afterwards.
const FILE = path.resolve(import.meta.dirname, "../apps/playground/src/components/LayoutBugs.tsx");
const original = fs.readFileSync(FILE, "utf8");

test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  if (fs.readFileSync(FILE, "utf8") !== original) fs.writeFileSync(FILE, original);
});

const dock = (page: Page) => page.getByRole("dialog", { name: "Point and Edit inspector" });

/** Dev Mode's overlay loads lazily: wait until it's on screen before clicking, or the click isn't picked up. */
async function open(page: Page) {
  await page.goto("/?pointedit");
  await expect(page.getByRole("complementary", { name: "Page map" })).toBeVisible();
}

async function pick(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await target.dispatchEvent("click");
}

test("Apply to code shows the diff, writes it, checks the reload and undoes it", async ({ page }) => {
  await open(page);
  const button = page.getByRole("button", { name: "Conflicting padding", exact: true });
  await pick(button);
  await dock(page).getByRole("tab", { name: /Diagnose/ }).click();
  await dock(page).getByRole("button", { name: "Remove p-2" }).click();
  await expect(page.getByLabel("AI preview")).toBeVisible();
  await page.keyboard.press("k");

  await dock(page).getByRole("tab", { name: /Changes/ }).click();
  await dock(page).getByRole("button", { name: "Apply to code" }).click();

  const review = page.getByRole("region", { name: "Review changes before writing" });
  await expect(review).toContainText("src/components/LayoutBugs.tsx");
  await expect(review).toContainText(`-      <button type="button" className="rounded bg-slate-900 p-2 p-6 text-white">`);
  await expect(review).toContainText(`+      <button type="button" className="rounded bg-slate-900 p-6 text-white">`);
  expect(fs.readFileSync(FILE, "utf8")).toBe(original); // nothing written before confirming

  await review.getByRole("button", { name: "Write 1 file" }).click();
  const result = page.getByRole("region", { name: "Apply result" });
  await expect(result).toContainText("The page reloaded from source and shows all 1 change.", { timeout: 10_000 });
  expect(fs.readFileSync(FILE, "utf8")).toBe(original.replace("p-2 p-6", "p-6"));
  await expect(button).toHaveClass("rounded bg-slate-900 p-6 text-white");

  await result.getByRole("button", { name: "Undo apply" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored src/components/LayoutBugs.tsx" })).toBeVisible();
  expect(fs.readFileSync(FILE, "utf8")).toBe(original);
  await expect(button).toHaveClass(/p-2 p-6/);
});

test("a change to one of six cards goes to Send to editor with a precise prompt", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => ((window as unknown as { __copied: string }).__copied = text) },
      configurable: true,
    });
  });
  await page.route("**/__open-in-editor**", (route) => route.fulfill({ status: 200, body: "" }));
  await page.route("**/__point-edit/ai", (route) =>
    route.fulfill({
      json: { ok: true, model: "test", patch: { summary: "Gold ring on this card", note: "", ops: [{ op: "addClass", classes: ["ring-2"] }] } },
    }),
  );
  await open(page);
  await pick(page.getByRole("article").nth(1));
  const bar = page.getByRole("combobox", { name: "Command bar" });
  await bar.fill("add a gold ring");
  await bar.press("Enter");
  await expect(page.getByLabel("AI preview")).toBeVisible();
  await page.keyboard.press("k");

  await dock(page).getByRole("tab", { name: /Changes/ }).click();
  await expect(dock(page)).toContainText("For your editor: Only one of 6 instances should change");
  await expect(dock(page).getByRole("button", { name: "Apply to code" })).toBeDisabled();

  const opened = page.waitForRequest("**/__open-in-editor**");
  await dock(page).getByRole("button", { name: "Send to editor" }).click();
  expect(decodeURIComponent((await opened).url())).toContain("src/components/ProjectGrid.tsx:");
  const prompt = await page.evaluate(() => (window as unknown as { __copied: string }).__copied);
  expect(prompt).toContain("1. Gold ring on this card");
  expect(prompt).toContain("Element: ProjectCard (2 of 6) at src/components/ProjectGrid.tsx:");
  expect(prompt).toContain("Scope: only this one of 6 instances");
  expect(fs.readFileSync(FILE, "utf8")).toBe(original);
});
