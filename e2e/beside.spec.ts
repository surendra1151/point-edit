import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Dropped to the side of a part: both go in a new row. The files are put back afterwards.
const at = (file: string) => path.resolve(process.env.PE_TEST_APP!, "src", file);
const WELCOME = at("components/Welcome.tsx");
const FILES = [WELCOME, at("App.tsx")].map((file) => ({ file, code: fs.readFileSync(file, "utf8") }));
const [original, originalApp] = FILES.map((f) => f.code);
const welcome = () => fs.readFileSync(WELCOME, "utf8");
const flat = () => welcome().replace(/\s+/g, " ");

test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  for (const { file, code } of FILES) if (fs.readFileSync(file, "utf8") !== code) fs.writeFileSync(file, code);
});

const saved = { timeout: 15_000 };
const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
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
const SECTION = "section:has(h2.text-3xl)";

async function grab(page: Page, from: Locator, x: number, y: number) {
  await from.scrollIntoViewIfNeeded();
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 8 });
}

/** Boxes on the live page, by what they show. */
const boxes = (page: Page, ...finds: [string, string][]) =>
  page.evaluate(
    ([root, finds]) => {
      const top = Array.from(document.querySelectorAll(root as string)).find((e) => !e.closest("[data-point-edit-overlay]"));
      return (finds as [string, string][]).map(([selector, text]) => {
        const r = Array.from(top?.querySelectorAll(selector) ?? []).find((e) => e.textContent!.includes(text))?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
      });
    },
    [SECTION, finds] as const,
  );
const undo = async (page: Page) => {
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
  await expect(page.locator("section > h2.text-3xl + p").first()).toBeAttached(saved);
};

test("a button dropped at the right of a heading goes next to it, and one undo takes both back", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  const h = await spot(page, SECTION, "h2");
  await grab(page, tile(page, "Button"), h.x + h.w - 8, h.y + h.h / 2);
  const mark = full.locator("[data-insertion]");
  await expect(mark).toContainText("To the right of heading");
  expect((await mark.boundingBox())!.height).toBeGreaterThan((await mark.boundingBox())!.width);
  await page.mouse.up();
  await expect(status(page)).toContainText("Added the Button to the right of", saved);
  expect(flat()).toMatch(/<div className="flex flex-wrap items-center gap-4"> <h2 [^>]*>Welcome back, Sam<\/h2> <button[^]*New button[^]*?<\/button> <\/div> \{\/\*/);
  await expect
    .poll(async () => {
      const [a, b] = await boxes(page, ["h2", "Welcome"], ["button", "New button"]);
      return Boolean(a && b && b.left >= a.right + 15 && b.top < a.bottom && a.top < b.bottom);
    }, saved)
    .toBe(true);
  await undo(page);
});

test("an image to the left of a long text shares the width, and goes above it on a phone", async ({ page }) => {
  // Asked for earlier, as any part tried before may have: it mustn't win over the app's md:flex-row.
  const tried = await page.request.post("/__point-edit/css", { data: { classes: ["flex-col"] } });
  expect(((await tried.json()) as { css: string }).css).toContain(".flex-col");
  await openFull(page, "Welcome");
  const p = await spot(page, SECTION, "p");
  await grab(page, tile(page, "Image"), p.x + 8, p.y + p.h / 2);
  await page.mouse.up();
  await expect(status(page)).toContainText("to the left of", saved);
  // The text's own space above goes to the row.
  expect(flat()).toMatch(/<div className="mt-2 flex flex-col md:flex-row md:items-start gap-4"> <(?:img|div)[^]*? <p className="max-w-xl text-slate-300">/);
  const place = async () => {
    const [a, b] = await boxes(page, ["div.md\\:flex-row > :first-child", ""], ["p", "Three deploys"]);
    return a && b && (b.left >= a.right ? "beside" : b.top >= a.bottom ? "under" : "over");
  };
  await expect.poll(place, saved).toBe("beside");
  await page.setViewportSize({ width: 500, height: 800 });
  await expect.poll(place, saved).toBe("under");
  await page.setViewportSize({ width: 1280, height: 800 });
  await undo(page);
});

