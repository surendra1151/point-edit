import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Selects a page element the way a click in Dev Mode does. The overlay's
 * panels sit over parts of the page, so the click is dispatched on the
 * element itself rather than at screen coordinates.
 */
async function pick(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await target.dispatchEvent("click");
}

const dock = (page: Page) => page.getByRole("dialog", { name: "Point and Edit inspector" });
const canvas = (page: Page) => page.getByRole("region", { name: "Canvas" });
const findings = (page: Page) => dock(page).getByRole("list", { name: "Findings" });

async function open(page: Page) {
  // These tests work on the live page; Dev Mode otherwise opens on the canvas.
  await page.addInitScript(() => localStorage.setItem("pe:view", "page"));
  await page.goto("/?pointedit");
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible();
}

/** Dropping writes at once: the mocked plans are "written" without touching a file. */
const writes = (page: Page) =>
  page.route("**/__point-edit/code", (route) => {
    const { action } = route.request().postDataJSON() as { action: string };
    return route.fulfill({ json: { ok: true, action, applyId: "a-drop", files: [] } });
  });
const told = (page: Page, text: string | RegExp) =>
  expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

/** A palette drag: press on `from`, move to x,y (optionally checking mid-drag), release. */
async function dragTo(page: Page, from: Locator, x: number, y: number, during?: () => Promise<void>) {
  await from.scrollIntoViewIfNeeded();
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 10 });
  if (during) await during();
  await page.mouse.up();
}

const PASS = ["parse", "types", "react", "safety", "a11y"].map((id) => ({ id, label: id, status: "pass", problems: [] }));
const planFor = (summary: string, file = "src/components/Welcome.tsx") => ({
  ok: true,
  action: "plan",
  summary,
  checks: PASS,
  review: { verdict: "unavailable", issues: [] },
  context: ["placed by Point-and-Edit (no AI)"],
  model: "none",
  attempts: 1,
  drafts: [],
  file,
  planId: "p-element",
  outcomes: [],
  files: [{ file, additions: 1, deletions: 0, diff: "--- a\n+++ b\n@@ -1,1 +1,2 @@\n+<button />" }],
});

async function diagnose(page: Page, target: Locator) {
  await pick(target);
  await dock(page)
    .getByRole("tab", { name: /Problems/ })
    .click();
}

test.describe("Dev Mode", () => {
  test("works when the browser blocks storage", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      for (const name of ["localStorage", "sessionStorage"])
        Object.defineProperty(window, name, {
          get() {
            throw new DOMException("Access is denied for this document.", "SecurityError");
          },
        });
    });
    await page.goto("/?pointedit");
    await page.getByRole("tab", { name: "Components" }).click();
    await page.getByRole("treeitem", { name: "Welcome", exact: true }).getByRole("button", { name: "Select Welcome" }).click();
    await dock(page).getByRole("tab", { name: "Code", exact: true }).click();
    await expect(dock(page)).toContainText("src/components/Welcome.tsx");
    await page.getByRole("button", { name: "Read answers aloud" }).click();
    await expect(page.getByRole("button", { name: "Stop reading answers aloud" })).toBeVisible();
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(canvas(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a menu that stops clicks outside itself doesn't stop the overlay's", async ({ page }) => {
    await open(page);
    await page.evaluate(() =>
      document.addEventListener(
        "click",
        (e) => {
          e.stopImmediatePropagation();
          e.preventDefault();
        },
        true,
      ),
    );
    await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" }).click();
    await expect(canvas(page)).toBeVisible();
  });

  test("when Dev Mode fails, it closes with a note and the app stays", async ({ page }) => {
    await page.route(/PointEditOverlay/, (route) => route.abort());
    await page.goto("/?pointedit");
    const note = page.getByRole("alert").filter({ hasText: "Dev Mode hit a problem" });
    await expect(note).toBeVisible();
    await expect(page.locator("#root > *").first()).toBeVisible();
    await note.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
  });

  test("/apply with nothing kept says what to do first", async ({ page }) => {
    await open(page);
    await page.getByRole("combobox", { name: "Command bar" }).or(page.getByLabel("Command bar")).first().fill("/apply");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "Keep a change first, then apply it to your code." })).toBeVisible();
  });

  test("Shift+D opens the editor; C shows the app, where Select picks a part with its source", async ({ page }) => {
    await page.goto("/");
    // The shortcut works once the dev server has let this browser in, which is when the launcher shows.
    await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
    await expect(canvas(page)).toHaveCount(0);
    await page.keyboard.press("Shift+D");
    await expect(canvas(page)).toBeVisible();
    await page.keyboard.press("c");
    await expect(canvas(page)).toHaveCount(0);
    // The app is only being used, until something is to be selected.
    await expect(page.getByRole("combobox", { name: "Command bar" })).toHaveCount(0);
    await pick(page.getByRole("heading", { name: "Welcome back, Sam" }));
    await expect(dock(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Select", exact: true }).click();

    await pick(page.getByRole("heading", { name: "Welcome back, Sam" }));
    await expect(dock(page)).toContainText("Welcome");
    await dock(page).getByRole("tab", { name: "Code", exact: true }).click();
    await expect(dock(page)).toContainText(/Welcome\.tsx:\d+:\d+/);
    await expect(page.getByRole("toolbar", { name: "Actions for the selected element" })).toBeVisible();

    await page.keyboard.press("Shift+D");
    await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toHaveCount(0);
  });

  test("command bar: /go selects a component by name", async ({ page }) => {
    await open(page);
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await page.keyboard.press("ControlOrMeta+K");
    await expect(bar).toBeFocused();
    await bar.fill("/go ProjectGrid");
    await bar.press("Enter");
    await expect(dock(page)).toContainText("ProjectGrid");
  });
});

