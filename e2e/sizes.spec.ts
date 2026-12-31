import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { served } from "./served";

// The page at a phone's width. Edits write real files; they're put back afterwards.
const src = path.resolve(process.env.PE_TEST_APP!, "src");
const APP = path.join(src, "App.tsx");
const before = fs.readFileSync(APP, "utf8");
const saved = { timeout: 15_000 };
// Its layout changes in three ways: the styles, the code, and sizes that go by the window.
const app = `import { useEffect, useState } from "react";

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.innerWidth < 768);
  useEffect(() => {
    const read = () => setNarrow(window.innerWidth < 768);
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return narrow;
}

export default function App() {
  const narrow = useNarrow();
  return (
    <main className="space-y-4 bg-white p-4 text-slate-900">
      <nav className="flex gap-4">
        {narrow ? <button type="button">Menu</button> : <a href="#prices">Prices</a>}
        <input aria-label="Search" autoFocus className="w-24 border" />
      </nav>
      <h1 className="text-[8vw] font-bold">Lamps</h1>
      <p className="hidden md:block">Only on wide screens</p>
      <div className="grid gap-4 md:grid-cols-3">
        <section className="border p-4">One</section>
        <section className="border p-4">Two</section>
        <section className="border p-4">Three</section>
      </div>
      <button type="button" className="rounded bg-slate-900 px-4 py-2 text-white">Buy now</button>
    </main>
  );
}
`;
const read = () => fs.readFileSync(APP, "utf8");
const put = () => read() !== app && fs.writeFileSync(APP, app);
test.describe.configure({ mode: "serial" });
test.beforeAll(put);
test.afterEach(put);
test.afterAll(() => fs.writeFileSync(APP, before));

const size = (page: Page, name: string) => page.getByRole("group", { name: "Screen size" }).getByRole("button", { name });
const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const phone = (page: Page) => page.frameLocator("iframe[data-pe-frame]");
const badge = (page: Page, width: number) => page.getByText(`${width} px · edits apply to all sizes`);
const screen = (page: Page) => page.locator("[data-screen]");

async function open(page: Page, at?: string) {
  await served(page, ["App.tsx"]);
  await page.goto("/?pointedit");
  await page.getByRole("tab", { name: "Page", exact: true }).click(saved);
  await expect(screen(page)).toBeVisible(saved);
  if (!at) return;
  await size(page, at).click();
  await expect(badge(page, at === "Phone" ? 390 : 820)).toBeVisible(saved);
}
/** Where words of the page show in the open picture. */
async function spot(page: Page, text: string) {
  // The view moves to the new size first.
  await page.waitForTimeout(400);
  const framed = await page.locator("iframe[data-pe-frame]").count();
  const r = await (framed ? phone(page).getByText(text, { exact: true }) : page.locator("main").getByText(text, { exact: true }))
    .first()
    .evaluate((el) => {
      const o = document.body.getBoundingClientRect();
      const m = document.querySelector("main")!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const top = m.width === o.width ? m : o;
      return { x: (r.left - top.left) / top.width, y: (r.top - top.top) / top.height, w: r.width / top.width, h: r.height / top.height };
    });
  const s = (await screen(page).boundingBox())!;
  return { x: s.x + r.x * s.width, y: s.y + r.y * s.height, w: r.w * s.width, h: r.h * s.height };
}
const undo = async (page: Page) => {
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(read, saved).toBe(app);
};

test("a phone's width shows what a phone shows, and the window's own width comes back", async ({ page }) => {
  await open(page, "Phone");
  await expect(phone(page).getByRole("button", { name: "Menu" })).toBeAttached();
  await expect(phone(page).getByText("Only on wide screens")).toBeHidden();
  // The app's own page is as it was.
  await expect(page.locator("#root").getByText("Prices")).toBeAttached();
  const box = (await screen(page).boundingBox())!;
  const one = await spot(page, "One");
  expect(one.w / box.width).toBeGreaterThan(0.85);
  // The drawn heading has the size the phone's has, not the window's.
  const [drawn, real] = [await spot(page, "Lamps"), await phone(page).getByText("Lamps").evaluate((e) => getComputedStyle(e).fontSize)];
  expect(Number.parseFloat(real)).toBeCloseTo(31.2, 1);
  expect(drawn.h).toBeLessThan(60);
  // What asks for the keys in there doesn't get them.
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("IFRAME");
  await size(page, "Desktop").click();
  await expect(page.locator("iframe[data-pe-frame]")).toHaveCount(0);
  await expect(page.getByText("edits apply to all sizes")).toHaveCount(0);
  await expect(screen(page)).toBeVisible();
});

