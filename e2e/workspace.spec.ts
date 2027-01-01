import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Dev Mode as it opens for someone new: the page itself, to click and change.
const WELCOME = path.resolve(process.env.PE_TEST_APP!, "src/components/Welcome.tsx");
const original = fs.readFileSync(WELCOME, "utf8");
const welcome = () => fs.readFileSync(WELCOME, "utf8");
const saved = { timeout: 15_000 };

test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  if (welcome() !== original) fs.writeFileSync(WELCOME, original);
});

const dock = (page: Page) => page.getByRole("dialog", { name: "Point and Edit inspector" });
const hint = (page: Page) => page.getByRole("region", { name: "How to edit" });
const picture = (page: Page) => page.locator("[data-screen]");
const list = (page: Page) => page.getByRole("dialog", { name: "Add", exact: true });
const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });

async function open(page: Page) {
  await page.goto("/?pointedit");
  await expect(picture(page)).toBeVisible(saved);
  await expect(page.getByRole("tab", { name: "Page", exact: true })).toHaveAttribute("aria-selected", "true");
}
/** Where a button of the app shows in the page being edited. */
async function button(page: Page, text: string) {
  const r = await page.evaluate((text) => {
    const top = document.querySelector("#root > *")!.getBoundingClientRect();
    const r = [...document.querySelectorAll("#root button")].find((b) => b.textContent === text)!.getBoundingClientRect();
    return { x: (r.left - top.left) / top.width, y: (r.top - top.top) / top.height, w: r.width / top.width, h: r.height / top.height };
  }, text);
  const s = (await picture(page).boundingBox())!;
  return { x: s.x + r.x * s.width, y: s.y + r.y * s.height, w: r.w * s.width, h: r.h * s.height };
}
async function click(page: Page, text: string) {
  const b = await button(page, text);
  await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
  await expect(dock(page)).toContainText(text);
}

test("the page is there first, and stays where it is when something is clicked", async ({ page }) => {
  await open(page);
  await expect(page.locator("[data-card]")).toHaveCount(0);
  await expect(hint(page)).toBeVisible();
  const before = await picture(page).boundingBox();
  await click(page, "Read the docs");
  await expect(hint(page)).toBeHidden();
  // The demo's own steps may make the page a little taller: it's the place that stays.
  const { x, y, width } = before!;
  expect(await picture(page).boundingBox()).toMatchObject({ x, y, width });
  await page.keyboard.press("Escape");
  await expect(dock(page)).toBeHidden();
  await expect(hint(page)).toBeVisible();
  await expect(picture(page)).toBeVisible();

  // The cards are one tab away, and it's remembered.
  await page.getByRole("tab", { name: "Components" }).click();
  await expect(page.locator("[data-card]").first()).toBeVisible();
  await page.reload();
  await expect(page.locator("[data-card]").first()).toBeVisible(saved);
  await page.getByRole("tab", { name: "Page", exact: true }).click();
  await expect(picture(page)).toBeVisible();
});

test("+ between two parts adds what's typed there, and selects it", async ({ page }) => {
  await open(page);
  const docs = await button(page, "Read the docs");
  await page.mouse.move(docs.x - 3, docs.y + docs.h / 2, { steps: 4 });
  await page.getByRole("button", { name: "Add something here" }).click();
  await expect(list(page)).toContainText("Goes before the button “Read the docs”");
  await page.keyboard.type("butt");
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("Added the Button before", saved);
  expect(welcome()).toMatch(/New project\s*<\/button>\s*<button[^>]*>[^<]*<\/button>\s*<button[^>]*>\s*Read the docs/);
  await expect(dock(page)).toContainText(/Button “(?!Read the docs)/, saved);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
});

