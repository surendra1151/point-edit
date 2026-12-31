import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Deleting, duplicating, retyping and resizing on the preview write real files; they're put back afterwards.
const at = (file: string) => path.resolve(process.env.PE_TEST_APP!, "src", file);
const WELCOME = at("components/Welcome.tsx");
const FILES = [WELCOME, at("App.tsx"), at("components/ProjectGrid.tsx"), at("components/Stats.tsx"), at("components/Sidebar.tsx")].map((file) => ({
  file,
  code: fs.readFileSync(file, "utf8"),
}));
const welcome = () => fs.readFileSync(WELCOME, "utf8");
const original = FILES[0].code;

test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  for (const { file, code } of FILES) if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== code) fs.writeFileSync(file, code);
});

const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const warning = (page: Page) => page.getByRole("alertdialog", { name: /^Delete / });
const confirmDelete = async (page: Page) => {
  await expect(warning(page)).toContainText("can't be undone", { timeout: 15_000 });
  await warning(page).getByRole("button", { name: "Delete", exact: true }).click();
};
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Layout" });

async function openFull(page: Page, name: string) {
  await page.goto("/?pointedit");
  await page
    .getByRole("treeitem", { name, exact: true })
    .first()
    .getByRole("button", { name: `Select ${name}` })
    .click();
  const full = page.getByRole("region", { name: `${name}, full size` });
  await expect(full.locator("[data-screen]")).toBeVisible();
  return full;
}

/** Where a live-page element shows in the preview of `root`. */
async function spot(page: Page, root: string, selector: string, text?: string) {
  const at = await page.evaluate(
    ([root, selector, text]) => {
      const top = Array.from(document.querySelectorAll(root)).find((e) => !e.closest("[data-point-edit-overlay]"))!;
      const el = Array.from(top.querySelectorAll(selector)).find((e) => !text || e.textContent === text)!;
      const o = top.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return {
        x: (r.left - o.left) / o.width,
        y: (r.top - o.top) / o.height,
        w: r.width / o.width,
        h: r.height / o.height,
        px: r.width,
      };
    },
    [root, selector, text] as const,
  );
  const s = (await page.locator("[data-screen]").boundingBox())!;
  return { x: s.x + at.x * s.width, y: s.y + at.y * s.height, w: at.w * s.width, h: at.h * s.height, px: at.px };
}
const SECTION = "section:has(> h2.text-3xl)";

test("Delete takes the selected part out of the code at once, and Cmd+Z and Undo bring it back", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await page.mouse.click(docs.x + 20, docs.y + 10);
  await page.keyboard.press("Delete");
  await expect(warning(page)).toContainText("can't be undone", { timeout: 15_000 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/warning-part.png` });
  await warning(page).getByRole("button", { name: "Cancel" }).click();
  expect(welcome()).toBe(original);
  await page.keyboard.press("Delete");
  await confirmDelete(page);
  await expect(status(page)).toContainText("Deleted the button", { timeout: 15_000 });
  expect(welcome()).not.toContain("Read the docs");
  expect(welcome()).toContain("New project");
  await expect(page.getByRole("button", { name: "Read the docs" })).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/delete.png` });

  await page.keyboard.press("ControlOrMeta+z");
  await expect(status(page)).toContainText("Undone");
  expect(welcome()).toBe(original);

  // Two quick ones, by key and by button: each hits its own part.
  await expect(page.getByRole("button", { name: "Read the docs" })).toBeAttached();
  await page.waitForTimeout(500);
  await page.mouse.click(docs.x + 20, docs.y + 10);
  await page.keyboard.press("Backspace");
  await confirmDelete(page);
  await expect(status(page)).toContainText("Deleted the button", { timeout: 15_000 });
  const text = await spot(page, SECTION, "p");
  await page.mouse.click(text.x + 20, text.y + 5);
  await toolbar(page).getByRole("button", { name: "Delete" }).click();
  await confirmDelete(page);
  await expect(status(page)).toContainText("Deleted the text", { timeout: 15_000 });
  expect(welcome()).not.toContain("Read the docs");
  expect(welcome()).not.toContain("Three deploys");
  expect(welcome()).toContain("New project");
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect.poll(welcome).toContain("Three deploys");
  await expect(full).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome).toBe(original);
});