test("words, sizes and places change at a phone's width, and undo", async ({ page }) => {
  await open(page, "Phone");
  const title = await spot(page, "Lamps");
  await page.mouse.dblclick(title.x + 10, title.y + title.h / 2);
  const words = page.getByRole("textbox", { name: /text/i }).last();
  await words.fill("Lights");
  await words.press("Enter");
  await expect.poll(read, saved).toContain(">Lights</h1>");
  await expect(phone(page).getByText("Lights")).toBeAttached(saved);
  await undo(page);
  await expect(phone(page).getByText("Lamps")).toBeAttached(saved);

  const buy = await spot(page, "Buy now");
  await page.mouse.click(buy.x + 8, buy.y + buy.h / 2);
  const corner = page.locator("[data-resize]").last();
  const c = (await corner.boundingBox())!;
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + 60, c.y + 30, { steps: 6 });
  await page.mouse.up();
  await expect.poll(read, saved).toMatch(/className="[^"]*\bw-\S+[^"]*"[^>]*>\s*Buy now/);
  await expect(status(page).first()).toBeVisible();
  await undo(page);
  // What's under it is back in its place once it has its size again.
  await expect.poll(async () => Math.abs((await spot(page, "Buy now")).h - buy.h), saved).toBeLessThan(1);

  // Stacked on a phone, so it goes by above and below.
  const [one, three] = [await spot(page, "One"), await spot(page, "Three")];
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await page.mouse.move(three.x + 30, three.y + three.h / 2);
  await page.mouse.down();
  await page.mouse.move(one.x + 40, one.y + 5, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => read().indexOf("Three") < read().indexOf("One"), saved).toBe(true);
  await undo(page);
});

test("something new is dropped at a phone's width", async ({ page }) => {
  await open(page, "Phone");
  await page.getByRole("button", { name: "Add element" }).click();
  const tile = (await page.getByRole("button", { name: "Divider: drag it where it goes" }).boundingBox())!;
  const buy = await spot(page, "Buy now");
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.down();
  await page.mouse.move(buy.x + 20, buy.y + 3, { steps: 8 });
  await page.mouse.up();
  await expect.poll(read, saved).toMatch(/<hr[\s\S]*Buy now/);
  await expect(phone(page).locator("hr")).toBeAttached(saved);
  await expect(badge(page, 390)).toBeVisible();
  await undo(page);
});

test("a preview that isn't kept yet goes along to another size and back", async ({ page }) => {
  await page.route("**/__point-edit/ai", (route) =>
    route.fulfill({ json: { ok: true, model: "test", patch: { summary: "Red title", note: "", ops: [{ op: "addClass", classes: ["text-red-600"] }] } } }),
  );
  await open(page, "Phone");
  const title = await spot(page, "Lamps");
  await page.mouse.click(title.x + 10, title.y + title.h / 2);
  const bar = page.getByRole("combobox", { name: "Command bar" });
  await bar.fill("make it red");
  await bar.press("Enter");
  const inFrame = phone(page).getByText("Lamps");
  const own = page.locator("#root h1");
  await expect(inFrame).toHaveClass(/text-red-600/, saved);
  await expect(own).not.toHaveClass(/text-red-600/);
  await size(page, "Desktop").click();
  await expect(own).toHaveClass(/text-red-600/);
  await size(page, "Tablet").click();
  await expect(badge(page, 820)).toBeVisible(saved);
  await expect(inFrame).toHaveClass(/text-red-600/, saved);
  await expect(own).not.toHaveClass(/text-red-600/);
  await size(page, "Desktop").click();
  await page.getByRole("button", { name: /^Discard/ }).first().click();
  await expect(own).not.toHaveClass(/text-red-600/);
});

