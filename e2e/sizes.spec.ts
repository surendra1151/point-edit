import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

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
  await page.goto("/?pointedit");
  await page.getByRole("button", { name: "Open the whole page" }).click(saved);
  await expect(screen(page)).toBeVisible(saved);
  if (!at) return;
  await size(page, at).click();
  await expect(badge(page, at === "Phone" ? 390 : 820)).toBeVisible(saved);
}
/** Where words of the page show in the open picture. */
async function spot(page: Page, text: string) {
  // The view moves to the new size first.
  await page.waitForTimeout(400);
  const r = await phone(page)
    .getByText(text, { exact: true })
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
  await page.getByRole("button", { name: "Open the whole page" }).click();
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