test("a whole component can leave the page and keep its file; what a list makes loses only its item", async ({ page }) => {
  await openFull(page, "Welcome");
  await page.keyboard.press("Delete");
  // Nothing happens until the warning is answered; Escape closes only that.
  await expect(warning(page)).toContainText("lose the component entirely", { timeout: 15_000 });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/warning.png` });
  await expect(warning(page).getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(warning(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Welcome, full size" })).toBeVisible();
  expect(fs.readFileSync(FILES[1].file, "utf8")).toBe(FILES[1].code);

  await page.keyboard.press("Delete");
  await warning(page).getByRole("button", { name: "Remove from page" }).click();
  await expect(status(page)).toContainText("Removed Welcome from the page", { timeout: 15_000 });
  const app = fs.readFileSync(FILES[1].file, "utf8");
  expect(app).not.toContain("<Welcome />");
  expect(app).not.toContain("import Welcome");
  expect(welcome()).toBe(original);
  await expect(page.getByRole("region", { name: "Welcome, full size" })).toHaveCount(0);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => fs.readFileSync(FILES[1].file, "utf8")).toBe(FILES[1].code);

  await openFull(page, "ProjectCard");
  await page.keyboard.press("Delete");
  // The first card is Atlas's: it goes from the data, and the component stays for the others.
  await expect(warning(page)).toContainText("the list PROJECTS in your code, which has 6 items now", { timeout: 15_000 });
  await confirmDelete(page);
  await expect(status(page)).toContainText("Deleted the item from PROJECTS", { timeout: 15_000 });
  expect(fs.readFileSync(FILES[2].file, "utf8")).toBe(FILES[2].code.replace(/ *\{ name: "Atlas".*\n/, ""));
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(() => fs.readFileSync(FILES[2].file, "utf8"), { timeout: 15_000 }).toBe(FILES[2].code);
});

test("from the card's menu a component goes with its file, and Undo brings both back", async ({ page }) => {
  await page.goto("/?pointedit");
  await page.getByRole("button", { name: "Actions for Welcome" }).click();
  await page.getByRole("dialog", { name: "Actions for Welcome" }).getByRole("button", { name: "Delete Welcome" }).click();
  await warning(page).getByRole("button", { name: "Delete file too" }).click();
  await expect(status(page)).toContainText("Deleted Welcome and Welcome.tsx", { timeout: 15_000 });
  expect(fs.existsSync(WELCOME)).toBe(false);
  expect(fs.readFileSync(FILES[1].file, "utf8")).not.toMatch(/<Welcome|components\/Welcome/);
  await expect(page.getByRole("treeitem", { name: "Welcome", exact: true })).toHaveCount(0);
  await page.waitForTimeout(1000);
  await expect(page.locator("vite-error-overlay")).toHaveCount(0);

  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("treeitem", { name: "Welcome", exact: true })).toBeVisible({ timeout: 15_000 });
  expect(welcome()).toBe(original);
  expect(fs.readFileSync(FILES[1].file, "utf8")).toBe(FILES[1].code);
});

test("the root can't be deleted, from its menu or by key", async ({ page }) => {
  await page.goto("/?pointedit");
  await page.getByRole("button", { name: "Actions for App" }).click();
  const menu = page.getByRole("dialog", { name: "Actions for App" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("button", { name: /Delete/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openFull(page, "App");
  await expect(toolbar(page).getByRole("button", { name: /Delete/ })).toHaveCount(0);
  await page.keyboard.press("Delete");
  await expect(status(page)).toContainText("root of the page");
  expect(fs.readFileSync(FILES[1].file, "utf8")).toBe(FILES[1].code);
});

test("a narrow window keeps the delete button in reach, and a draft goes with Undo", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  const name = `E2eGone${Date.now() % 100000}`;
  await page.goto("/?pointedit");
  const post = (body: object) =>
    page.evaluate(
      async (body) =>
        (
          await fetch("/__point-edit/compose", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          })
        ).json(),
      body,
    );
  const ids = async () => ((await post({ action: "list" })) as { drafts: { id: string }[] }).drafts.map((d) => d.id);
  const { draft } = (await post({ action: "blank", name })) as { draft: { id: string } };
  try {
    await page.reload();
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    const full = page.getByRole("region", { name: `Draft ${name}, full size` });
    await toolbar(page)
      .getByRole("button", { name: `Delete ${name}` })
      .click();
    await confirmDelete(page);
    await expect(status(page)).toContainText(`Deleted the draft ${name}`, { timeout: 15_000 });
    await expect(full).toHaveCount(0);
    expect(await ids()).not.toContain(draft.id);
    await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: `Open ${name} full size` })).toBeVisible({ timeout: 15_000 });
    expect(await ids()).toContain(draft.id);
    // And by key.
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    await expect(full).toBeVisible();
    await page.keyboard.press("Delete");
    await confirmDelete(page);
    await expect(full).toHaveCount(0, { timeout: 15_000 });
    expect(await ids()).not.toContain(draft.id);
  } finally {
    await post({ action: "discard", draftId: draft.id });
  }
});

test("double-click retypes text in place", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  const h2 = await spot(page, SECTION, "h2");
  await page.mouse.dblclick(h2.x + 30, h2.y + h2.h / 2);
  const field = full.getByRole("textbox", { name: "Text" });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Welcome back, Sam");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/text.png` });
  // Keys are text here, not shortcuts.
  await page.keyboard.press("Backspace");
  await page.keyboard.type("Good day, Kim");
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("Changed the text", { timeout: 15_000 });
  expect(welcome()).toBe(original.replace("Welcome back, Sam", "Good day, Kim"));
  await expect(page.getByRole("heading", { name: "Good day, Kim" })).toBeVisible();

  // Escape leaves it alone, and keeps the view open.
  await page.mouse.dblclick(h2.x + 30, h2.y + h2.h / 2);
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(full).toBeVisible();
  expect(welcome()).not.toContain("Nope");
});