test("@ adds after what's selected, from the page and from the command bar", async ({ page }) => {
  await open(page);
  await click(page, "Read the docs");
  await page.keyboard.press("@");
  await expect(list(page)).toContainText("Goes after the button “Read the docs”");
  await page.keyboard.press("Escape");
  await expect(list(page)).toBeHidden();
  await expect(dock(page)).toBeVisible();

  await page.getByRole("combobox", { name: "Command bar" }).pressSequentially("@");
  await expect(page.getByRole("combobox", { name: "What to add" })).toBeFocused();
  await page.keyboard.type("link");
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("Added the Link after", saved);
  expect(welcome()).toMatch(/Read the docs\s*<\/button>\s*<a /);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
});

test("a selected part is dragged to its new place without another button first", async ({ page }) => {
  await open(page);
  await click(page, "Read the docs");
  const [from, to] = [await button(page, "Read the docs"), await button(page, "New project")];
  await page.mouse.move(from.x + from.w / 2, from.y + from.h / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 6, to.y + to.h / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => welcome().indexOf("Read the docs") < welcome().indexOf("New project"), saved).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
  await expect.poll(async () => (await button(page, "New project")).x < (await button(page, "Read the docs")).x, saved).toBe(true);

  // Undone, it's still there to move with the keyboard.
  await click(page, "Read the docs");
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => welcome().indexOf("Read the docs") < welcome().indexOf("New project"), saved).toBe(true);
});

test("a part is resized on the page by its corner", async ({ page }) => {
  await open(page);
  await click(page, "Read the docs");
  const b = await button(page, "Read the docs");
  // Its handle is drawn a moment after the click.
  await expect.poll(async () => Math.abs(((await page.locator('[data-outline="selected"]').boundingBox())?.x ?? 0) - b.x), saved).toBeLessThan(3);
  await page.mouse.move(b.x + b.w, b.y + b.h);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w + 40, b.y + b.h + 20, { steps: 8 });
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/<button[^>]*\bw-[^>]*>\s*Read the docs/);
});