test("a part is moved to the side of another, and under one in a row", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  await full.getByRole("button", { name: "Move", exact: true }).click();
  const drag = async (from: { x: number; y: number; w: number; h: number }, x: number, y: number) => {
    await page.mouse.move(from.x + from.w / 2, from.y + from.h / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
  };
  const h = await spot(page, SECTION, "h2");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await drag(docs, h.x + h.w - 8, h.y + h.h / 2);
  await expect(full.locator("[data-insertion]")).toContainText("To the right of heading");
  await page.mouse.up();
  await expect(status(page)).toContainText("Moved the button", saved);
  expect(flat()).toMatch(/gap-4"> <h2 [^>]*>Welcome back, Sam<\/h2> <button [^>]*> Read the docs <\/button> <\/div>/);
  await undo(page);

  const first = await spot(page, SECTION, "button", "New project");
  const from = await spot(page, SECTION, "h2");
  await drag(from, first.x + first.w / 2, first.y + first.h - 7);
  await expect(full.locator("[data-insertion]")).toContainText("Below button");
  await page.mouse.up();
  await expect(status(page)).toContainText("Moved the", saved);
  expect(flat()).toMatch(/<div className="flex flex-col items-start gap-2"> <button [^>]*> New project <\/button> <h2 [^>]*>Welcome back, Sam<\/h2> <\/div> <button/);
  await undo(page);
});

test("on a phone's screen, what's put side by side stays so", async ({ page }) => {
  await page.goto("/?pointedit");
  await page.getByRole("tab", { name: "Page", exact: true }).click();
  await page.getByRole("button", { name: "Phone", exact: true }).click();
  await expect(page.getByText("390 px · edits apply to all sizes")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Add element" }).click();
  const text = page.frameLocator("iframe[data-pe-frame]").locator(SECTION).locator("p").first();
  await expect(text).toBeVisible();
  const r = await text.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left / innerWidth, y: r.top, w: r.width / innerWidth, h: r.height }; });
  const screen = page.locator("[data-screen]");
  const scale = (await screen.boundingBox())!.width / 390;
  const s = (await screen.boundingBox())!;
  await grab(page, tile(page, "Badge"), s.x + (r.x + r.w) * s.width - 6, s.y + (r.y + r.h / 2) * scale);
  await expect(page.locator("[data-insertion]")).toContainText("To the right of text");
  await page.mouse.up();
  await expect.poll(flat, saved).toMatch(/<div className="mt-2 flex items-start gap-4"> <p className="max-w-xl/);
  await undo(page);
});

test("a component goes next to another as an equal half", async ({ page }) => {
  const app = () => fs.readFileSync(at("App.tsx"), "utf8");
  await page.goto("/?pointedit");
  await page.getByRole("tab", { name: "Page", exact: true }).click();
  await page.getByRole("button", { name: "Add element" }).click();
  await expect(page.locator("[data-screen]")).toBeVisible();
  const r = await spot(page, "#root > *", "[data-pe-id*='Stats.tsx'][data-pe-id$=':Stats']");
  await grab(page, page.getByRole("button", { name: "Topbar: drag it where it goes" }), r.x + r.w - 2, r.y + r.h / 2);
  await expect(page.locator("[data-insertion]")).toContainText("To the right of");
  await page.mouse.up();
  await page.getByRole("button", { name: "Move it" }).click();
  // The top bar floats over what's under it, which is worth a look first.
  await expect(page.getByText("Move the Topbar beside Stats")).toBeVisible(saved);
  await page.getByRole("checkbox", { name: "Place it anyway" }).check();
  await page.getByRole("button", { name: "Write to App.tsx" }).click();
  await expect.poll(app, saved).toMatch(/<div className="grid (?:md|lg):grid-cols-2 gap-4">\s+<Stats \/>\s+<Topbar \/>\s+<\/div>/);
  expect(app().match(/<Topbar \/>/g)).toHaveLength(1);
  // Written, and the page has it: from here on it can be undone.
  await expect(page.getByRole("button", { name: "Write to App.tsx" })).toHaveCount(0, saved);
  await expect(page.locator("main > .grid header").first()).toBeAttached(saved);
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(app, saved).toBe(originalApp);
});

