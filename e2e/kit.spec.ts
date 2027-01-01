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
  await page.goto("/kit.html", { waitUntil: "networkidle" });
  await page.close();
});
test.afterAll(() => {
  for (const part of ["kit", "kit.html"]) fs.rmSync(path.join(APP, part), { recursive: true, force: true });
});
test.afterEach(async ({ request }) => {
  if (fs.readFileSync(FILE, "utf8") === original) return;
  // Right after a write of its own, the dev server can miss this one and go on serving the old file.
  await expect(async () => {
    fs.writeFileSync(FILE, original);
    await new Promise((r) => setTimeout(r, 300));
    const served = await (await request.get("/kit/Invite.tsx")).text();
    expect(served).toContain("Send invite");
  }).toPass({ timeout: 15_000 });
});

const said = (page: Page, text: string) => expect(page.getByText(text).first()).toBeAttached();
const fire = (page: Page, event: string) => page.evaluate((e) => window.dispatchEvent(new Event(e)), event);

async function open(page: Page, view: "page" | "canvas") {
  await page.addInitScript((v) => localStorage.setItem("pe:view", v), view);
  await page.goto("/kit.html?pointedit");
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible();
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
  await dock.getByRole("button", { name: /^Changes/ }).click();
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

test("a style change is written with the component's own options, measured on the page, and corrected", async ({ page }) => {
  type Asked = { action?: string; options?: { tag: string; styles: { property: string; from: string; to: string }[]; tried?: { showed: string[] } } };
  const asked: Asked[] = [];
  let next = "";
  await page.route("**/__point-edit/ai", (route) =>
    route.fulfill({ json: { ok: true, patch: { summary: "Roomier button", ops: [{ op: "setStyle", property: "padding", value: "24px" }], note: "" }, model: "test-model" } }),
  );
  await page.route("**/__point-edit/code", (route) => {
    const body = route.request().postDataJSON() as Asked;
    asked.push(body);
    if (body.action === "write") fs.writeFileSync(FILE, next);
    if (body.action === "undo") fs.writeFileSync(FILE, original);
    if (body.action) return route.fulfill({ json: { ok: true, action: body.action, applyId: "apply-1", files: ["kit/Invite.tsx"] } });
    // The first answer comes out too small.
    const size = body.options?.tried ? 24 : 12;
    next = original.replace('<Button tone="main">', `<Button tone="main" style={{ padding: ${size} }}>`);
    return route.fulfill({
      json: {
        ok: true, summary: "Roomier button", model: "test-model", planId: "plan-1", outcomes: [], attempts: 1, context: [],
        review: { verdict: "approve", issues: [] }, checks: [{ id: "options", label: "Only its options", status: "pass", problems: [] }],
        files: [{ file: "kit/Invite.tsx", additions: 1, deletions: 1, diff: `--- a\n+++ b\n@@ -1,1 +1,1 @@\n+<Button style={{ padding: ${size} }}>` }],
      },
    });
  });
  await open(page, "page");
  const button = page.locator(".kit-button").first();
  const padding = () => button.evaluate((el) => getComputedStyle(el).paddingTop);
  const before = await padding();
  await button.click();
  await page.getByPlaceholder(/Describe a change/).fill("roomier");
  await page.keyboard.press("Enter");
  const preview = page.getByRole("region", { name: "AI preview" });
  await expect(preview).toContainText("component's own options");
  await preview.getByRole("button", { name: /Keep/ }).click();
  const dock = page.getByRole("dialog", { name: "Point and Edit inspector" });
  await dock.getByRole("button", { name: /^Changes/ }).click();
  await dock.getByRole("button", { name: "Write with AI" }).click();
  const card = page.getByRole("region", { name: "Code change" });
  await card.getByRole("button", { name: "Write to Invite.tsx" }).click();
  await expect(card).toContainText("padding is 12px, not 24px", { timeout: 15_000 });
  expect(asked[0].options).toMatchObject({ tag: "Button", styles: [{ property: "padding", from: expect.stringContaining(before), to: "24px" }] });

  await card.getByRole("button", { name: "Try another way" }).click();
  await card.getByRole("button", { name: "Write to Invite.tsx" }).click({ timeout: 15_000 });
  await expect(card).toContainText("It looks the way you kept it", { timeout: 15_000 });
  expect(asked.filter((a) => !a.action)[1].options?.tried?.showed).toEqual(["padding is 12px, not 24px"]);
  expect(await padding()).toBe("24px");
  await expect(dock.getByText("applied", { exact: true })).toBeVisible();

  await card.getByRole("button", { name: "Undo" }).click();
  await expect.poll(padding).toBe(before);
  // Nothing of the preview stays behind.
  await expect(button).not.toHaveAttribute("style", /\S/);
  expect(fs.readFileSync(FILE, "utf8")).toBe(original);
});

test("a library's parts are marked at a phone's width too, and the selection goes along", async ({ page }) => {
  await open(page, "canvas");
  await page.getByRole("tab", { name: "Page", exact: true }).click();
  await page.getByRole("button", { name: "Phone", exact: true }).click();
  await expect(page.getByText("390 px · edits apply to all sizes")).toBeVisible();
  const at = `[data-pe-id*="Invite.tsx:${lineOf("Send invite")}:"]`;
  const inside = page.frameLocator("iframe[data-pe-frame]").locator(at).first();
  await expect(inside).toBeAttached();
  // Its look is the library's own, so there are settings for it but no layout.
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await page.getByRole("region", { name: "Layers" }).getByRole("treeitem", { name: /Send invite/ }).first().click();
  await expect(page.getByRole("region", { name: "Screen sizes" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("region", { name: "Design", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  // Both pages keep their own marks while the size changes.
  await page.getByRole("button", { name: "Tablet", exact: true }).click();
  await expect(page.getByText("820 px · edits apply to all sizes")).toBeVisible();
  await expect(inside).toBeAttached();
  await page.getByRole("button", { name: "Desktop", exact: true }).click();
  await expect(page.locator(at).first()).toBeAttached();
  await expect(page.locator("[data-screen]")).toBeVisible();
  await expect(page.getByText("What was open isn't on the page at this size.")).toHaveCount(0);
});