test("the left side holds one panel at a time, folds to its strip, and is remembered", async ({ page }) => {
  await open(page);
  const strip = (name: string) => page.getByRole("button", { name, exact: true });
  await strip("Layers").click();
  await expect(page.getByRole("region", { name: "Layers" })).toBeVisible();
  await strip("Styles").click();
  await expect(page.getByRole("region", { name: "Layers" })).toBeHidden();
  await expect(page.getByRole("region", { name: "Design system" })).toContainText("indigo-600", saved);
  await strip("Pages").click();
  await expect(page.getByRole("region", { name: "Pages" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Pages" })).toBeVisible(saved);
  await strip("Pages").click();
  await expect(page.getByRole("region", { name: "Pages" })).toBeHidden();
  // A click in it adds after what's selected.
  await click(page, "Read the docs");
  await strip("Add element").click();
  await page.getByRole("button", { name: "Badge: drag it where it goes" }).click();
  await expect.poll(welcome, saved).toMatch(/Read the docs\s*<\/button>\s*<span /);
});

test("Preview is only the app: it takes the clicks and the keys", async ({ page }) => {
  await open(page);
  await click(page, "Read the docs");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(picture(page)).toHaveCount(0);
  await expect(dock(page)).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Command bar" })).toHaveCount(0);
  const heard = page.evaluate(() => new Promise((r) => document.querySelector("#root")!.addEventListener("click", (e) => r((e.target as Element).textContent), { once: true })));
  await page.locator("#root").getByRole("button", { name: "New project" }).click();
  expect(await heard).toBe("New project");
  await expect(dock(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(picture(page)).toBeVisible(saved);
});

test("a draft's card goes anywhere on the board, and over a component's card it's used there", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Components" }).click();
  await page.getByRole("button", { name: "Add element", exact: true }).click();
  await page.getByRole("button", { name: "New component" }).click();
  const composer = page.getByRole("region", { name: "New component" });
  await composer.getByRole("textbox", { name: "Name" }).fill("E2eMoved");
  await composer.getByRole("button", { name: "Start blank" }).click();
  const card = page.getByRole("article", { name: "Draft E2eMoved" });
  await expect(card).toBeVisible(saved);
  await page.waitForTimeout(600);
  let from = { x: 0, y: 0 };
  const drag = async (to: (b: { x: number; y: number }) => { x: number; y: number }) => {
    const b = (await card.boundingBox())!;
    const name = (await card.getByText("E2eMoved").first().boundingBox())!;
    from = { x: name.x + name.width / 2, y: name.y + name.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    const at = to(from);
    await page.mouse.move(at.x, at.y, { steps: 8 });
    await page.mouse.up();
    return b;
  };
  const was = await drag((b) => ({ x: b.x + 40, y: b.y + 120 }));
  const now = (await card.boundingBox())!;
  expect({ x: Math.round(now.x - was.x), y: Math.round(now.y - was.y) }).toEqual({ x: 40, y: 120 });

  const target = (await page.locator("[data-card]").filter({ hasText: "Welcome" }).first().boundingBox())!;
  await drag(() => ({ x: target.x + target.width / 2, y: target.y + target.height / 2 }));
  await expect(page.getByRole("dialog", { name: "Link E2eMoved to Welcome" })).toBeVisible();
  // It's back where it was put.
  const back = (await card.boundingBox())!;
  expect(Math.abs(back.x - now.x)).toBeLessThan(3);
});

test("the outline is on the part, also for what stays put while the page scrolls", async ({ page }) => {
  // The picture's own elements can be looked at then.
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, { ...init, mode: "open" });
      Object.defineProperty(this, "__root", { value: root, configurable: true });
      return root;
    };
  });
  await page.goto("/");
  await expect(page.getByText("Read the docs")).toBeVisible(saved);
  fs.writeFileSync(
    WELCOME,
    original.replace(/(<section[^>]*>)/, '$1\n      <p className="fixed bottom-6 right-6 z-10">Stays low</p>\n      <p className="sticky bottom-2">Stays in view</p>'),
  );
  await expect(page.getByText("Stays low")).toBeVisible(saved);
  await page.evaluate(() => scrollTo({ top: 500, behavior: "instant" }));
  await page.keyboard.press("Shift+D");
  await expect(picture(page)).toBeVisible(saved);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const find = page.getByPlaceholder("Find a layer");
  const layers = page.getByRole("tree", { name: "Layers of what's open" }).getByRole("treeitem");
  /** How far the outline is from the same part in the picture. */
  const off = (css: string, text: string) =>
    page.evaluate(
      ([css, text]) => {
        const all: Element[] = [];
        const walk = (root: ParentNode) => root.querySelectorAll("*").forEach((e) => { all.push(e); const inside = (e as { __root?: ShadowRoot }).__root; if (inside) walk(inside); });
        walk(document);
        const outline = all.find((e) => e.getAttribute("data-outline") === "selected");
        // Drawn in a root of its own, in the one of Dev Mode.
        const drawn = all.find((e) => e.matches(css!) && (e.textContent ?? "").includes(text!) && (e.getRootNode() as ShadowRoot).host?.getRootNode() instanceof ShadowRoot);
        if (!outline || !drawn) return `${outline ? "" : "no outline "}${drawn ? "" : "not drawn"}`;
        const [a, b] = [outline.getBoundingClientRect(), drawn.getBoundingClientRect()];
        return Math.round(Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.width - b.width), Math.abs(a.height - b.height)));
      },
      [css, text],
    );
  for (const [search, css, text] of [
    ["Sidebar", "aside", "Acme"],
    ["Console", "aside a span:last-child", "Console"],
    ["Stays low", "p", "Stays low"],
    ["Stays in view", "p", "Stays in view"],
  ] as const) {
    await find.fill(search);
    await layers.filter({ hasText: search }).last().click();
    await expect.poll(() => off(css, text), { message: search, ...saved }).toBeLessThanOrEqual(3);
    // Scrolling over a panel doesn't move it.
    await page.mouse.move(120, 700);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(200);
    expect(await off(css, text), search).toBeLessThanOrEqual(3);
  }
  // Back in the app, it's where it was.
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(500);
});