test.describe("CSS Detective", () => {
  test("finds each deliberate bug in the playground", async ({ page }) => {
    await open(page);
    const cases: [Locator, RegExp][] = [
      [page.locator("p", { hasText: "RevenueChartWithFilters" }), /won't truncate|instead of truncating/],
      [page.getByRole("button", { name: "Save changes", exact: true }), /Conflicting padding classes/],
      [page.getByRole("link", { name: "Manage billing" }), /text-indigo-600 is overridden/],
      [page.getByText("+12%"), /No CSS for bg-emerald-450/],
      [page.getByText("Weekly summary email").locator(".."), /justify-between does nothing/],
      [page.getByRole("list").filter({ hasText: "Redeploy" }).filter({ hasNotText: "Atlas" }), /cut off by a parent/],
      [page.getByText("Deployed by Priya"), /z-index (50 is local to a parent|\(50\) only orders it)/],
    ];
    for (const [target, title] of cases) {
      if (title.source.includes("cut off")) {
        // Scrolling the menu itself into view would scroll the overflow-hidden card and hide the bug.
        await page.getByRole("heading", { name: "Recent deploys" }).scrollIntoViewIfNeeded();
        await target.dispatchEvent("click");
        await dock(page)
          .getByRole("tab", { name: /Problems/ })
          .click();
      } else await diagnose(page, target);
      await expect(findings(page)).toContainText(title);
    }
  });

  test("a clean element passes every check", async ({ page }) => {
    await open(page);
    await pick(page.getByRole("heading", { name: "Projects", exact: true }));
    await expect(dock(page).getByRole("tab", { name: /Problems/ })).toHaveCount(0);
    await page.getByRole("combobox", { name: "Command bar" }).fill("/diagnose");
    await page.keyboard.press("Enter");
    await expect(dock(page)).toContainText("Nothing looks wrong with this element.");
  });

  test("one-click fix previews, keeps and undoes", async ({ page }) => {
    await open(page);
    const path = page.locator("p", { hasText: "RevenueChartWithFilters" });
    const item = path.locator("..");
    await diagnose(page, path);
    await findings(page).getByRole("button", { name: "Add min-w-0" }).click();

    const preview = page.getByLabel("AI preview");
    await expect(preview).toContainText("Let the flex item shrink");
    await expect(preview.getByRole("button", { name: /Try again/ })).toHaveCount(0);
    await expect(item).toHaveClass(/min-w-0/);
    expect(await path.evaluate((p) => p.scrollWidth > p.clientWidth)).toBe(true); // now truncates

    await page.keyboard.press("k");
    await expect(preview).toHaveCount(0);
    await dock(page)
      .getByRole("button", { name: /^Changes/ })
      .click();
    await dock(page).getByRole("button", { name: "Undo" }).click();
    await expect(item).not.toHaveClass(/min-w-0/);
  });
});

test.describe("AI preview", () => {
  test("when the AI provider fails, Retry asks again with the same request", async ({ page }) => {
    let calls = 0;
    await page.route("**/__point-edit/ai", (route) =>
      route.fulfill(
        ++calls === 1
          ? { status: 503, json: { ok: false, error: "The AI provider is unavailable (503: Service Unavailable)." } }
          : { json: { ok: true, model: "test-model", patch: { summary: "Ring", note: "", ops: [{ op: "addClass", classes: ["ring-2"] }] } } },
      ),
    );
    await open(page);
    const button = page.getByRole("button", { name: "New project", exact: true });
    await pick(button);
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await bar.fill("make it pop");
    await bar.press("Enter");
    const failed = page.getByRole("status").filter({ hasText: "The AI provider is unavailable" });
    await expect(failed).toBeVisible();
    await failed.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByLabel("AI preview")).toContainText("Ring");
    expect(calls).toBe(2);
    await page.keyboard.press("x");
  });

  test("applies a mocked patch, compares before/after and discards", async ({ page }) => {
    await page.route("**/__point-edit/ai", (route) =>
      route.fulfill({
        json: {
          ok: true,
          model: "test-model",
          patch: { summary: "Ring and bigger shadow", note: "", ops: [{ op: "addClass", classes: ["ring-2", "shadow-xl"] }] },
        },
      }),
    );
    await open(page);
    const button = page.getByRole("button", { name: "New project", exact: true });
    await pick(button);
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await bar.fill("make it pop");
    await bar.press("Enter");

    const preview = page.getByLabel("AI preview");
    await expect(preview).toContainText("Ring and bigger shadow");
    await expect(bar).not.toBeFocused(); // so the preview keys work at once
    await expect(button).toHaveClass(/ring-2/);

    await page.keyboard.press("b");
    await expect(button).not.toHaveClass(/ring-2/);
    await page.keyboard.press("b");
    await expect(button).toHaveClass(/ring-2/);

    await page.keyboard.press("x");
    await expect(preview).toHaveCount(0);
    await expect(button).not.toHaveClass(/ring-2/);
  });

  test("keeping a change offers it to elements that looked the same in other components", async ({ page }) => {
    await page.route("**/__point-edit/ai", (route) =>
      route.fulfill({
        json: {
          ok: true,
          model: "test-model",
          patch: { summary: "Underlined", note: "", ops: [{ op: "addClass", classes: ["underline"] }] },
        },
      }),
    );
    await open(page);
    const traffic = page.getByRole("heading", { name: "Live traffic" });
    const settings = page.getByRole("heading", { name: "Workspace settings" });
    await pick(traffic);
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await bar.fill("underline it");
    await bar.press("Enter");
    await expect(traffic).toHaveClass(/underline/);
    await expect(settings).not.toHaveClass(/underline/);
    await page.keyboard.press("k");
    const offer = page.getByRole("region", { name: "Matching elements" });
    await expect(offer).toContainText("The same h2 is also in Settings. Update that too?");
    await offer.getByRole("button", { name: "Update all" }).click();
    await expect(settings).toHaveClass(/underline/);
    await expect(offer).toHaveCount(0);
    await expect(dock(page).getByRole("button", { name: /^Changes/ })).toContainText("2");
  });

  test("a request styling can't do warns, then shows the AI's code change for review before writing", async ({ page }) => {
    await page.route("**/__point-edit/ai", (route) =>
      route.fulfill({
        json: {
          ok: true,
          model: "test-model",
          patch: { summary: "No styling change", note: "A dropdown needs new elements and open/close state.", ops: [] },
        },
      }),
    );
    let asked: Record<string, unknown> | null = null;
    await page.route("**/__point-edit/code", (route) => {
      asked = route.request().postDataJSON();
      return route.fulfill({
        json: {
          ok: true,
          summary: "New project is now a dropdown",
          model: "test-model",
          planId: "plan-1",
          outcomes: [],
          attempts: 2,
          context: ["AGENTS.md", "Dropdown menu pattern"],
          review: { verdict: "approve", issues: [{ severity: "warning", message: "Consider closing on Tab too." }] },
          checks: [
            { id: "parse", label: "Parses", status: "pass", problems: [] },
            { id: "types", label: "Types", status: "pass", problems: [] },
            { id: "lint", label: "Lint", status: "skipped", problems: [], note: "no ESLint" },
            { id: "react", label: "React rules", status: "pass", problems: [] },
            { id: "safety", label: "Safety", status: "pass", problems: [] },
            { id: "a11y", label: "Accessibility", status: "pass", problems: [] },
          ],
          files: [
            {
              file: "src/components/Welcome.tsx",
              additions: 1,
              deletions: 0,
              diff: '--- a\n+++ b\n@@ -1,1 +1,2 @@\n+import { useState } from "react";\n export default function Welcome() {',
            },
          ],
        },
      });
    });
    await open(page);
    await pick(page.getByRole("button", { name: "New project", exact: true }));
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await bar.fill("make it a dropdown");
    await bar.press("Enter");

    // No question first: the code change starts at once, and nothing is written before the diff is reviewed.
    const card = page.getByRole("region", { name: "Code change" });
    await expect(card.getByRole("button", { name: "Change the code" })).toHaveCount(0);
    await expect(card).toContainText("New project is now a dropdown");
    await expect(card).toContainText('+import { useState } from "react";');
    await expect(card.getByRole("button", { name: "Write to Welcome.tsx" })).toBeVisible();
    const checks = card.getByRole("list", { name: "Checks" });
    await expect(checks).toContainText("Types ✓");
    await expect(checks).toContainText("Lint –");
    await expect(checks).toContainText("AI review ✓");
    await expect(card).toContainText("passed on try 2");
    await expect(card).toContainText("Consider closing on Tab too.");
    await expect(card).toContainText("Following: AGENTS.md · Dropdown menu pattern");
    expect(asked).toMatchObject({ request: "make it a dropdown", file: "src/components/Welcome.tsx", component: "Welcome" });

    await card.getByRole("button", { name: "Discard" }).click();
    await expect(card).toHaveCount(0);
  });

  test("without a key, other requests explain how to add one and list the demo requests", async ({ page }) => {
    await open(page);
    await pick(page.getByRole("button", { name: "New project", exact: true }));
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await bar.fill("add a subtle noise texture");
    await bar.press("Enter");
    const status = page.getByRole("status").filter({ hasText: "POINT_EDIT_API_KEY" });
    await expect(status).toBeVisible();
    await expect(status).toContainText('"make it stand out"');
  });
});