test("any width, the app's own layouts, and a reload keeps the size", async ({ page }) => {
  // A web font from another site can't be read; what comes after it can.
  await page.route("https://fonts.example/**", (route) => route.fulfill({ body: "b{}", contentType: "text/css" }));
  await page.addInitScript(() =>
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = '@import url("https://fonts.example/a.css"); @media (max-width: 499px) { main { color: red } }';
      document.head.append(style);
    }),
  );
  await open(page, "Phone");
  const width = page.getByLabel("Width in pixels");
  await expect(page.getByLabel("Your app's layouts").locator("option").first()).toHaveText("Up to 499 px");
  await width.fill("700");
  await width.press("Enter");
  await expect(badge(page, 700)).toBeVisible(saved);
  await expect(phone(page).getByText("Only on wide screens")).toBeHidden();
  await page.getByLabel("Your app's layouts").selectOption({ label: "768 to 1023 px" }).catch(async () => {
    // Which others it has goes by the styles the app was built with.
    const labels = await page.getByLabel("Your app's layouts").locator("option").allInnerTexts();
    await page.getByLabel("Your app's layouts").selectOption(labels.find((l) => /(^|\D)768(\D|$)/.test(l) && !/^Up/.test(l))!);
  });
  await expect(badge(page, 820)).toBeVisible(saved);
  await expect(phone(page).getByText("Only on wide screens")).toBeVisible();
  await page.reload();
  await expect(size(page, "Tablet")).toHaveAttribute("aria-pressed", "true", saved);
  await page.getByRole("tab", { name: "Page", exact: true }).click();
  await expect(badge(page, 820)).toBeVisible(saved);
});

test("an app that won't open in a frame says so and stays as it is", async ({ page }) => {
  await open(page);
  // The next page asked for is the frame's.
  await page.route("**/*", (route) =>
    route.request().resourceType() === "document"
      ? route.fulfill({ body: "<p>no</p>", contentType: "text/html", headers: { "X-Frame-Options": "DENY" } })
      : route.fallback(),
  );
  await size(page, "Phone").click();
  await expect(status(page).filter({ hasText: "doesn't allow being opened in a frame" })).toBeVisible(saved);
  await expect(size(page, "Desktop")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("iframe[data-pe-frame]")).toHaveCount(0);
  await expect(screen(page)).toBeVisible();
});

test("an app that opens somewhere else at that size says where", async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) history.replaceState(null, "", "/login");
  });
  await open(page, "Phone");
  await expect(status(page).filter({ hasText: "opened /login instead of /" })).toBeVisible(saved);
});

// ── One size only ─────────────────────────────────────────────────────────────

const layer = (page: Page, name: string | RegExp) => page.getByRole("region", { name: "Layers" }).getByRole("treeitem", { name });
const panel = (page: Page) => page.getByRole("region", { name: "Screen sizes" });
/** How wide something of the app is in a real window of each width, and whether it shows. */
async function widths(page: Page, text: string, at: number[]) {
  const other = await page.context().newPage();
  await other.goto("/");
  const out: Record<number, number> = {};
  for (const width of at) {
    await other.setViewportSize({ width, height: 800 });
    const el = other.getByText(text, { exact: true });
    await expect(el).toBeAttached(saved);
    out[width] = Math.round((await el.boundingBox())?.width ?? 0);
  }
  await other.close();
  return out;
}
const EDGES = [390, 767, 768, 1023, 1024, 1400];
/** Whether the picture has the dark button just where the page has it now: tests can't look inside the picture, but its pixels show. */
async function drawnRight(page: Page) {
  const { x, y, w, h } = await spot(page, "Buy now");
  const shot = (await page.screenshot({ scale: "css" })).toString("base64");
  const dark = await page.evaluate(
    async ([shot, points]) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
      const paper = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      paper.drawImage(image, 0, 0);
      return points.map(([x, y]) => paper.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3).every((c) => c < 90));
    },
    [shot, [[x + 7, y + 8], [x + w - 8, y + 8], [x + w - 8, y + h - 8], [x + 7, y - 8], [x + 7, y + h + 8]]] as const,
  );
  return dark.join();
}
const RIGHT = "true,true,true,false,false";
/** Drags its right edge, and sees that it was the edge. */
async function drag(page: Page, by: number) {
  const edge = page.locator("[data-resize=width]");
  // The picture and its edges follow the page a moment after a change, so not the old ones.
  await expect
    .poll(async () => {
      const [{ x, w }, at] = [await spot(page, "Buy now"), await edge.boundingBox()];
      return at ? Math.abs(at.x + at.width / 2 - x - w) : Infinity;
    }, saved)
    .toBeLessThan(8);
  const c = (await edge.boundingBox())!;
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2 + by, c.y + c.height / 2, { steps: 6 });
  await expect(edge.locator("xpath=..")).toContainText(/px/);
  await page.mouse.up();
}
async function pick(page: Page, name: string | RegExp) {
  if (!(await page.getByRole("region", { name: "Layers" }).isVisible())) await page.getByRole("button", { name: "Layers", exact: true }).click();
  await layer(page, name).click();
  await expect(panel(page)).toBeVisible(saved);
}
const code = (text: string) => new RegExp(`className="([^"]*)"[^>]*>\\s*${text}`).exec(read())?.[1];