test("double-click retypes text shown so small that its handles are as large", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  let small = await spot(page, SECTION, "button", "Read the docs");
  for (let i = 0; i < 12 && small.h > 8; i++) {
    await full.getByTitle("Zoom out (−)").click();
    await page.waitForTimeout(60);
    small = await spot(page, SECTION, "button", "Read the docs");
  }
  expect(small.h).toBeLessThan(9);
  await page.mouse.dblclick(small.x + small.w / 2, small.y + small.h * 0.7);
  await expect(full.getByRole("textbox", { name: "Text" })).toHaveValue("Read the docs");
  await page.keyboard.press("Escape");
});

test("duplicating the link of a menu item adds one item to the menu", async ({ page }) => {
  await openFull(page, "Sidebar");
  const links = page.locator("aside nav a");
  const link = await spot(page, "aside", "a", "Settings");
  await page.mouse.click(link.x + 20, link.y + 6);
  const inspector = page.getByRole("dialog", { name: "Point and Edit inspector" });
  await expect(inspector).toContainText("Link “Settings”");
  await expect(inspector).toContainText("in Sidebar");
  await toolbar(page).getByRole("button", { name: /^Duplicate/ }).click();
  await expect(status(page)).toContainText("Added an item to NAV", { timeout: 15_000 });
  expect(fs.readFileSync(at("components/Sidebar.tsx"), "utf8").match(/"Settings/g)).toHaveLength(2);
  await expect(links).toHaveCount(6);
  await page.locator("body").press("ControlOrMeta+z");
  await expect(links).toHaveCount(5);
});

test("closing the inspector leaves the preview open, and selecting shows it again", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  const inspector = page.getByRole("dialog", { name: "Point and Edit inspector" });
  await inspector.getByRole("button", { name: "Close inspector" }).click();
  await expect(inspector).toBeHidden();
  await expect(full.locator("[data-screen]")).toBeVisible();
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await page.mouse.click(docs.x + 20, docs.y + 10);
  await expect(inspector).toContainText("Button “Read the docs”");
});

test("duplicates a part, and drags an edge to a size on the scale", async ({ page }) => {
  const full = await openFull(page, "Welcome");
  const docs = await spot(page, SECTION, "button", "Read the docs");
  await page.mouse.click(docs.x + 20, docs.y + 10);
  const edge = full.locator("[data-resize=width]");
  await expect(edge).toBeAttached();
  const handle = (await edge.boundingBox())!;
  const by = 60 * (docs.w / docs.px);
  await page.mouse.move(handle.x + 4, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 4 + by, handle.y + handle.height / 2, { steps: 6 });
  await expect(full).toContainText(/w-\d+ · \d+px/);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/resize.png` });
  const size = Number(/w-(\d+) ·/.exec((await full.textContent())!)![1]);
  await page.mouse.up();
  await expect(status(page)).toContainText("Resized", { timeout: 15_000 });
  expect(welcome()).toContain(`px-5 py-2.5 font-semibold w-${size}"`);
  await expect.poll(async () => Math.round((await spot(page, SECTION, "button", "Read the docs")).px)).toBe(size * 4);

  await page.keyboard.press("ControlOrMeta+d");
  await expect(status(page)).toContainText("Duplicated", { timeout: 15_000 });
  expect(welcome().match(/Read the docs/g)).toHaveLength(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome).not.toMatch(/Read the docs[\s\S]*Read the docs/);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(welcome).toBe(original);
});

test("edits a draft the same way, and a page component placed in it", async ({ page }) => {
  const name = `E2eParts${Date.now() % 100000}`;
  await page.goto("/?pointedit");
  const post = (url: string, body: object) =>
    page.evaluate(
      async ([url, body]) => {
        const r = await fetch(url as string, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        return r.json();
      },
      [url, body] as const,
    );
  const { draft } = (await post("/__point-edit/compose", { action: "blank", name })) as { draft: { id: string; file: string } };
  const code = async () => {
    const { drafts } = (await post("/__point-edit/compose", { action: "list" })) as { drafts: { id: string; code: string }[] };
    return drafts.find((d) => d.id === draft.id)!.code;
  };
  try {
    const target = { draftId: draft.id };
    await post("/__point-edit/compose", {
      action: "element",
      element: { kind: "heading", className: "text-2xl" },
      target,
      position: "inside-end",
    });
    await post("/__point-edit/compose", {
      action: "place",
      source: { file: "src/components/Welcome.tsx", line: 3, column: 5, component: "Welcome" },
      target,
      position: "inside-end",
    });
    expect(await code()).toContain("<Welcome />");
    await page.reload();
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    const full = page.getByRole("region", { name: `Draft ${name}, full size` });
    const heading = full.locator("[data-frame] h2").first();
    await expect(heading).toBeVisible();
    const was = (await heading.textContent())!;

    let box = (await heading.boundingBox())!;
    await page.mouse.dblclick(box.x + 10, box.y + box.height / 2);
    await expect(full.getByRole("textbox", { name: "Text" })).toHaveValue(was);
    await page.keyboard.type("Prices");
    await page.keyboard.press("Enter");
    await expect(full.locator("[data-frame]").getByRole("heading", { name: "Prices" })).toBeVisible({ timeout: 15_000 });
    expect(await code()).toContain(">Prices<");

    await expect(status(page)).toContainText("Changed the text");
    await page.waitForTimeout(300);

    // Right after the page component: the draft's own code, written at once, with nothing to review.
    const added = full.locator("[data-frame]").getByRole("button", { name: "New button" });
    const palette = page.getByRole("button", { name: "Button: drag it where it goes" });
    if (!(await palette.isVisible())) await full.getByRole("button", { name: "Add element" }).or(page.getByRole("button", { name: "Add element" })).first().click();
    const tile = (await palette.boundingBox())!;
    const card = (await full.locator("[data-frame] section section").boundingBox())!;
    await page.mouse.move(tile.x + 10, tile.y + 10);
    await page.mouse.down();
    await page.mouse.move(card.x + 60, card.y + card.height + 3, { steps: 10 });
    await expect(full.locator('[data-insertion="after"]')).toBeVisible();
    await page.mouse.up();
    await expect(added).toBeVisible({ timeout: 15_000 });
    expect(await code()).toMatch(/<Welcome \/>\s*<button/);
    await expect(page.getByRole("region", { name: "Code change" })).toHaveCount(0);
    expect(welcome()).toBe(original);

    // Its own part, then the page component: only its use in the draft goes.
    const used = full.locator("[data-frame] section section");
    box = (await used.boundingBox())!;
    await page.mouse.click(box.x + 3, box.y + box.height - 4);
    await page.keyboard.press("Delete");
    await confirmDelete(page);
    await expect(used).toHaveCount(0, { timeout: 15_000 });
    expect(await code()).not.toContain("Welcome");
    expect(welcome()).toBe(original);
    await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
    await expect(used).toHaveCount(1, { timeout: 15_000 });
    expect(await code()).toContain("<Welcome />");
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/draft-parts.png` });
  } finally {
    await post("/__point-edit/compose", { action: "discard", draftId: draft.id });
  }
});

test("a draft's card shows who made it and its status, and Share says what goes where before it does", async ({ page }) => {
  const name = `E2eShare${Date.now() % 100000}`;
  // Nothing here may reach a real repository.
  const asked: boolean[] = [];
  await page.route("**/__point-edit/compose", async (route) => {
    const body = route.request().postDataJSON() as { action: string; look?: boolean; draftId: string };
    if (body.action !== "share") return route.fallback();
    asked.push(Boolean(body.look));
    const share = {
      repo: "github.com/acme/app",
      base: "main",
      branch: `point-edit/${body.draftId}`,
      files: [`.point-edit/drafts/${body.draftId}.tsx`],
      update: false,
      untracked: true,
      ...(body.look ? {} : { url: "https://github.com/acme/app/pull/7", opened: true }),
    };
    const list = await (await route.fetch({ postData: JSON.stringify({ action: "list" }) })).json();
    const draft = list.drafts.find((d: { id: string }) => d.id === body.draftId);
    return route.fulfill({ json: { ok: true, action: "share", share, draft: { ...draft, status: "review" } } });
  });
  await page.goto("/?pointedit");
  const post = (body: object) =>
    page.evaluate(
      async (body) =>
        (
          await fetch("/__point-edit/compose", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          })
        ).json(),
      body,
    );
  const { draft } = (await post({ action: "blank", name })) as { draft: { id: string } };
  try {
    await page.reload();
    const card = page.getByRole("article", { name: `Draft ${name}` });
    const state = card.getByRole("combobox", { name: `Status of ${name}` });
    await expect(state).toHaveValue("draft");
    await state.selectOption("approved");
    await expect
      .poll(async () => ((await post({ action: "list" })) as { drafts: { id: string; status: string }[] }).drafts.find((d) => d.id === draft.id)!.status)
      .toBe("approved");

    await card.getByRole("button", { name: `Share ${name}` }).click();
    const ask = page.getByRole("dialog", { name: `Share ${name}?` });
    await expect(ask).toContainText("github.com/acme/app");
    await expect(ask).toContainText(`.point-edit/drafts/${draft.id}.tsx`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/share.png` });
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    expect(asked).not.toContain(false);

    await card.getByRole("button", { name: `Share ${name}` }).click();
    await ask.getByRole("button", { name: "Open pull request" }).click();
    const done = page.getByRole("dialog", { name: `Shared ${name}` });
    await expect(done.getByRole("link", { name: "View pull request" })).toHaveAttribute("href", "https://github.com/acme/app/pull/7");
    await expect(done).toContainText("git pull will stop");
    await done.getByRole("button", { name: "Close" }).click();
    await expect(state).toHaveValue("review");
    if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/share-card.png` });
  } finally {
    await post({ action: "discard", draftId: draft.id });
  }
});

test("the Design system lists what the code uses, and asks which of similar values to keep", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Not on the page, so it's rendered on its own.
  const alone = at("components/E2eAlone.tsx");
  fs.writeFileSync(alone, `export function E2eAlone() {\n  return <p className="rounded-lg bg-indigo-600 p-4 text-white">On my own</p>;\n}\n`);
  try {
    await page.goto("/?pointedit");
    await page.getByRole("button", { name: "Styles", exact: true }).click();
    const view = page.getByRole("region", { name: "Design system" });
    const components = view.getByRole("region", { name: "Components" });
    const card = components.getByRole("article", { name: "ProjectCard" });
    await expect(card).toContainText("src/components/ProjectGrid.tsx");
    await expect(view.getByRole("region", { name: "Colors" }).getByRole("article", { name: "indigo-600" })).toBeVisible();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/design.png` });
    const own = components.getByRole("article", { name: "E2eAlone" });
    await own.scrollIntoViewIfNeeded();
    await expect(own.getByText("On my own")).toBeVisible();
    await expect(own).toContainText("Not used");
    if (process.env.SHOT) await own.screenshot({ path: `${process.env.SHOT}/design-alone.png` });

    // Being used is enough: nothing to approve.
    await expect(view.getByRole("button", { name: /approve/i })).toHaveCount(0);

    // Every value but the one kept changes, after the review.
    const group = view.getByRole("region", { name: "Corners" }).getByRole("group", { name: /^\d+ similar corners$/ });
    await expect(group).toContainText("keep one?");
    await group.getByRole("button", { name: "Keep rounded-lg" }).click();
    const review = page.getByRole("region", { name: "Code change" });
    await expect(review).toContainText(/Use lg instead of .*md/);
    await review.getByRole("button", { name: "Close", exact: true }).first().click();
    await expect(review).toHaveCount(0);
    // One written out in the code can be kept too, or another picked for both.
    const colors = view.getByRole("region", { name: "Colors" }).getByRole("group").filter({ hasText: "#64748b" });
    await colors.getByRole("button", { name: "Keep #64748b" }).click();
    await expect(review).toContainText("Change slate-500 to #64748b and use it instead of #64748b");
    await review.getByRole("button", { name: "Close", exact: true }).first().click();
    await colors.getByRole("button", { name: "Pick another color" }).click();
    await colors.getByRole("textbox", { name: "Value" }).fill("nope");
    await colors.getByRole("button", { name: "Review change" }).click();
    await expect(colors.getByRole("alert")).toContainText("isn't a color");
    await colors.getByRole("textbox", { name: "Value" }).fill("#0f766e");
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/design-pick.png` });
    await colors.getByRole("button", { name: "Review change" }).click();
    await expect(review).toContainText("Change slate-500 to #0f766e");
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/design-pick-review.png` });
    await review.getByRole("button", { name: "Close", exact: true }).first().click();
    // They're meant to differ: it stops asking, also after a reload.
    await group.getByRole("button", { name: "They're different" }).click();
    await expect(group).toHaveCount(0);
    await page.reload();
    await expect(card).toBeVisible();
    await expect(group).toHaveCount(0);

    await view.getByRole("button", { name: /^Nearly the same/ }).click();
    await expect(view.getByRole("article", { name: "rounded-md" })).toContainText("Nearly rounded-lg");
    await expect(group).toHaveCount(1);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/design-close.png` });
    await view.getByRole("article", { name: "#64748b" }).getByRole("button", { name: "#64748b", exact: true }).click();
    const details = page.getByRole("dialog", { name: "#64748b" });
    await expect(details).toContainText("slate-500");
    await expect(details.getByRole("button", { name: "src/index.css:5" })).toBeVisible();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/design-details.png` });
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);

    await view.getByRole("button", { name: /^Everything/ }).click();
    await view.getByRole("textbox", { name: "Find a style" }).fill("welcome");
    await expect(components.getByRole("article")).toHaveCount(1);
    await components.getByRole("button", { name: "Welcome", exact: true }).click();
    await page.getByRole("button", { name: "Show on the page" }).click();
    await expect(page.getByRole("tab", { name: "Components" })).toHaveAttribute("aria-selected", "true");
    expect(errors).toEqual([]);
  } finally {
    fs.rmSync(alone, { force: true });
  }
});