test.describe("Freeze, canvas and voice", () => {
  const frames = (page: Page) => page.locator("canvas").evaluate((c) => Number((c as HTMLCanvasElement).dataset.frame));

  test("F stops the canvas loop and starts it again; the overlay keeps working", async ({ page }) => {
    await open(page);
    await expect.poll(() => frames(page)).toBeGreaterThan(0);
    // Freeze intercepts new requests. Drain the frame queued before the shortcut
    // through the original scheduler before measuring the stationary interval.
    const scheduler = await page.evaluateHandle(() => window.requestAnimationFrame.bind(window));
    await page.keyboard.press("f");
    await expect(page.getByText("Frozen", { exact: true })).toBeVisible();
    await scheduler.evaluate((raf) => new Promise<number>((resolve) => raf(resolve)));
    await scheduler.dispose();
    const held = await frames(page);
    await page.waitForTimeout(300);
    expect(await frames(page)).toBe(held);

    await pick(page.getByRole("img", { name: "Requests per second" }));
    await expect(dock(page)).toContainText("Chart. What it draws is pixels");

    await page.keyboard.press("f");
    await expect(page.getByText("Frozen", { exact: true })).toHaveCount(0);
    await expect.poll(() => frames(page)).toBeGreaterThan(held);
  });

  test("a question about the selection answers from the CSS Detective", async ({ page }) => {
    await open(page);
    await pick(page.getByText("src/components/dashboard/widgets/RevenueChartWithFilters.tsx"));
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await bar.fill("why is this overflowing?");
    await bar.press("Enter");
    await expect(page.getByRole("status")).toContainText("instead of truncating");
    await expect(dock(page).getByRole("tab", { name: /Problems/ })).toHaveAttribute("aria-selected", "true");
  });

  test("the AI is not asked to change what a canvas draws", async ({ page }) => {
    await open(page);
    await pick(page.getByRole("img", { name: "Requests per second" }));
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await bar.fill("make the line red");
    await bar.press("Enter");
    await expect(page.getByRole("status")).toContainText("can't change what a canvas draws");
  });
});