test("a size is changed for the phone only, and every other width stays as it was", async ({ page }) => {
  await open(page, "Phone");
  const was = await widths(page, "Buy now", EDGES);
  await pick(page, /Buy now/);
  await panel(page).getByRole("radio", { name: "Only Phone" }).click();
  await expect(page.getByText("390 px · resizing changes Phone only")).toBeVisible();
  await drag(page, 60);
  await expect.poll(() => code("Buy now"), saved).toMatch(/px-4 py-2 text-white max-md:w-\S+$/);
  await expect(status(page).filter({ hasText: "Phone only" })).toBeVisible(saved);
  const now = await widths(page, "Buy now", EDGES);
  for (const w of EDGES) (w < 768 ? expect(now[w]).toBeGreaterThan(was[w] + 20) : expect(now[w]).toBe(was[w]));
  // The picture has it as well, not only the page behind it.
  await expect.poll(() => drawnRight(page), saved).toBe(RIGHT);
  // It says what differs, and a second change goes to the same class.
  await expect(panel(page).getByRole("list", { name: "Its size on each screen" })).toContainText("Phone");
  await expect(panel(page).getByRole("radio", { name: "Only Phone" })).toBeChecked();
  await drag(page, 60);
  await expect.poll(async () => (await widths(page, "Buy now", [390]))[390], saved).toBeGreaterThan(now[390]);
  expect(code("Buy now")!.match(/max-md:w-/g)).toHaveLength(1);
  await panel(page).getByRole("button", { name: "Same as Desktop on Phone" }).click();
  await expect.poll(() => code("Buy now"), saved).not.toMatch(/max-md:w-\d/);
  await expect.poll(() => widths(page, "Buy now", EDGES), saved).toEqual(was);
  for (let i = 0; i < 3; i++) {
    await page.locator("body").press("ControlOrMeta+z");
    await page.waitForTimeout(500);
  }
  await expect.poll(read, saved).toBe(app);
});

test("resizing changes the class that counts at this size, not one that's overruled", async ({ page }) => {
  const own = app.replace('className="rounded bg-slate-900', 'className="w-40 md:w-64 rounded bg-slate-900');
  fs.writeFileSync(APP, own);
  await open(page);
  await pick(page, /Buy now/);
  // It differs by size already, so that's where a change goes.
  await expect(panel(page).getByRole("radio", { name: "Only Desktop" })).toBeChecked(saved);
  await drag(page, 70);
  await expect.poll(() => code("Buy now"), saved).toMatch(/^w-40 md:w-64 .* lg:w-/);
  const now = await widths(page, "Buy now", EDGES);
  expect([now[390], now[767], now[768], now[1023]]).toEqual([160, 160, 256, 256]);
  expect(now[1024]).toBeGreaterThan(300);
  await panel(page).getByRole("radio", { name: "All sizes" }).click();
  await drag(page, -70);
  await expect.poll(() => code("Buy now"), saved).toMatch(/^rounded [^:]* w-\d+$/);
  expect(new Set(Object.values(await widths(page, "Buy now", EDGES))).size).toBe(1);
});