test("the picture shows a switched part at once, not when it's written", async ({ page }) => {
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, { ...init, mode: "open" });
      Object.defineProperty(this, "__root", { value: root, configurable: true });
      return root;
    };
  });
  await open(page);
  // Nothing is written here: the answer is late, and a no.
  await page.route("**/__point-edit/**", async (route) => {
    if (!route.request().postData()?.includes('"do":"size"')) return route.continue();
    await new Promise((r) => setTimeout(r, 2000));
    await route.fulfill({ json: { ok: false, reason: "error", error: "Not now." } });
  });
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Show Topbar" })).toBeChecked(saved);
  await page.waitForTimeout(1500);
  const took = await page.evaluate(async () => {
    const find = (css: string, ok: (e: Element) => boolean, root: ParentNode = document): Element | undefined => {
      for (const e of root.querySelectorAll("*")) {
        if (e.matches(css) && ok(e)) return e;
        const inside = (e as { __root?: ShadowRoot }).__root;
        const found = inside && find(css, ok, inside);
        if (found) return found;
      }
    };
    const drawn = () => {
      const e = find("header", (h) => h.getRootNode() !== document && h.textContent!.includes("All systems"));
      return Boolean(e?.getBoundingClientRect().height);
    };
    if (!drawn()) return -1;
    const from = performance.now();
    (find('[role="switch"]', (e) => e.getAttribute("aria-label") === "Show Topbar") as HTMLElement).click();
    while (drawn() && performance.now() - from < 5000) await new Promise(requestAnimationFrame);
    return performance.now() - from;
  });
  expect(took).toBeGreaterThan(0);
  expect(took).toBeLessThan(500);
});

