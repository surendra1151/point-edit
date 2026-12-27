import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/** Elements a component library draws: the project writes <Button>, and the <button> has no tag of its own. */
const APP = path.resolve(process.env.PE_TEST_APP!);
const KIT = path.join(import.meta.dirname, "kit");
const FILE = path.join(APP, "kit/Invite.tsx");
const original = fs.readFileSync(path.join(KIT, "kit/Invite.tsx"), "utf8");
const lineOf = (text: string, nth = 0) => original.split("\n").flatMap((l, i) => (l.includes(text) ? [i + 1] : []))[nth];

test.describe.configure({ mode: "serial" });
// Its page is in the app only while these run.
test.beforeAll(async ({ browser }) => {
  for (const part of ["kit", "kit.html"]) fs.cpSync(path.join(KIT, part), path.join(APP, part), { recursive: true });
  // Vite prepares the library on the first visit, and reloads the page once.
  const page = await browser.newPage();
  await page.goto("http://localhost:5181/kit.html", { waitUntil: "networkidle" });
  await page.close();
});
test.afterAll(() => {
  for (const part of ["kit", "kit.html"]) fs.rmSync(path.join(APP, part), { recursive: true, force: true });
});
test.afterEach(() => {
  if (fs.readFileSync(FILE, "utf8") !== original) fs.writeFileSync(FILE, original);
});

const said = (page: Page, text: string) => expect(page.getByText(text).first()).toBeAttached();
const fire = (page: Page, event: string) => page.evaluate((e) => window.dispatchEvent(new Event(e)), event);

async function open(page: Page, view: "page" | "canvas") {
  await page.addInitScript((v) => localStorage.setItem("pe:view", v), view);
  await page.goto("/kit.html?pointedit");
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toBeVisible();
}

test("a click selects the library's component, with the line it's written on", async ({ page }) => {
  await open(page, "page");
  await page.locator(".kit-label").first().click();
  await said(page, `Selected <Button> in Invite · Invite.tsx:${lineOf("Send invite")}`);
  // The library draws a copy of what it's given.
  await page.getByPlaceholder("you@example.com").click();
  await said(page, `Selected <Input> in Invite · Invite.tsx:${lineOf("<Input")}`);
  // A menu that opens later, elsewhere on the page.
  await fire(page, "kit:menu");
  await page.locator(".kit-list li").last().click();
  await said(page, `Selected <Menu> in Invite · Invite.tsx:${lineOf("<Menu")}`);
});

test("when React uses an element again for another line, the selection says the new one", async ({ page }) => {
  await open(page, "page");
  const cancel = page.getByRole("button", { name: "Cancel" });
  await cancel.click();
  await said(page, `Invite.tsx:${lineOf("<Button>Cancel", 1)}`);
  await cancel.evaluate((el) => ((window as unknown as { was: Element }).was = el));
  await fire(page, "kit:swap");
  await expect(cancel).toHaveAttribute("data-pe-id", `kit/Invite.tsx:${lineOf("<Button>Cancel")}:9:Invite`);
  expect(await cancel.evaluate((el) => (window as unknown as { was: Element }).was === el)).toBe(true);
  // Closing Dev Mode leaves the app's page as it was.
  await page.keyboard.press("Shift+D");
  await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
  await expect(cancel).not.toHaveAttribute("data-pe-id");
});

test("its words are typed over on the live page, written to the code and undone", async ({ page }) => {
  await open(page, "page");
  const button = page.locator(".kit-button").first();
  await button.dblclick();
  const field = page.getByRole("textbox", { name: "Text", exact: true });
  await expect(field).toHaveValue("Send invite");
  await field.fill("Ask them in");
  await field.press("Enter");
  await expect(button).toHaveText("Ask them in");
  const dock = page.getByRole("dialog", { name: "Point and Edit inspector" });
  await dock.getByRole("tab", { name: /Changes/ }).click();
  await dock.getByRole("button", { name: "Apply to code" }).click();
  await page.getByRole("button", { name: "Write 1 file" }).click();
  const result = page.getByRole("region", { name: "Apply result" });
  await expect(result).toContainText("shows all 1 change", { timeout: 10_000 });
  expect(fs.readFileSync(FILE, "utf8")).toBe(original.replace("Send invite", "Ask them in"));
  await result.getByRole("button", { name: "Undo apply" }).click();
  await expect(button).toHaveText("Send invite");
  expect(fs.readFileSync(FILE, "utf8")).toBe(original);
});

test("on the canvas it's selected, retyped and deleted in the code", async ({ page }) => {
  await open(page, "canvas");
  await page.getByRole("treeitem", { name: "Invite", exact: true }).first().getByRole("button", { name: "Select Invite" }).click();
  const full = page.getByRole("region", { name: "Invite, full size" });
  const screen = full.locator("[data-screen]");
  await expect(screen).toBeVisible();
  const spot = async () => {
    const at = await page.evaluate(() => {
      const [o, r] = ["section", ".kit-button"].map((s) => document.querySelector(s)!.getBoundingClientRect());
      return { x: (r.left + r.width / 2 - o.left) / o.width, y: (r.top + r.height / 2 - o.top) / o.height };
    });
    const s = (await screen.boundingBox())!;
    return [s.x + at.x * s.width, s.y + at.y * s.height] as const;
  };
  await page.mouse.dblclick(...(await spot()));
  const field = full.getByRole("textbox", { name: "Text" });
  await expect(field).toHaveValue("Send invite");
  await field.fill("Ask them in");
  await field.press("Enter");
  await expect(page.locator(".kit-button").first()).toHaveText("Ask them in", { timeout: 15_000 });
  expect(fs.readFileSync(FILE, "utf8")).toBe(original.replace("Send invite", "Ask them in"));

  await page.mouse.click(...(await spot()));
  await said(page, "Selected <Button> in Invite");
  await page.keyboard.press("Delete");
  const warning = page.getByRole("alertdialog", { name: /^Delete / });
  await expect(warning).toContainText("can't be undone", { timeout: 15_000 });
  await warning.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => fs.readFileSync(FILE, "utf8"), { timeout: 15_000 }).toBe(original.replace(/ *<Button tone="main">Send invite<\/Button>\n/, ""));
});