test("a part is hidden on a phone, stays in Layers, and comes back as it was", async ({ page }) => {
  await open(page, "Phone");
  await pick(page, /^Menu/);
  await panel(page).getByRole("button", { name: "Phone" }).click();
  await expect.poll(read, saved).toContain('<nav className="flex gap-4 max-md:hidden">');
  await expect(phone(page).locator("nav")).toBeHidden(saved);
  await expect(page.locator("#root nav")).toBeVisible();
  // What's under it moved up, in the picture too.
  await expect.poll(() => drawnRight(page), saved).toBe(RIGHT);
  await expect(layer(page, /^Menu/).getByRole("switch")).not.toBeChecked(saved);
  // Picked in Layers, though the picture doesn't have it.
  await layer(page, /Buy now/).click();
  await layer(page, /^Menu/).click();
  const on = panel(page).getByRole("button", { name: "Phone" });
  await expect(on).toHaveAttribute("aria-pressed", "false");
  await on.click();
  await expect.poll(read, saved).toBe(app);
  await expect(phone(page).locator("nav")).toBeVisible(saved);
  await expect.poll(() => drawnRight(page), saved).toBe(RIGHT);
  await expect(layer(page, /^Menu/).getByRole("switch")).toBeChecked(saved);

  for (const name of ["Phone", "Tablet", "Desktop"]) {
    await panel(page).getByRole("button", { name }).click();
    await expect(panel(page).getByRole("button", { name })).toHaveAttribute("aria-pressed", "false", saved);
  }
  await expect(panel(page).getByRole("alert")).toContainText("hidden on every size");
  for (const name of ["Desktop", "Tablet", "Phone"]) {
    await panel(page).getByRole("button", { name }).click();
    await expect(panel(page).getByRole("button", { name })).toHaveAttribute("aria-pressed", "true", saved);
  }
  await expect.poll(read, saved).toBe(app);
});

test("what the app hides itself is shown the way it looks elsewhere", async ({ page }) => {
  await open(page, "Phone");
  await pick(page, /Only on wide screens/);
  await expect(panel(page).getByRole("button", { name: "Phone" })).toHaveAttribute("aria-pressed", "false");
  await panel(page).getByRole("button", { name: "Phone" }).click();
  await expect(phone(page).getByText("Only on wide screens")).toBeVisible(saved);
  await undo(page);
});

test("a class that's worked out in code isn't touched, and it says what to do", async ({ page }) => {
  const own = app.replace('className="rounded bg-slate-900', 'className={narrow ? "p-1" : "p-2"} title="rounded bg-slate-900');
  fs.writeFileSync(APP, own);
  await open(page, "Phone");
  await pick(page, /Buy now/);
  await panel(page).getByRole("button", { name: "Phone" }).click();
  await expect(status(page).filter({ hasText: /className is computed.*ask with \/code/ })).toBeVisible(saved);
  expect(read()).toBe(own);
  await expect(panel(page).getByRole("button", { name: "Phone" })).toHaveAttribute("aria-pressed", "true");
});