test("in a draft it works the same", async ({ page }) => {
  await page.goto("/?pointedit");
  const post = (body: object) =>
    page.evaluate(async (body) => (await fetch("/__point-edit/compose", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(), body);
  const name = `E2eBeside${Date.now() % 100000}`;
  const { draft } = (await post({ action: "blank", name })) as { draft: { id: string } };
  const code = async () => ((await post({ action: "list" })) as { drafts: { id: string; code: string }[] }).drafts.find((d) => d.id === draft.id)!.code.replace(/\s+/g, " ");
  try {
    for (const kind of ["heading", "text"]) await post({ action: "element", element: { kind }, target: { draftId: draft.id }, position: "inside-end" });
    await page.reload();
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    const full = page.getByRole("region", { name: `Draft ${name}, full size` });
    const heading = full.locator("[data-frame] h2").first();
    await expect(heading).toBeVisible(saved);
    const add = page.getByRole("button", { name: "Add element" });
    if (!(await tile(page, "Button").isVisible())) await add.click();
    const b = (await heading.boundingBox())!;
    await grab(page, tile(page, "Button"), b.x + b.width - 6, b.y + b.height / 2);
    await expect(full.locator("[data-insertion]")).toContainText("To the right of heading");
    await page.mouse.up();
    await expect.poll(code, saved).toMatch(/<div className="[^"]*flex[^"]*gap-4"> <h2[^]*?<\/h2> <button[^]*?<\/button> <\/div>/);
  } finally {
    await post({ action: "discard", draftId: draft.id });
  }
});

test("CSS added for a class goes away once the app's own stylesheet has it", async ({ page }) => {
  await page.goto("/?pointedit");
  const file = path.resolve("packages/react/src/patch/css.ts");
  const seen = await page.evaluate(async (url) => {
    const { ensureCss } = (await import(url)) as { ensureCss: (classes: string[]) => Promise<string[]> };
    const ours = () => document.getElementById("point-edit-utilities")!.textContent!;
    const left = await ensureCss(["m-[13px]", "p-[13px]"]);
    const before = ours();
    // The change is saved, and the app's stylesheet follows.
    const app = document.head.appendChild(document.createElement("style"));
    app.textContent = ".m-\\[13px\\] { margin: 13px }";
    for (let i = 0; i < 100 && ours() === before; i++) await new Promise((r) => setTimeout(r, 50));
    return { left, before, after: ours() };
  }, `/@fs${file}`);
  expect(seen.left).toEqual([]);
  expect(seen.before).toContain("margin: 13px");
  expect(seen.after).not.toContain("margin: 13px");
  expect(seen.after).toContain("padding: 13px");
});

test("a button moves into the empty space next to a narrower one, also after it was placed further away", async ({ page }) => {
  const SETTINGS = at("components/Settings.tsx");
  const before = fs.readFileSync(SETTINGS, "utf8");
  const settings = () => fs.readFileSync(SETTINGS, "utf8");
  const made = before.replace(
    /(Save changes\s*<\/button>)/,
    '$1\n        <button type="button" className="mt-4 md:ml-[344px] rounded-lg bg-slate-900 p-6 font-semibold text-white w-fit block">New button</button>',
  );
  expect(made).not.toBe(before);
  const form = 'section:has(input[value="Acme Inc."])';
  const box = (text: string) => spot(page, form, "button", text);
  const onPage = (text: string) => page.evaluate((text) => {
    const r = [...document.querySelectorAll("#root button")].find((b) => b.textContent!.trim() === text)!.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top };
  }, text);
  try {
    fs.writeFileSync(SETTINGS, made);
    await expect.poll(async () => (await (await page.request.get("/src/components/Settings.tsx")).text()).includes("New button"), saved).toBe(true);
    await openFull(page, "Settings");
    const save = await box("Save changes");
    const it = await box("New button");
    await page.mouse.click(it.x + it.w / 2, it.y + it.h / 2);
    await expect(page.getByRole("dialog", { name: "Point and Edit inspector" })).toContainText("New button");
    await page.mouse.down();
    // Far to the right of it, at its height.
    await page.mouse.move(save.x + save.w * 3, save.y + save.h * 0.6, { steps: 10 });
    await page.mouse.up();
    await expect.poll(settings, saved).not.toBe(made);
    await expect.poll(async () => Math.abs((await onPage("Save changes")).top - (await onPage("New button")).top), saved).toBeLessThan(3);
    const gap = (await onPage("New button")).left - (await onPage("Save changes")).right;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(40);
  } finally {
    fs.writeFileSync(SETTINGS, before);
  }
});