test.describe("Canvas", () => {
  test("components are cards on a board; a card selects, shows full size, opens to its elements and shows code", async ({
    page,
  }) => {
    await page.goto("/?pointedit");
    const board = page.getByRole("tree", { name: "Components" });
    const welcome = board.getByRole("treeitem", { name: "Welcome", exact: true });
    await expect(welcome).toBeVisible();
    // The card shows a real copy of the component, kept out of the accessibility tree.
    expect(
      await welcome
        .locator("[aria-hidden=true]")
        .first()
        .evaluate((el) => el.getBoundingClientRect().height),
    ).toBeGreaterThan(20);
    await expect(page.getByRole("heading", { name: "Welcome back, Sam" })).toHaveCount(1);
    // Cards sit in a hierarchy: App on top, what it renders on the row beneath.
    await expect(board.getByRole("treeitem", { name: "App", exact: true })).toHaveAttribute("aria-level", "1");
    await expect(welcome).toHaveAttribute("aria-level", "2");

    await welcome.getByRole("button", { name: "Select Welcome" }).click();
    await dock(page).getByRole("tab", { name: "Code", exact: true }).click();
    const code = dock(page).getByRole("figure", { name: "Code of Welcome" });
    await expect(code).toContainText("export default function Welcome()");
    await expect(code).toContainText("src/components/Welcome.tsx");

    // Selecting opens the component at its real size over the board.
    const full = page.getByRole("region", { name: "Welcome, full size" });
    await expect(full).toContainText(/\d+%/);
    expect(
      await full
        .locator("[aria-hidden=true]")
        .first()
        .evaluate((el) => el.getBoundingClientRect().height),
    ).toBeGreaterThan(200);
    // Outlines are off until asked for; then its elements are tagged by type.
    await expect(full.locator("[data-marker]")).toHaveCount(0);
    await full.getByRole("button", { name: "Elements" }).click();
    await expect(full.locator("[data-marker=element]").filter({ hasText: "Button" })).toHaveCount(2);
    await expect(full.locator("[data-marker=element]").filter({ hasText: "Heading" })).toHaveCount(1);
    await full.getByRole("button", { name: "Close full size view" }).click();
    await expect(full).toHaveCount(0);
    await welcome.dblclick({ position: { x: 20, y: 8 } });
    const inside = page.getByRole("tree", { name: "Elements of Welcome" });
    const button = inside.getByRole("treeitem", { name: "Button" }).filter({ hasText: "New project" });
    await button.getByRole("button", { name: "Select Button" }).click();
    await expect(code).toContainText(/lines \d+–\d+/);
    await expect(code.locator("[data-marked]").filter({ hasText: "New project" })).toHaveCount(1);
    await page.getByRole("button", { name: "Close full size view" }).click();
    await expect(page.getByRole("region", { name: /full size$/ })).toHaveCount(0);

    await page.getByRole("navigation", { name: "Where you are" }).getByRole("button", { name: "App" }).click();
    await expect(board).toBeVisible();
  });

  test("inside a full-size screen, components and elements are outlined and a click selects that part", async ({ page }) => {
    await page.goto("/?pointedit");
    await page.getByRole("treeitem", { name: "Stats", exact: true }).getByRole("button", { name: "Select Stats" }).click();
    const full = page.getByRole("region", { name: "Stats, full size" });
    const components = full.locator("[data-marker=component]");
    await expect(components).toHaveCount(0);
    await full.getByRole("button", { name: "Components" }).click();
    await expect(components).toHaveCount(4);
    await expect(components.first()).toContainText("StatCard");

    // Click the second card's middle: the exact element there is selected, and the screen stays open.
    const box = (await components.nth(1).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(dock(page)).toContainText("StatCard");
    await expect(page.getByText("StatCard (2 of 4)")).toBeVisible();
    await expect(full).toBeVisible();

    await full.getByRole("button", { name: "Components" }).click();
    await expect(components).toHaveCount(0);
  });

  test("the Elements view shows every element as its own card, grouped by type", async ({ page }) => {
    await page.goto("/?pointedit");
    await page.getByRole("tab", { name: "Elements" }).click();
    const board = page.getByRole("tree", { name: "Elements by type" });
    await expect(board.getByRole("heading", { name: /^Buttons · \d+$/ })).toBeVisible();
    await expect(board.getByRole("heading", { name: /^Headings · \d+$/ })).toBeVisible();
    const button = board.getByRole("treeitem", { name: "Button" }).filter({ hasText: "New project" });
    await button.getByRole("button", { name: "Select Button" }).click();
    await expect(page.getByRole("region", { name: "Button, full size" })).toBeVisible();
    await expect(dock(page)).toContainText("Welcome");
  });

  test("searching the canvas finds a repeated card, which selects all six", async ({ page }) => {
    await page.goto("/?pointedit");
    await page.getByRole("textbox", { name: "Find a part of the page" }).fill("ProjectCard");
    await page
      .getByRole("treeitem", { name: "ProjectCard", exact: true })
      .getByRole("button", { name: "Select ProjectCard" })
      .click();
    await expect(dock(page).getByRole("radio", { name: "All 6" })).toHaveAttribute("aria-checked", "true");
  });

  test("a described component is drafted live on the canvas, then dragged onto a card to place it, with review", async ({
    page,
  }) => {
    const checks = ["Parses", "Types", "React rules", "Safety", "Accessibility"].map((label, i) => ({
      id: ["parse", "types", "react", "safety", "a11y"][i],
      label,
      status: "pass",
      problems: [],
    }));
    const draft = {
      id: "d1",
      name: "PricingCard",
      file: "src/components/PricingCard.tsx",
      description: "a pricing card",
      summary: "Pro plan pricing card",
      code: "export default function PricingCard() {}",
      // Any real module renders; the playground's Settings stands in for the AI's draft.
      previewUrl: "/src/components/Settings.tsx",
      css: null,
      checks,
      review: { verdict: "approve", issues: [] },
      model: "test-model",
      attempts: 1,
      context: [],
      children: [],
      status: "draft",
    };
    const asked: Record<string, unknown>[] = [];
    let release = () => {};
    await page.route("**/__point-edit/compose", (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      asked.push(body);
      if (body.action === "list")
        return route.fulfill({
          json: { ok: true, action: "list", drafts: asked.some((a) => a.action === "draft") ? [draft] : [] },
        });
      if (body.action === "chat") {
        const said = (body.lines as { text: string }[]).at(-1)!.text;
        const stats = (body.spots as { label: string }[]).findIndex((x) => x.label === "Stats");
        const turn = (say: string, step: unknown = null, replies: string[] = []) =>
          route.fulfill({ json: { ok: true, action: "chat", say, replies, step } });
        const after = { spot: stats, position: "after" };
        if (said === "three plans") return turn("Nice. I'd put it after Stats. Place it there?", null, ["Place it there", "Keep it as a draft"]);
        if (said === "Keep it as a draft") return turn("On it.", { do: "draft", brief: "A pricing card with three plans", place: "draft" });
        if (said.includes("below the stats"))
          return turn("Placing it after Stats.", body.draftId ? { do: "place", place: after } : { do: "draft", brief: "Plans", place: after });
        if (said === "make it denser") return turn("Tightening it up.", { do: "revise", request: "Make it denser" });
        if (said === "break") return route.fulfill({ status: 422, json: { ok: false, error: "Rate limit reached." } });
        return turn("This page has no prices yet. How many plans should it show?", null, ["One", "Three"]);
      }
      if (body.action === "revise")
        return void new Promise<void>((go) => (release = go)).then(() => route.fulfill({ json: { ok: true, action: "revise", draft: { ...draft, summary: "Denser pricing card" } } }));
      if (body.action === "draft") return route.fulfill({ json: { ok: true, action: "draft", draft } });
      return route.fulfill({
        json: {
          ok: true,
          action: "plan",
          summary: "Render PricingCard after Welcome",
          checks,
          review: { verdict: "unavailable", issues: [] },
          context: ["placed by Point-and-Edit (no AI)"],
          model: "none",
          attempts: 1,
          drafts: ["d1"],
          file: "src/components/Welcome.tsx",
          planId: "p1",
          outcomes: [],
          files: [
            {
              file: "src/components/PricingCard.tsx",
              additions: 1,
              deletions: 0,
              diff: "--- a\n+++ b\n@@ -0,0 +1,1 @@\n+export default function PricingCard() {}",
            },
            {
              file: "src/components/Welcome.tsx",
              additions: 1,
              deletions: 0,
              diff: '--- a\n+++ b\n@@ -1,1 +1,2 @@\n+import PricingCard from "./PricingCard";',
            },
          ],
        },
      });
    });
    await page.goto("/?pointedit");
    const bar = page.getByRole("combobox", { name: "Command bar" });
    const chat = page.getByRole("region", { name: "New component" });
    const log = chat.getByRole("log");
    const say = async (text: string) => {
      await bar.fill(text);
      await bar.press("Enter");
    };
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("button", { name: "New component" }).click();
    await expect(log).toContainText("What should we add?");
    await expect(bar).toBeFocused();

    // The AI gets the page first, asks what it needs, and is answered in words or with a reply it offers.
    await say("a pricing card");
    await expect(log).toContainText("How many plans should it show?");
    await expect(chat.getByRole("button", { name: "Three" })).toBeVisible();
    expect((asked.at(-1)!.spots as { label: string }[]).map((x) => x.label)).toContain("Stats");
    // It's in the command bar: between its title and where you type, with nothing else open.
    const frame = page.locator("div", { has: bar }).filter({ has: chat, hasText: "Dev Mode" }).last();
    const [frameBox, barBox, chatBox] = [(await frame.boundingBox())!, (await bar.boundingBox())!, (await chat.boundingBox())!];
    expect(frameBox.width).toBeLessThanOrEqual(600);
    expect(chatBox.y).toBeGreaterThan(frameBox.y);
    expect(chatBox.y + chatBox.height).toBeLessThanOrEqual(barBox.y);
    await expect(bar).toBeFocused();
    await say("three plans");
    await expect(log).toContainText("Place it there?");
    expect((asked.at(-1)!.lines as { role: string; text: string }[]).map((l) => l.text)).toEqual([
      "a pricing card",
      "This page has no prices yet. How many plans should it show?",
      "three plans",
    ]);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/chat.png` });
    await chat.getByRole("button", { name: "Keep it as a draft" }).click();
    await expect(log).toContainText("Drafted PricingCard: Pro plan pricing card");
    expect(asked.find((a) => a.action === "draft")).toMatchObject({
      description: "A pricing card with three plans",
      details: "a pricing card\nthree plans\nKeep it as a draft",
    });
    await chat.getByRole("button", { name: "Fold the conversation" }).click();

    const card = page.getByRole("article", { name: "Draft PricingCard" });
    await expect(card).toContainText("Pro plan pricing card");
    await expect(card.getByRole("list", { name: "Checks" })).toContainText("Types ✓");
    // The draft renders for real, inside the card.
    await expect(card.getByRole("heading", { name: "Workspace settings" })).toBeVisible();

    const welcome = page.getByRole("tree", { name: "Components" }).getByRole("treeitem", { name: "Welcome", exact: true });
    await card.getByRole("button", { name: "Drag to link PricingCard" }).dragTo(welcome);
    const menu = page.getByRole("dialog", { name: "Link PricingCard to Welcome" });
    await expect(menu).toBeVisible();
    await menu.getByRole("button", { name: "After it" }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("place");
    expect(asked.at(-1)).toMatchObject({
      action: "place",
      source: { draftId: "d1" },
      target: { file: "src/components/Welcome.tsx", component: "Welcome" },
      position: "after",
    });

    const review = page.getByRole("region", { name: "Code change" });
    await expect(review).toContainText("Render PricingCard after Welcome");
    await expect(review).toContainText('+import PricingCard from "./PricingCard";');
    await expect(review.getByRole("button", { name: "Write to Welcome.tsx" })).toBeVisible();
    await review.getByRole("button", { name: "Discard" }).click();
    await expect(review).toHaveCount(0);
    await expect(card).toBeVisible();

    // The conversation goes on with the draft: place it, then change it while the diff is open.
    await say("put it below the stats");
    await expect(review.getByRole("button", { name: "Write to Welcome.tsx" })).toBeVisible();
    // The diff gets the room: the conversation folds to its last line, and they don't overlap.
    await expect(log).toHaveCount(0);
    await expect(chat).toContainText("Placing it after Stats.");
    const reviewBox = (await review.boundingBox())!;
    expect(reviewBox.y + reviewBox.height).toBeLessThanOrEqual((await frame.boundingBox())!.y);
    expect(asked.find((a) => a.action === "chat" && a.draftId === "d1")).toBeTruthy();
    const placed = { action: "place", source: { draftId: "d1" }, target: { component: "Stats" }, position: "after" };
    expect(asked.at(-1)).toMatchObject(placed);
    const places = () => asked.filter((a) => a.action === "place").length;
    const before = places();
    // The diff makes way for the answer, and opens again with the new code.
    await say("make it denser");
    await expect(review).toHaveCount(0);
    await expect(log).toContainText("Tightening it up.");
    release();
    await expect(chat).toContainText("Changed PricingCard: Denser pricing card");
    await expect(review.getByRole("button", { name: "Write to Welcome.tsx" })).toBeVisible();
    expect(places()).toBe(before + 1);
    expect(asked.at(-1)).toMatchObject(placed);

    // It's still there after a look at the live page and a reload, and a message that failed can be sent again.
    await review.getByRole("button", { name: "Keep as draft" }).click();
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(chat).toHaveCount(0);
    await page.reload();
    await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" }).click();
    await expect(log).toContainText("Changed PricingCard");
    await say("break");
    await expect(log).toContainText("Rate limit reached.");
    const chats = () => asked.filter((a) => a.action === "chat").length;
    const tried = chats();
    await chat.getByRole("button", { name: "Try again" }).click();
    await expect.poll(chats).toBe(tried + 1);
    await chat.getByRole("button", { name: "End chat" }).click();

    // From the live page, with nothing selected: asking for something new starts a conversation, a change needs a selection.
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await say("make it bigger");
    await expect(page.getByRole("status").filter({ hasText: "Select what to change first" })).toBeVisible();
    await say("Create me a new component");
    await expect(log).toContainText("How many plans should it show?");
    // Said all at once, nothing is asked.
    await say("/create a pricing card with three plans below the stats");
    await expect(review.getByRole("button", { name: "Write to Welcome.tsx" })).toBeVisible();
    await expect(chat).not.toContainText("How many plans");
    expect(asked.filter((a) => a.action === "draft").at(-1)).toMatchObject({ near: "src/components/Stats.tsx" });
    expect(asked.at(-1)).toMatchObject(placed);

    // Not there after all: pick the place by clicking a card.
    await review.getByRole("button", { name: "Somewhere else" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Click the card PricingCard goes next to or into" })).toBeVisible();
    await welcome.getByRole("button", { name: "Select Welcome" }).click();
    await page.getByRole("dialog", { name: "Link PricingCard to Welcome" }).getByRole("button", { name: "Before it" }).click();
    await expect(review).toContainText("Render PricingCard");
    expect(asked.at(-1)).toMatchObject({ action: "place", target: { component: "Welcome" }, position: "before" });
    await review.getByRole("button", { name: "Discard" }).click();
    await expect(card).toBeVisible();
  });

  test("an element dragged from the palette lands exactly where the line shows, styled like its neighbour, with its fit measured", async ({
    page,
  }) => {
    const asked: Record<string, unknown>[] = [];
    await page.route("**/__point-edit/compose", (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      asked.push(body);
      if (body.action === "list") return route.fulfill({ json: { ok: true, action: "list", drafts: [] } });
      return route.fulfill({ json: planFor("Add a button right after the button “Read the docs” in Welcome (Welcome.tsx:14)") });
    });
    await writes(page);
    await page.goto("/?pointedit");
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("treeitem", { name: "Welcome", exact: true }).getByRole("button", { name: "Select Welcome" }).click();
    const full = page.getByRole("region", { name: "Welcome, full size" });
    await full.getByRole("button", { name: "Elements" }).click();
    const docs = full.locator("[data-marker=element]").filter({ hasText: "Button" }).nth(1);
    const box = (await docs.boundingBox())!;

    await dragTo(
      page,
      page.getByRole("button", { name: "Button: drag it where it goes" }),
      box.x + box.width - 6,
      box.y + box.height / 2,
      () => expect(full.locator('[data-insertion="after"]')).toBeVisible(),
    );
    await expect.poll(() => asked.at(-1)?.action).toBe("element");
    const docsClass = await page.getByRole("button", { name: "Read the docs" }).getAttribute("class");
    expect(asked.at(-1)).toMatchObject({
      element: { kind: "button", className: docsClass },
      target: { file: "src/components/Welcome.tsx", component: "Welcome" },
      position: "after",
      label: "button “Read the docs”",
    });
    // It fits and changes one place, so there's nothing to review.
    await told(page, "Added the Button after button “Read the docs”");
    await expect(page.getByRole("region", { name: "Code change" })).toHaveCount(0);
  });

  test("an element that would overlap what's there is measured in the real layout and blocked until you place it anyway", async ({
    page,
  }) => {
    await page.route("**/__point-edit/compose", (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body.action === "list") return route.fulfill({ json: { ok: true, action: "list", drafts: [] } });
      return route.fulfill({
        json: planFor("Add a text right before the div “Beacon alert resolved” in Activity", "src/components/Activity.tsx"),
      });
    });
    await page.goto("/?pointedit");
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("treeitem", { name: "Activity", exact: true }).getByRole("button", { name: "Select Activity" }).click();
    const full = page.getByRole("region", { name: "Activity, full size" });
    await expect(full).toContainText("100%");
    // The gap above the "Beacon" row, where Atlas's absolutely positioned tooltip hangs.
    const gap = await page.evaluate(() => {
      const section = document.querySelector('[data-pe-id^="src/components/Activity.tsx:3:"]')!.getBoundingClientRect();
      const row = Array.from(document.querySelectorAll("span")).find((s) => s.textContent === "Beacon")!.parentElement!;
      const r = row.getBoundingClientRect();
      return { x: r.left - section.left + r.width / 2, y: r.top - section.top - 4 };
    });
    const screen = (await full.locator("[data-screen]").boundingBox())!;
    await dragTo(page, page.getByRole("button", { name: "Text: drag it where it goes" }), screen.x + gap.x, screen.y + gap.y);

    const review = page.getByRole("region", { name: "Code change" });
    await expect(review.getByRole("list", { name: "Checks" })).toContainText("Fits ✕");
    await expect(review.getByRole("alert")).toContainText("The new text would overlap the text “Deployed by Priya”");
    const write = review.getByRole("button", { name: "Write to Activity.tsx" });
    await expect(write).toBeDisabled();
    await review.getByRole("checkbox", { name: "Place it anyway" }).check();
    await expect(write).toBeEnabled();
    await review.getByRole("button", { name: "Discard" }).click();
  });

  /** Drafts are real files in the playground: this test's may not stay behind, even if it fails. */
  let blankName = "";
  test.afterEach(async ({ request }) => {
    if (!blankName) return;
    const list = await (await request.post("/__point-edit/compose", { data: { action: "list" } })).json();
    for (const d of (list.drafts ?? []) as { id: string; name: string }[])
      if (d.name === blankName) await request.post("/__point-edit/compose", { data: { action: "discard", draftId: d.id } });
    blankName = "";
  });

  test("the wheel zooms the board too, and moves it with Shift", async ({ page }) => {
    await planned(page);
    const zoom = page.getByLabel("Zoom level");
    const before = parseInt((await zoom.textContent())!);
    await page.mouse.move(60, 700);
    await page.mouse.wheel(0, -200);
    await expect.poll(async () => parseInt((await zoom.textContent())!)).toBeGreaterThan(before);
    const now = await zoom.textContent();
    await page.keyboard.down("Shift");
    await page.mouse.wheel(0, 120);
    await page.keyboard.up("Shift");
    await expect(zoom).toHaveText(now!);
  });

  test("Dev Mode has its own address, and the plain one is just the app", async ({ page }) => {
    const bar = page.getByRole("button", { name: /^Exit Dev Mode/ });
    await page.goto("/?tab=a%20b");
    await page.getByRole("button", { name: "Open Dev Mode" }).click();
    await expect(page).toHaveURL(/\?tab=a%20b&pointedit$/);
    await page.reload();
    await bar.click();
    await expect(page).toHaveURL(/\?tab=a%20b$/);
    await page.goto("/?pointedit");
    await expect(bar).toBeVisible();
    await page.goto("/");
    await page.reload();
    await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
    await expect(bar).toHaveCount(0);
  });

  test("the full-size view zooms with the wheel at the pointer, moves, and fits again", async ({ page }) => {
    await planned(page);
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("treeitem", { name: "Welcome", exact: true }).getByRole("button", { name: "Select Welcome" }).click();
    const full = page.getByRole("region", { name: "Welcome, full size" });
    const screen = full.locator("[data-screen]");
    await expect(screen).toBeVisible();
    const box = async () => (await screen.boundingBox())!;
    const board = await page.getByLabel("Zoom level").textContent();
    const start = await box();
    const at = { x: start.x + start.width * 0.25, y: start.y + start.height * 0.25 };

    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => (await box()).width).toBeGreaterThan(start.width * 1.4);
    // What was under the pointer still is, and the board behind didn't move.
    const big = await box();
    expect((at.x - big.x) / big.width).toBeCloseTo(0.25, 1);
    expect((at.y - big.y) / big.height).toBeCloseTo(0.25, 1);
    await expect(page.getByLabel("Zoom level")).toHaveText(board!);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/zoom.png` });

    // Space + drag moves the view, not a part.
    await page.keyboard.down("Space");
    await page.mouse.down();
    await page.mouse.move(at.x + 80, at.y + 40, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    expect((await box()).x).toBeCloseTo(big.x + 80, 0);
    expect((await box()).y).toBeCloseTo(big.y + 40, 0);
    await expect(page.getByRole("region", { name: "Code change" })).toHaveCount(0);

    // Clicks and drops still land on what's under the pointer.
    const moved = await box();
    await page.mouse.click(moved.x + moved.width * 0.1, moved.y + moved.height * 0.1);
    await expect(dock(page)).toContainText("Heading “Welcome back");
    await dragTo(page, page.getByRole("button", { name: "Button: drag it where it goes" }), at.x + 100, at.y + 200, () =>
      expect(full.locator("[data-insertion]")).toBeVisible(),
    );
    await told(page, "Added the Button");

    await page.keyboard.press("0");
    await expect.poll(async () => (await box()).width).toBeCloseTo(start.width, 0);
    await full.getByRole("button", { name: "Zoom the preview out" }).click();
    await expect.poll(async () => (await box()).width).toBeLessThan(start.width);
    await full.getByRole("button", { name: "Fit the preview" }).click();
    await expect.poll(async () => (await box()).width).toBeCloseTo(start.width, 0);
  });

  test("a new component's name is checked as it's typed", async ({ page }) => {
    await page.goto("/?pointedit");
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("button", { name: "New component" }).click();
    const composer = page.getByRole("region", { name: "New component" });
    const name = composer.getByRole("textbox", { name: "Name" });
    const blank = composer.getByRole("button", { name: "Start blank" });
    await name.fill("pricing card");
    await expect(composer).toContainText("Use letters and numbers only");
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(blank).toBeDisabled();
    await name.fill("Welcome");
    await expect(composer).toContainText("Welcome already exists.");
    await name.fill("PricingCard");
    await expect(name).not.toHaveAttribute("aria-invalid");
    await expect(blank).toBeEnabled();
  });

  test("a blank component is built by dropping elements on its card and into its full-size view, with no AI", async ({
    page,
  }) => {
    // Each drop is checked and saved by the one dev server every test shares, so it can take a while.
    test.slow();
    const saved = { timeout: 20_000 };
    const name = (blankName = `E2ePlan${crypto.randomUUID().slice(0, 8)}`);
    await page.goto("/?pointedit");
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("button", { name: "New component" }).click();
    const composer = page.getByRole("region", { name: "New component" });
    await composer.getByRole("textbox", { name: "Name" }).fill(name);
    await composer.getByRole("button", { name: "Start blank" }).click();

    const card = page.getByRole("article", { name: `Draft ${name}` });
    await expect(card).toContainText("Blank. Drag elements into it.", saved);
    await expect(card.getByRole("heading")).toHaveCount(0);
    // Starting blank opens the palette.
    await expect(page.getByRole("region", { name: "Elements" })).toBeVisible();

    // Its preview loads, and the board refits around the new card: drop once both are done.
    await expect(card.locator("[data-frame] section")).toBeAttached(saved);
    let cardBox = (await card.boundingBox())!;
    await expect
      .poll(async () => {
        const before = cardBox;
        cardBox = (await card.boundingBox())!;
        return cardBox.x === before.x && cardBox.y === before.y;
      })
      .toBe(true);
    await dragTo(page, page.getByRole("button", { name: "Button: drag it where it goes" }), cardBox.x + 60, cardBox.y + 60);
    await page
      .getByRole("dialog", { name: `Add Button to ${name}` })
      .getByRole("button", { name: "At the bottom" })
      .click();
    await expect(card.getByRole("button", { name: "New button" })).toBeVisible(saved);

    await card.getByRole("button", { name: `Open ${name} full size` }).click();
    const full = page.getByRole("region", { name: `Draft ${name}, full size` });
    // A draft opens like any other component: the inspector shows its code.
    await expect(dock(page)).toContainText(name);
    const button = (await full.getByRole("button", { name: "New button" }).boundingBox())!;
    await dragTo(page, page.getByRole("button", { name: "Text: drag it where it goes" }), button.x + 20, button.y + 3, () =>
      expect(full.locator("[data-insertion]")).toBeVisible(),
    );
    // Its words are open for typing.
    await expect(full.getByRole("textbox", { name: "Text", exact: true })).toBeFocused(saved);
    await page.keyboard.press("Escape");
    const text = full.getByText("New text. Say what this part is about.");
    await expect(text).toBeVisible(saved);
    expect((await text.boundingBox())!.y).toBeLessThan((await full.getByRole("button", { name: "New button" }).boundingBox())!.y);

    // Below them is empty space: with Alt it goes exactly where it's dropped.
    const root = (await full.locator("section").boundingBox())!;
    await page.keyboard.down("Alt");
    await dragTo(
      page,
      page.getByRole("button", { name: "Badge: drag it where it goes" }),
      root.x + root.width - 60,
      root.y + root.height - 6,
      () => expect(full.locator('[data-insertion="free"]')).toBeVisible(),
    );
    await page.keyboard.up("Alt");
    await expect(full.getByRole("textbox", { name: "Text", exact: true })).toHaveValue("New", saved);
    await page.keyboard.press("Escape");
    const badge = full.getByText("New", { exact: true });
    await expect(badge).toHaveClass(/absolute bottom-\S+ right-\S+/, saved);
    await dock(page).getByRole("tab", { name: "Code", exact: true }).click();
    await expect(dock(page).getByRole("figure", { name: /^Code of/ })).toContainText("absolute bottom-", saved);
    const at = (await badge.boundingBox())!;
    expect(at.x + at.width).toBeGreaterThan(root.x + root.width - 90);

    // A plain drag moves the view of a draft too.
    const before = (await text.boundingBox())!;
    await page.mouse.move(before.x + 10, before.y + 5);
    await page.mouse.down();
    await page.mouse.move(before.x + 50, before.y + 35, { steps: 4 });
    await page.mouse.up();
    expect((await text.boundingBox())!.x).toBeCloseTo(before.x + 40, 0);
    expect((await text.boundingBox())!.y).toBeCloseTo(before.y + 30, 0);

    // It's a file in the repo, so it's still there after a reload.
    await page.reload();
    await expect(card.getByText("New text. Say what this part is about.")).toBeVisible(saved);
    await card.getByRole("button", { name: `Open ${name} full size` }).click();

    await full.getByRole("button", { name: "Close full size" }).click();
    await card.getByRole("button", { name: `Delete ${name}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(card).toHaveCount(0, saved);
  });

  /** Answers every canvas request with a plan, and records what was asked. */
  async function planned(page: Page) {
    const asked: Record<string, unknown>[] = [];
    await page.route("**/__point-edit/compose", (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      asked.push(body);
      if (body.action === "list") return route.fulfill({ json: { ok: true, action: "list", drafts: [] } });
      return route.fulfill({ json: planFor(`Planned ${String(body.action)}`) });
    });
    await writes(page);
    await page.goto("/?pointedit");
    return asked;
  }

  test("the page and the canvas switch from the Dev Mode bar, and /select picks a component by name", async ({ page }) => {
    await planned(page);
    const bar = page.getByRole("group", { name: "View" });
    await expect(bar.getByRole("button", { name: "Edit" })).toHaveAttribute("aria-pressed", "true");
    await bar.getByRole("button", { name: "Preview" }).click();
    await expect(canvas(page)).toHaveCount(0);
    await bar.getByRole("button", { name: "Edit" }).click();
    await expect(canvas(page)).toBeVisible();

    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("/select Welcome");
    await page.keyboard.press("Enter");
    await dock(page).getByRole("tab", { name: "Code", exact: true }).click();
    await expect(dock(page)).toContainText("src/components/Welcome.tsx");
  });

  test("a part is dragged to a new place inside its component, or moved a step, as a checked code change", async ({ page }) => {
    const asked = await planned(page);
    await page.getByRole("treeitem", { name: "Welcome", exact: true }).getByRole("button", { name: "Select Welcome" }).click();
    const full = page.getByRole("region", { name: "Welcome, full size" });
    await full.getByRole("button", { name: "Elements" }).click();
    const buttons = full.locator("[data-marker=element]").filter({ hasText: "Button" });
    const first = (await buttons.nth(0).boundingBox())!;
    const docs = (await buttons.nth(1).boundingBox())!;
    const drag = async () => {
      await page.mouse.move(docs.x + docs.width / 2, docs.y + docs.height / 2);
      await page.mouse.down();
      await page.mouse.move(first.x + 6, first.y + first.height / 2, { steps: 10 });
    };
    // Until Move is on, a drag moves the view and selects nothing.
    const move = full.getByRole("button", { name: "Move", exact: true });
    await expect(move).toHaveAttribute("aria-pressed", "false");
    await drag();
    await expect(full.locator("[data-insertion]")).toHaveCount(0);
    await page.mouse.up();
    const panned = (await buttons.nth(1).boundingBox())!;
    // Firefox reports the mouse in whole pixels.
    expect(Math.abs(panned.x - docs.x - (first.x + 6 - (docs.x + docs.width / 2)))).toBeLessThan(1);
    await expect(dock(page)).not.toContainText("Button “Read the docs”");
    await page.keyboard.press("0");
    await expect.poll(async () => (await buttons.nth(1).boundingBox())!.x).toBeCloseTo(docs.x, 0);
    // A click still selects.
    await page.mouse.click(docs.x + docs.width / 2, docs.y + docs.height / 2);
    await expect(dock(page)).toContainText("Button “Read the docs”");
    // Nor does it select the tags' text, which the next drag would pick up instead of the part.
    expect(await page.evaluate(() => String(getSelection()))).toBe("");
    expect(asked.filter((a) => a.action === "move")).toHaveLength(0);

    await move.click();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/move-on.png` });
    await drag();
    await expect(full.locator('[data-insertion="before"]')).toBeVisible();
    await page.mouse.up();
    await expect.poll(() => asked.at(-1)?.action).toBe("move");
    expect(asked.at(-1)).toMatchObject({
      position: "before",
      source: { file: "src/components/Welcome.tsx" },
      target: { file: "src/components/Welcome.tsx" },
    });
    await told(page, "Moved the button “Read the docs”");

    // The same, without dragging.
    const count = asked.length;
    await page.mouse.click(docs.x + docs.width / 2, docs.y + docs.height / 2);
    await page.keyboard.press("Alt+ArrowUp");
    await expect.poll(() => asked.length).toBeGreaterThan(count);
    expect(asked.at(-1)).toMatchObject({ action: "move", position: "before" });

    await full.getByRole("button", { name: "Tidy layout" }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("tidy");
  });

  test("with Alt a drop goes exactly there, showing its distance from all four borders", async ({ page }) => {
    const asked = await planned(page);
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("treeitem", { name: "Welcome", exact: true }).getByRole("button", { name: "Select Welcome" }).click();
    const full = page.getByRole("region", { name: "Welcome, full size" });
    const screen = full.locator("[data-screen]");
    await expect(screen).toBeVisible();
    const box = (await screen.boundingBox())!;
    const spot = { x: box.x + box.width * 0.7, y: box.y + box.height * 0.75 };
    const free = full.locator('[data-insertion="free"]');
    const button = page.getByRole("button", { name: "Button: drag it where it goes" });
    await page.keyboard.down("Alt");
    await dragTo(page, button, spot.x, spot.y, async () => {
      await expect(free).toContainText(/(top|bottom)-\d+ (left|right)-\d+/);
      for (const side of ["top", "right", "bottom", "left"])
        await expect(full.locator(`[data-distance=${side}]`)).toHaveText(/^\d+$/);
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/free.png` });
    });
    await page.keyboard.up("Alt");
    await expect.poll(() => asked.at(-1)?.action).toBe("element");
    expect(asked.at(-1)).toMatchObject({
      position: "inside-end",
      target: { component: "Welcome" },
      free: { classes: expect.stringMatching(/^absolute bottom-\S+ right-\S+$/), relative: true },
      element: { className: expect.stringContaining("absolute bottom-") },
    });
    await told(page, "Added the Button");
    // Measuring leaves nothing behind on the page.
    await expect(page.locator('section[style*="relative"]')).toHaveCount(0);

    // Without it, it joins the layout, at that height.
    await dragTo(page, button, spot.x, spot.y, async () => {
      await expect(free).toHaveCount(0);
      await expect(full.locator("[data-insertion]")).toBeVisible();
    });
    await expect.poll(() => asked.filter((r) => r.action === "element").length).toBe(2);
    expect(asked.at(-1)!.free).toEqual({ classes: expect.stringMatching(/^mt-6 md:mt-\S+ ml-auto md:mr-\S+ w-fit block$/) });
  });

  test("whole components and existing parts are placed freely too", async ({ page }) => {
    const asked = await planned(page);
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("treeitem", { name: "Welcome", exact: true }).getByRole("button", { name: "Select Welcome" }).click();
    const full = page.getByRole("region", { name: "Welcome, full size" });
    const box = (await full.locator("[data-screen]").boundingBox())!;
    const tile = (name: string) => page.getByRole("button", { name: `${name}: drag it where it goes` });

    await page.keyboard.down("Alt");
    await dragTo(page, tile("StatCard"), box.x + box.width * 0.6, box.y + box.height * 0.7, async () => {
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/component.png` });
    });
    await page.keyboard.up("Alt");
    // It's on the page already, so it asks before adding a second one.
    const already = page.getByRole("alertdialog", { name: "StatCard is already on the page" });
    await already.getByRole("button", { name: "Add a copy" }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("place");
    expect(asked.at(-1)).toMatchObject({
      source: { component: "StatCard" },
      target: { component: "Welcome" },
      position: "inside-end",
      free: { classes: expect.stringMatching(/^absolute .* w-\S+ max-w-full$/) },
    });
    await told(page, "Added StatCard");

    await dragTo(page, tile("Stats"), box.x + box.width * 0.6, box.y + box.height * 0.7);
    await page.getByRole("alertdialog", { name: "Stats is already on the page" }).getByRole("button", { name: "Move it" }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("move");
    expect(asked.at(-1)).toMatchObject({ source: { component: "Stats" }, target: { component: "Welcome" }, label: "Stats" });
    expect(asked.at(-1)!.copy).toBeFalsy();
    await told(page, "Moved the Stats");

    // App renders Welcome, so it can't go in it.
    await dragTo(page, tile("App"), box.x + box.width * 0.6, box.y + box.height * 0.7);
    await expect(page.getByText("App can't go inside itself.")).toBeVisible();

    await full.getByRole("button", { name: "Move", exact: true }).click();
    await full.getByRole("button", { name: "Elements" }).click();
    const docs = full.locator("[data-marker=element]").filter({ hasText: "Button" }).nth(1);
    const from = (await docs.boundingBox())!;
    // What was added last is selected, and a drag inside it would move all of it.
    await page.mouse.click(from.x + from.width / 2, from.y + from.height / 2);
    await expect(dock(page)).toContainText("Button “Read the docs”");
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.keyboard.down("Alt");
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.8, { steps: 8 });
    await expect(full.locator('[data-insertion="free"]')).toBeVisible();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    // The move before it may still be finishing: this one waits its turn.
    await expect.poll(() => asked.at(-1)).toMatchObject({ action: "move", free: { classes: expect.stringMatching(/^absolute bottom-\S+ left-\S+$/) } });
    await told(page, "Moved the button");
  });

  test("a card's menu adds a component beside it, or replaces it, without dragging", async ({ page }) => {
    const asked = await planned(page);
    const actions = page.getByRole("button", { name: "Actions for Welcome", exact: true });
    const menu = page.getByRole("dialog", { name: "Actions for Welcome" });
    await actions.click();
    await menu.getByLabel("Component").selectOption({ label: "Stats" });
    await menu.getByLabel("Where").selectOption("after");
    await menu.getByRole("button", { name: "Add a copy", exact: true }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("place");
    // It goes into the file that shows Welcome.
    expect(asked.at(-1)).toMatchObject({ position: "after", target: { component: "Welcome", usage: [{ file: "src/App.tsx" }] } });
    await page.getByRole("region", { name: "Code change" }).getByRole("button", { name: "Discard" }).click();

    await actions.click();
    await menu.getByRole("button", { name: "Replace with…" }).click();
    await menu.getByRole("button", { name: "Replace", exact: true }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("replace");
  });

  test("a card's menu moves a component that's on the page next to it, with a layout warning", async ({ page }) => {
    const asked = await planned(page);
    const menu = page.getByRole("dialog", { name: "Actions for Topbar" });
    await page.getByRole("button", { name: "Actions for Topbar", exact: true }).click();
    // Adding an existing component makes a second one, and says so.
    await menu.getByLabel("Component").selectOption({ label: "Welcome" });
    await expect(menu.getByRole("note")).toContainText("This adds a second Welcome");

    await menu.getByRole("button", { name: "Move here…" }).click();
    await expect(menu.getByRole("note")).toContainText("This changes the page's layout and can break it.");
    await expect(menu.getByRole("note")).not.toContainText("second");
    // Not itself.
    await expect(menu.getByLabel("Component").locator("option", { hasText: /^Topbar$/ })).toHaveCount(0);
    await menu.getByLabel("Component").selectOption({ label: "Welcome" });
    await menu.getByLabel("Where").selectOption("before");
    await menu.getByRole("button", { name: "Move", exact: true }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("move");
    const move = asked.at(-1)!;
    expect(move.copy).toBeFalsy();
    expect(move).toMatchObject({
      position: "before",
      label: "Welcome",
      source: { file: "src/components/Welcome.tsx", component: "Welcome" },
      target: { file: "src/components/Topbar.tsx", component: "Topbar" },
    });
  });

  test("dragging a component's card onto another moves it; a copy is a separate choice", async ({ page }) => {
    const asked = await planned(page);
    const item = (name: string) => page.getByRole("tree", { name: "Components" }).getByRole("treeitem", { name, exact: true });
    const menu = page.getByRole("dialog", { name: "Link Welcome to Topbar" });
    const drag = async () => {
      await item("Welcome").hover();
      await page.getByRole("button", { name: "Drag to link Welcome" }).dragTo(item("Topbar"));
    };
    await drag();
    const move = menu.getByRole("group", { name: "Move it here" });
    await expect(move.getByRole("note")).toContainText("Moving can break the layout.");
    await move.getByRole("button", { name: "Before it" }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("move");
    expect(asked.at(-1)).toMatchObject({
      position: "before",
      label: "Welcome",
      source: { component: "Welcome" },
      target: { component: "Topbar" },
    });
    expect(asked.at(-1)!.copy).toBeFalsy();
    await page.getByRole("region", { name: "Code change" }).getByRole("button", { name: "Discard" }).click();

    await drag();
    await menu.getByRole("group", { name: "Or add a copy" }).getByRole("button", { name: "After it" }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("place");
  });

  test("an element's card copies it into a component you pick", async ({ page }) => {
    const asked = await planned(page);
    await page.getByRole("tab", { name: "Elements" }).click();
    const card = page
      .getByRole("tree", { name: "Elements by type" })
      .getByRole("treeitem", { name: "Button" })
      .filter({ hasText: "New project" });
    // Elements are copied or moved, not wired.
    await expect(page.getByRole("button", { name: /^Drag to link/ })).toHaveCount(0);
    await card.getByRole("button", { name: /^Actions for Button/ }).click();
    const menu = page.getByRole("dialog", { name: /^Actions for/ });
    await menu.getByRole("button", { name: "Copy to…" }).click();
    await menu.getByLabel("Component").selectOption({ label: "Activity" });
    await menu.getByRole("button", { name: "Copy", exact: true }).click();
    await expect.poll(() => asked.at(-1)?.action).toBe("move");
    expect(asked.at(-1)).toMatchObject({ copy: true, source: { file: "src/components/Welcome.tsx" } });
  });

  test("one component is one card, even when it renders several outer elements", async ({ page }) => {
    await planned(page);
    const board = page.getByRole("tree", { name: "Components" });
    await expect(board.getByRole("treeitem", { name: "Sidebar", exact: true })).toHaveCount(1);
    await expect(board.getByRole("treeitem", { name: "TryIt", exact: true })).toHaveCount(1);
  });
});

test.describe("Demo dashboard", () => {
  test("a demo answer previews without a key, and the checklist ticks itself off", async ({ page }) => {
    await open(page);
    await page.evaluate(() => localStorage.removeItem("acme:try-it"));
    await page.reload();
    await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible();
    const checklist = page.getByRole("region", { name: "Try Point-and-Edit" });
    await expect(checklist).toContainText("0 of 6");

    await pick(page.getByRole("button", { name: "Read the docs", exact: true }));
    await expect(checklist).toContainText("1 of 6");
    const bar = page.getByRole("combobox", { name: "Command bar" });
    await bar.fill("make it a pill");
    await bar.press("Enter");
    const preview = page.getByLabel("AI preview");
    await expect(preview).toContainText("Fully rounded corners");
    await expect(preview).toContainText("demo answer (no API key)");
    await expect(preview).toContainText("−rounded-lg");
    await page.keyboard.press("k");
    await expect(checklist).toContainText("3 of 6");
    await expect(page.getByRole("button", { name: "Read the docs", exact: true })).toHaveClass(/rounded-full/);
  });
});