test("the page view closes to the board of components, also with something selected, and opens again", async ({ page }) => {
  await open(page);
  const cards = page.locator("[data-card]");
  for (const select of [false, true]) {
    if (select) await click(page, "Read the docs");
    await page.getByRole("button", { name: "Close the page view" }).click();
    await expect(picture(page)).toBeHidden();
    await expect(cards.first()).toBeVisible();
    expect(await cards.count()).toBeGreaterThan(5);
    await expect(page.getByRole("tab", { name: "Components" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("tab", { name: "Page", exact: true }).click();
    await expect(picture(page)).toBeVisible();
  }
  // From the preview it's Edit, then the same.
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(picture(page)).toBeHidden();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Close the page view" }).click();
  await expect(cards.first()).toBeVisible();
});

const panel = (page: Page, side: "left" | "right") => page.getByRole("separator", { name: `Resize the ${side} panel` });
const pageView = (page: Page) => page.getByRole("region", { name: /full size$/ });
const wide = (page: Page, part: string) => page.getByRole("button", { name: `Maximize the ${part}` });
/** Where the three of them start and end. */
async function three(page: Page) {
  const left = (await page.getByRole("region", { name: "Elements" }).boundingBox())!;
  const middle = (await pageView(page).boundingBox())!;
  const right = (await hint(page).or(dock(page)).first().boundingBox())!;
  // They never overlap, and end where the window does.
  expect(left.x + left.width).toBeLessThan(middle.x);
  expect(middle.x + middle.width).toBeLessThan(right.x);
  expect(Math.round(right.x + right.width)).toBe(1424);
  return [left, middle, right].map((b) => Math.round(b.width));
}

test("one panel is maximized, and the other two make room for it", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add element" }).click();
  const usual = await three(page);
  for (const [i, part] of (["left panel", "page", "right panel"] as const).entries()) {
    await wide(page, part).click();
    const now = await three(page);
    expect(now[i], part).toBeGreaterThan(usual[i]);
    for (const other of [0, 1, 2].filter((n) => n !== i)) expect(now[other], `${part}: ${other}`).toBeLessThan(usual[other]);
    if (process.env.SHOT) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SHOT}/wide-${i}.png` }));
    await wide(page, part).click();
    expect(await three(page)).toEqual(usual);
  }
  // It stays through a selection and a reload, and what's clicked is still what's there.
  await wide(page, "right panel").click();
  await page.waitForTimeout(300);
  await click(page, "Read the docs");
  const [, , right] = await three(page);
  expect(right).toBeGreaterThan(usual[2]);
  await page.reload();
  await expect(picture(page)).toBeVisible(saved);
  await expect(wide(page, "right panel")).toHaveAttribute("aria-pressed", "true");
});

test("a panel is dragged wider or narrower, by its edge or with the arrow keys", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Add element" }).click();
  const usual = await three(page);
  const drag = async (side: "left" | "right", by: number) => {
    const b = (await panel(page, side).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 200);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + by, b.y + 200, { steps: 6 });
    await page.mouse.up();
  };
  await drag("left", 100);
  expect(await three(page)).toEqual([usual[0] + 100, usual[1] - 100, usual[2]]);
  await drag("right", -60);
  expect(await three(page)).toEqual([usual[0] + 100, usual[1] - 160, usual[2] + 60]);
  // Too far: the other panel gives, and then it stops.
  await drag("left", 900);
  const far = await three(page);
  expect(far[1]).toBeGreaterThanOrEqual(330);
  await page.reload();
  await expect(picture(page)).toBeVisible(saved);
  expect(await three(page)).toEqual(far);
  await panel(page, "left").dblclick();
  expect(await three(page)).toEqual(usual);
  await panel(page, "right").focus();
  await page.keyboard.press("ArrowLeft");
  expect(await three(page)).toEqual([usual[0], usual[1] - 24, usual[2] + 24]);
});

test("what's described in Add is sent with Enter or its button, to go by what's selected", async ({ page }) => {
  const sent: { request?: string; any?: boolean; position?: string }[] = [];
  await page.route("**/__point-edit/compose", async (route) => {
    const body = route.request().postDataJSON();
    if (body.action !== "element") return route.fallback();
    sent.push(body);
    await route.fulfill({ status: 422, json: { ok: false, error: "No AI here" } });
  });
  await open(page);
  await click(page, "Read the docs");
  await page.getByRole("button", { name: "Add element" }).click();
  const field = page.getByRole("textbox", { name: "Describe what to add (uses AI)" });
  await field.click();
  await page.keyboard.type("a Save button @ the end");
  await expect(page.getByText("Goes after the button “Read the docs”")).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/ask.png` });
  await page.keyboard.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ request: "a Save button @ the end", any: true, position: "after" });
  await expect(field).toHaveValue("");
  await expect(page.getByText("No AI here")).toBeVisible();

  await field.fill("a second one");
  await page.getByRole("button", { name: "Add it with AI" }).click();
  await expect.poll(() => sent.length).toBe(2);
});