test("a draft's part is changed for the size the draft is drawn at", async ({ page }) => {
  const name = `E2eSizes${Date.now() % 100000}`;
  await open(page, "Phone");
  const post = (body: object) =>
    page.evaluate(async (body) => {
      const r = await fetch("/__point-edit/compose", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return r.json();
    }, body);
  const { draft } = (await post({ action: "blank", name })) as { draft: { id: string } };
  const draftCode = async () => ((await post({ action: "list" })) as { drafts: { id: string; code: string }[] }).drafts.find((d) => d.id === draft.id)!.code;
  try {
    await post({ action: "element", element: { kind: "heading", className: "text-2xl" }, target: { draftId: draft.id }, position: "inside-end" });
    await page.reload();
    // Drafts are with the cards.
    await page.getByRole("tab", { name: "Components" }).click();
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    const heading = page.getByRole("region", { name: `Draft ${name}, full size` }).locator("[data-frame] h2").first();
    await expect(heading).toBeVisible(saved);
    const handle = page.locator("[data-resize=width]");
    // It's still moving into place as it opens, so until the heading is what's selected.
    await expect(async () => {
      const b = (await heading.boundingBox())!;
      await page.mouse.click(b.x + 10, b.y + b.height / 2);
      await expect(panel(page)).toBeVisible({ timeout: 1_000 });
      await page.waitForTimeout(400);
      const [now, grip] = [(await heading.boundingBox())!, (await handle.boundingBox())!];
      expect(Math.abs(grip.height - now.height)).toBeLessThan(4);
      expect(Math.abs(grip.x + grip.width / 2 - now.x - now.width)).toBeLessThan(8);
    }).toPass(saved);
    // The page is shown as on a phone, but the draft isn't.
    await panel(page).getByRole("radio", { name: "Only Desktop" }).click();
    const box = (await heading.boundingBox())!;
    const edge = (await handle.boundingBox())!;
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x - 90, edge.y + edge.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(draftCode, saved).toMatch(/text-2xl[^"]* lg:w-/);
    // There's no heading for a moment while the draft is redrawn.
    await expect.poll(async () => (await heading.boundingBox())?.width ?? Infinity, saved).toBeLessThan(box.width - 40);
    // Once the draft is redrawn with it.
    await expect(panel(page).getByRole("list", { name: "Its size on each screen" })).toBeVisible(saved);
    await panel(page).getByRole("button", { name: "Show on Phone" }).click();
    await expect.poll(draftCode, saved).toContain("max-md:hidden");
    await expect(heading).toBeVisible();
    expect(read()).toBe(app);
  } finally {
    await post({ action: "discard", draftId: draft.id });
  }
});

test("the eye in Layers switches a part off everywhere, and on again as it was", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const eye = (name: RegExp) => layer(page, name).getByRole("switch");
  // On every row, without pointing at it or selecting it.
  await expect(eye(/^Menu/)).toBeChecked(saved);
  await expect(eye(/^Menu/)).toBeVisible();
  await eye(/^Menu/).click();
  await expect.poll(read, saved).toContain('<nav className="flex gap-4 !hidden">');
  await expect(eye(/^Menu/)).not.toBeChecked(saved);
  await expect(page.locator("#root nav")).toBeHidden(saved);
  await expect(status(page)).toContainText("Hidden: the");
  await size(page, "Phone").click();
  await expect(phone(page).locator("nav")).toBeHidden(saved);
  await eye(/^Menu/).click();
  await expect.poll(read, saved).toBe(app);
  await expect(phone(page).locator("nav")).toBeVisible(saved);
  await expect(eye(/^Menu/)).toBeChecked(saved);
  // Off and undone.
  await eye(/Buy now/).click();
  await expect.poll(read, saved).toMatch(/className="[^"]*!hidden[^"]*">Buy now/);
  await expect(phone(page).getByText("Buy now")).toBeHidden(saved);
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(read, saved).toBe(app);
});

test("the eye answers at once, and shows a part together with what hides it", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const eye = (name: RegExp) => layer(page, name).first().getByRole("switch");
  await expect(eye(/^Menu/)).toBeChecked(saved);
  if ((await layer(page, /^Link/).count()) === 0) await layer(page, /^Menu/).getByRole("button", { name: "Unfold" }).click();
  // The answer from the server comes late.
  await page.route("**/__point-edit/**", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  const at = Date.now();
  await eye(/^Menu/).click();
  await expect(eye(/^Menu/)).not.toBeChecked({ timeout: 700 });
  // What's in it can't be seen either.
  await expect(eye(/^Link/)).not.toBeChecked({ timeout: 700 });
  // Nor on the page itself, before anything is written.
  await expect(page.locator("#root nav")).toBeHidden({ timeout: 300 });
  expect(read()).toBe(app);
  expect(Date.now() - at).toBeLessThan(1500);
  await expect.poll(read, saved).toContain('<nav className="flex gap-4 !hidden">');
  await expect(eye(/^Link/)).toHaveAttribute("title", /and the Menu it's in/, saved);
  // On and off faster than it's written: the last click counts.
  await eye(/^Link/).click();
  await eye(/^Menu/).click();
  await eye(/^Menu/).click();
  await expect(eye(/^Menu/)).toBeChecked();
  await page.waitForTimeout(6000);
  expect(read()).toBe(app);
  await expect(eye(/^Menu/)).toBeChecked();
  await expect(eye(/^Link/)).toBeChecked();
  await expect(page.locator("#root nav")).toBeVisible();
  // Nothing of the preview stays behind.
  await expect(page.locator("#root nav")).not.toHaveAttribute("style");

  // When it can't be written, the page goes back and it says why.
  await page.unrouteAll();
  await page.route("**/__point-edit/**", (route) =>
    route.request().postData()?.includes('"do":"size"') ? route.fulfill({ json: { ok: false, reason: "error", error: "The disk is full." } }) : route.continue(),
  );
  await eye(/^Menu/).click();
  await expect(status(page)).toContainText("The disk is full.");
  await expect(page.locator("#root nav")).toBeVisible(saved);
  await expect(eye(/^Menu/)).toBeChecked();
});