test("the Design system adds, edits, replaces and deletes values through a reviewed change", async ({ page }) => {
  const css = at("index.css");
  const cssBefore = fs.readFileSync(css, "utf8");
  const read = () => fs.readFileSync(css, "utf8");
  const review = page.getByRole("region", { name: "Code change" });
  const view = page.getByRole("region", { name: "Design system" });
  const open = (name: string) => view.getByRole("article", { name, exact: true }).getByRole("button", { name, exact: true }).click();
  const write = async () => {
    await review.getByRole("button", { name: /^Write / }).click();
    await expect(review).toContainText("Written:", { timeout: 15_000 });
    await review.getByRole("button", { name: "Done" }).click();
  };
  try {
    await page.goto("/?pointedit");
    await page.getByRole("button", { name: "Styles", exact: true }).click();

    // Add
    await view.getByRole("button", { name: "New corner" }).click();
    const fresh = page.getByRole("dialog", { name: "New corner" });
    await fresh.getByRole("textbox", { name: "Name" }).fill("lg");
    await fresh.getByRole("textbox", { name: "Value" }).fill("10px");
    await fresh.getByRole("button", { name: "Review change" }).click();
    await expect(fresh.getByRole("alert")).toContainText("already");
    await fresh.getByRole("textbox", { name: "Name" }).fill("e2e");
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/design-new.png` });
    await fresh.getByRole("button", { name: "Review change" }).click();
    await expect(review).toContainText("Add the corner e2e");
    expect(read()).toBe(cssBefore);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/design-review.png` });
    await write();
    expect(read()).toContain("--radius-e2e: 10px;");

    // Replace: the one near-duplicate, in a component
    await open("rounded-md");
    await page.getByRole("dialog", { name: "rounded-md" }).getByRole("button", { name: "Replace" }).click();
    const replace = page.getByRole("dialog", { name: "Replace rounded-md" });
    await expect(replace.getByRole("combobox", { name: "Use instead" })).toHaveValue("lg");
    await replace.getByRole("combobox", { name: "Use instead" }).selectOption("e2e");
    await replace.getByRole("button", { name: "Review change" }).click();
    await expect(review).toContainText("Use e2e instead of md");
    await write();
    await expect(page.locator(".rounded-e2e").first()).toHaveCSS("border-top-left-radius", "10px");
    await expect(view.getByRole("article", { name: "rounded-md" })).toHaveCount(0);

    // Edit
    await open("rounded-e2e");
    await page.getByRole("dialog", { name: "rounded-e2e" }).getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog", { name: "Edit rounded-e2e" });
    await edit.getByRole("textbox", { name: "Value" }).fill("14px");
    await edit.getByRole("button", { name: "Review change" }).click();
    await write();
    await expect(page.locator(".rounded-e2e").first()).toHaveCSS("border-top-left-radius", "14px");

    // Delete: it's in use, so another takes its place
    await open("rounded-e2e");
    await page.getByRole("dialog", { name: "rounded-e2e" }).getByRole("button", { name: "Delete" }).click();
    const gone = page.getByRole("alertdialog", { name: "Delete rounded-e2e?" });
    await expect(gone).toContainText("can't be undone");
    const instead = gone.getByRole("combobox", { name: "Use instead" });
    await instead.selectOption("");
    await expect(gone.getByRole("button", { name: "Review delete" })).toBeDisabled();
    await instead.selectOption("lg");
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/design-delete.png` });
    await gone.getByRole("button", { name: "Review delete" }).click();
    await review.getByRole("button", { name: "Write 2 files" }).click();
    await expect(review).toContainText("Written:", { timeout: 15_000 });
    expect(read()).not.toContain("e2e");
    await review.getByRole("button", { name: "Undo" }).click();
    await expect(review).toContainText("Undone");
    expect(read()).toContain("--radius-e2e: 14px;");
  } finally {
    fs.writeFileSync(css, cssBefore);
    for (const f of fs.readdirSync(at("components"))) {
      const file = at(`components/${f}`);
      const code = fs.readFileSync(file, "utf8");
      if (code.includes("rounded-e2e")) fs.writeFileSync(file, code.replaceAll("rounded-e2e", "rounded-md"));
    }
  }
});

test("Cmd+Z works through every write in order, on the canvas and the live page, and says when there's nothing left", async ({ page }) => {
  await openFull(page, "Welcome");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(status(page)).toContainText("Nothing to undo.");

  const docs = await spot(page, SECTION, "button", "Read the docs");
  await page.mouse.click(docs.x + 20, docs.y + 10);
  await page.keyboard.press("Delete");
  await confirmDelete(page);
  await expect(status(page)).toContainText("Deleted the button", { timeout: 15_000 });
  expect(welcome()).not.toContain("Read the docs");

  // The same list on the live page.
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const bar = page.getByRole("combobox", { name: "Command bar" });
  await bar.blur();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("status").filter({ hasText: "Undone: delete" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(welcome).toBe(original);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("status").filter({ hasText: "Nothing to undo." })).toBeVisible();

  // Delete and Cmd+D on the live page say where they work.
  const button = page.getByRole("button", { name: "New project", exact: true });
  await button.scrollIntoViewIfNeeded();
  await button.dispatchEvent("click");
  await page.keyboard.press("Delete");
  await expect(page.getByRole("status").filter({ hasText: "switch to Edit" })).toBeVisible();
  expect(welcome()).toBe(original);
});

test("a draft isn't offered to open in an editor: it isn't in the code yet", async ({ page }) => {
  const name = `E2eNoEditor${Date.now() % 100000}`;
  await page.goto("/?pointedit");
  const post = (body: object) =>
    page.evaluate(
      async (body) =>
        (
          await fetch("/__point-edit/compose", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          })
        ).json(),
      body,
    );
  const { draft } = (await post({ action: "blank", name })) as { draft: { id: string } };
  try {
    await page.reload();
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    const inspector = page.getByRole("dialog", { name: "Point and Edit inspector" });
    await inspector.getByRole("tab", { name: "Code", exact: true }).click();
    await expect(inspector).toContainText("This draft isn't in your code yet");
    await expect(inspector.getByRole("button", { name: "Open in editor" })).toHaveCount(0);
  } finally {
    await post({ action: "discard", draftId: draft.id });
  }
});