test("a message is on top, and closes by itself unless the pointer is on it", async ({ page }) => {
  await open(page);
  await click(page, "Read the docs");
  await page.getByRole("button", { name: "Add element" }).click();
  await page.getByRole("button", { name: "Text: drag it where it goes" }).click();
  const toast = page.locator(".pe-toast");
  await expect(toast).toContainText("Added the Text", saved);
  const line = toast.locator('[data-toast-line="closing"]');
  await expect(line).toBeVisible();
  const at = (await toast.boundingBox())!;
  expect(at.y).toBeLessThan(140);
  const view = (await pageView(page).boundingBox())!;
  // In the middle, or beside the toolbar where that takes more room: how wide it is depends on the system's font.
  const tools = (await page.getByRole("toolbar", { name: "Canvas tools" }).boundingBox())!;
  const from = tools.x + tools.width + 12;
  const middle = Math.max(view.x + view.width / 2, from + Math.min(460, view.x + view.width - from) / 2);
  expect(Math.abs(at.x + at.width / 2 - middle)).toBeLessThan(3);
  expect(at.x).toBeGreaterThan(tools.x + tools.width);
  await page.waitForTimeout(700);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/toast.png` });
  // The pointer holds it.
  await toast.hover();
  const held = (await line.boundingBox())!.width;
  await page.waitForTimeout(600);
  expect((await line.boundingBox())!.width).toBeCloseTo(held, 0);
  await page.mouse.move(5, 895);
  await expect(toast).toBeHidden({ timeout: 11_000 });
});

test("a button opened by itself is moved on the page, where there is somewhere to move it", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Elements" }).click();
  const openCard = async (text: string) => {
    const card = page.getByRole("treeitem", { name: "Button" }).filter({ hasText: text });
    await card.dblclick();
    await expect(picture(page)).toBeVisible();
  };
  await openCard("Read the docs");
  await expect(pageView(page).getByRole("button", { name: "Move", exact: true })).toBeDisabled();
  // Dragged here, it doesn't look as if it moved.
  const before = (await picture(page).boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 80, before.y + before.height / 2 + 60, { steps: 5 });
  await page.mouse.up();
  expect(await picture(page).boundingBox()).toEqual(before);
  await expect(status(page)).toContainText("is shown by itself here");
  await page.getByRole("button", { name: "Move it on the page" }).click();
  await expect(page.getByRole("tab", { name: "Page", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(dock(page)).toContainText("Read the docs");
  await expect(pageView(page).getByRole("button", { name: "Move", exact: true })).toBeEnabled();
  await expect(status(page)).toContainText("Now drag");
  const docs = await button(page, "Read the docs");
  const first = await button(page, "New project");
  await page.mouse.move(docs.x + docs.w / 2, docs.y + docs.h / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + 3, first.y + first.h / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(welcome, saved).toMatch(/Read the docs[\s\S]*New project/);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome, saved).toBe(original);
});

test("something far down the page is brought into view to be moved", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Elements" }).click();
  await page.getByRole("treeitem", { name: "Button" }).filter({ hasText: "Save changes" }).dblclick();
  const it = (await picture(page).boundingBox())!;
  await page.mouse.move(it.x + it.width / 2, it.y + it.height / 2);
  await page.mouse.down();
  await page.mouse.move(it.x + it.width / 2 + 40, it.y + it.height / 2, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Move it on the page" }).click();
  await expect(dock(page)).toContainText("Save changes");
  await expect
    .poll(async () => {
      const view = (await pageView(page).boundingBox())!;
      const at = await button(page, "Save changes");
      return at.y > view.y + 44 && at.y + at.h < view.y + view.height;
    })
    .toBe(true);
});

test("screen sizes are for the page, and not for one part by itself", async ({ page }) => {
  await open(page);
  const sizes = page.getByRole("group", { name: "Screen size" });
  await sizes.getByRole("button", { name: "Phone" }).click();
  await expect(page.locator("iframe[data-pe-frame]")).toBeAttached();
  await expect(sizes).toHaveAttribute("aria-busy", "false", saved);
  await page.getByRole("tab", { name: "Elements" }).click();
  await page.getByRole("treeitem", { name: "Button" }).filter({ hasText: "Save changes" }).dblclick();
  await expect(picture(page)).toBeVisible(saved);
  await expect(sizes).toHaveCount(0);
  await expect(dock(page)).toContainText("Save changes");
  await expect(dock(page)).toContainText("Size and spacing", saved);
  await expect(dock(page).getByRole("region", { name: "Screen sizes" })).toHaveCount(0);
  await expect(page.locator("iframe[data-pe-frame]")).toHaveCount(0);
  await page.getByRole("tab", { name: "Page", exact: true }).click();
  await expect(sizes.getByRole("button", { name: "Desktop" })).toHaveAttribute("aria-pressed", "true");
});
