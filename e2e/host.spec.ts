import { expect, test, type Page } from "@playwright/test";

/** Dev Mode inside an app with habits of its own: single-key shortcuts, hover copies, icons. */

const dock = (page: Page) => page.getByRole("dialog", { name: "Point and Edit inspector" });
const bar = (page: Page) => page.getByRole("combobox", { name: "Command bar" });
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard);

async function open(page: Page, view: "page" | "canvas" = "page") {
  await page.addInitScript((v) => {
    localStorage.setItem("pe:view", v);
    // Like a CRM or an issue tracker: any key outside a field is a shortcut, and is used up.
    const w = window as unknown as { heard: string[] };
    w.heard = [];
    document.addEventListener("keydown", (e) => {
      if ((e.target as Element).closest?.("input, textarea")) return;
      w.heard.push(e.key);
      e.preventDefault();
    });
  }, view);
  await page.goto("/?pointedit");
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible();
}

/** The overlay as it runs in a project without Tailwind. */
const withoutTailwind = (page: Page) =>
  page.addInitScript(() => {
    let config: object | undefined;
    Object.defineProperty(window, "__POINT_EDIT__", { get: () => config, set: (v: object) => (config = { ...v, tailwind: false }) });
  });

for (const view of ["page", "canvas"] as const)
  test(`typing in the command bar never reaches the app's shortcuts (${view})`, async ({ page }) => {
    await open(page, view);
    // Anywhere on the bar is the field.
    await page.getByText("Nothing selected").click();
    await expect(bar(page)).toBeFocused();
    await page.keyboard.type("make the text bigger next", { delay: 5 });
    await expect(bar(page)).toHaveValue("make the text bigger next");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("/nope");
    await expect(bar(page)).toHaveValue("/nope");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Unknown command/)).toBeVisible();
    await expect(bar(page)).toBeFocused();
    expect(await heard(page)).toEqual([]);
  });

test("the app's shortcuts wait while Dev Mode is open, and work again after", async ({ page }) => {
  await open(page);
  await page.keyboard.press("n");
  expect(await heard(page)).toEqual([]);
  await page.keyboard.press("Shift+D");
  await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
  await page.keyboard.press("n");
  expect(await heard(page)).toContain("n");
});

test("selecting a copy the app draws on hover keeps the original selected, with no false alarm", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const cell = document.querySelector("main h2")!;
    cell.id = "original";
    const show = () => {
      const r = cell.getBoundingClientRect();
      const copy = cell.cloneNode(true) as HTMLElement;
      copy.id = "copy";
      Object.assign(copy.style, { position: "fixed", left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px`, margin: 0 });
      copy.addEventListener("pointerleave", () => copy.remove());
      document.body.append(copy);
    };
    cell.addEventListener("pointerenter", show, { once: true });
  });
  const b = (await page.locator("#original").boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + b.height / 2, { steps: 4 });
  await expect(page.locator("#copy")).toBeVisible();
  await page.mouse.click(b.x + 20, b.y + b.height / 2);
  await expect(dock(page)).toBeVisible();
  // The mouse leaves it.
  await dock(page).getByRole("tab", { name: "Code" }).click();
  await expect(page.locator("#copy")).toHaveCount(0);
  // Longer than the check that drops a selection whose element is gone.
  await page.waitForTimeout(800);
  await expect(dock(page)).toBeVisible();
  await expect(dock(page).getByRole("tab", { name: /Problems/ })).toHaveCount(0);

  await page.locator("body").press("Escape");
  await expect(dock(page)).toHaveCount(0);
  await expect(page.getByText(/^Selected /)).toHaveCount(0);
});

test("Diagnose leaves out Dev Mode's own cursor and the preview's inline styles", async ({ page }) => {
  await page.route("**/__point-edit/ai", (route) =>
    route.fulfill({
      json: {
        ok: true,
        model: "test-model",
        patch: { summary: "Bigger", note: "", ops: [{ op: "setStyle", property: "font-size", value: "40px" }, { op: "setStyle", property: "cursor", value: "help" }] },
      },
    }),
  );
  await open(page);
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = ".app-cell { cursor: pointer; font-size: 20px }";
    document.head.append(style);
    document.querySelector("main h2")!.classList.add("app-cell");
  });
  await page.locator("main h2").first().dispatchEvent("click");
  await dock(page).getByRole("tab", { name: /Problems/ }).click();
  await expect(dock(page).getByText("app-cell is overridden")).toHaveCount(0);
  await bar(page).fill("make it bigger");
  await bar(page).press("Enter");
  await expect(page.getByText(/by test-model/)).toBeVisible();
  // The inspector shows the size the preview came to rest at, and the real one after Discard.
  const height = () => page.locator("main h2").first().evaluate((el) => `${Math.round(el.getBoundingClientRect().height)}`);
  const shown = async () => (await dock(page).getByText(/^\d+ × \d+$/).first().innerText()).split(" × ")[1];
  const before = await height();
  await expect.poll(async () => (await shown()) === (await height())).toBe(true);
  await page.getByRole("button", { name: /Discard/ }).click();
  await expect.poll(height).not.toBe(before);
  await expect.poll(async () => (await shown()) === (await height())).toBe(true);
  await bar(page).fill("make it bigger");
  await bar(page).press("Enter");
  await expect(page.getByText(/by test-model/)).toBeVisible();
  await page.locator("main h2").first().dispatchEvent("click");
  await expect(dock(page).getByRole("tab", { name: /Problems/ })).toHaveAttribute("aria-selected", "true");
  await expect(dock(page).getByText("app-cell is overridden")).toHaveCount(0);
});

test("an icon is selected whole, and a new selection leaves Changes; what isn't there has no tab", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const icon = document.createElement("div");
    icon.innerHTML = '<svg id="icon" data-pe-id="src/Icon.tsx:2:3:Icon" width="20" height="20" viewBox="0 0 20 20"><path data-pe-id="src/Icon.tsx:3:5:Icon" d="M0 0h20v20H0z"/></svg>';
    document.querySelector("main")!.prepend(icon);
  });
  await page.locator("main h2").first().dispatchEvent("click");
  await dock(page).getByRole("button", { name: /^Changes/ }).click();
  await expect(dock(page)).toContainText("No changes yet");
  // And back to the same part.
  await dock(page).getByRole("button", { name: "Back to the selected part" }).click();
  await expect(dock(page).getByRole("tab", { name: "Inspect" })).toHaveAttribute("aria-selected", "true");
  await dock(page).getByRole("button", { name: /^Changes/ }).click();
  await page.locator("#icon path").dispatchEvent("click");
  await expect(dock(page).getByText(/^Icon/).first()).toBeVisible();
  await expect(dock(page).getByRole("tab", { name: "Inspect" })).toHaveAttribute("aria-selected", "true");
  await expect(dock(page).getByRole("tab")).toHaveText(["Inspect", "Code"]);
});

test("says who answers, and what /agent still needs", async ({ page }) => {
  await open(page);
  await expect(page.getByText("Demo AI")).toBeVisible();
  await page.locator("main h2").first().dispatchEvent("click");
  await bar(page).fill("/agent");
  await bar(page).press("Enter");
  await expect(page.getByText("/agent needs some text")).toBeVisible();
});

test("without Tailwind, says on selection that a style change can't be written, and again on its preview", async ({ page }) => {
  await withoutTailwind(page);
  await page.route("**/__point-edit/ai", (route) =>
    route.fulfill({ json: { ok: true, model: "test-model", patch: { summary: "Bigger", note: "", ops: [{ op: "setStyle", property: "font-size", value: "40px" }] } } }),
  );
  await open(page);
  await page.locator("main h2").first().dispatchEvent("click");
  await expect(page.getByText(/Style changes here go to your editor or agent: .*aren't written in this file/)).toBeVisible();
  await bar(page).fill("make it bigger");
  await bar(page).press("Enter");
  await expect(page.getByRole("region", { name: "AI preview" })).toContainText("can't be written straight to your code");
  await page.getByRole("button", { name: /^Keep/ }).click();
  await dock(page).getByRole("button", { name: /^Changes/ }).click();
  await expect(dock(page)).toContainText("Send it to your editor or agent instead.");
});

test("asking again over a preview sends the same facts, so the answer is the same", async ({ page }) => {
  const asked: { context: unknown; again?: boolean }[] = [];
  await page.route("**/__point-edit/ai", (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, model: "test-model", patch: { summary: "Bigger", note: "", ops: [{ op: "setStyle", property: "font-size", value: "80px" }] } } });
  });
  await open(page);
  await page.locator("main h2").first().dispatchEvent("click");
  for (const i of [1, 2]) {
    await bar(page).fill("make it bigger");
    await bar(page).press("Enter");
    await expect.poll(() => asked.length).toBe(i);
    // At its full size: asking again takes the preview off, which moves back over a moment.
    await expect.poll(() => page.locator("main h2").first().evaluate((el) => getComputedStyle(el).fontSize)).toBe("80px");
  }
  expect(asked[1]).toEqual(asked[0]);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => asked.length).toBe(3);
  expect(asked[2].again).toBe(true);
});

test("without Tailwind, an element dropped in empty space goes into the layout and says how it looks", async ({ page }) => {
  await withoutTailwind(page);
  const asked: { element: { kind: string }; free?: unknown }[] = [];
  const draft = { id: "bare", name: "Bare", file: "src/Bare.tsx", description: "", summary: "Blank", code: "", previewUrl: "/bare-draft.js", css: null, checks: [], review: { verdict: "unavailable", issues: [] }, model: "none", attempts: 1, context: [], children: [], status: "draft" };
  await page.route("**/bare-draft.js*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `import React from "/node_modules/.vite/deps/react.js"; export default () => React.createElement("section", { "data-pe-id": ".point-edit/drafts/bare.tsx:3:5:Bare", style: { minHeight: 300, border: "1px dashed" } }, React.createElement("p", { "data-pe-id": ".point-edit/drafts/bare.tsx:4:7:Bare" }, "Words"));`,
    }),
  );
  await page.route("**/__point-edit/compose", (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "element") asked.push(body);
    return route.fulfill({ json: body.action === "element" ? { ok: true, action: "draft-updated", draft } : { ok: true, action: "list", drafts: [draft] } });
  });
  await open(page, "canvas");
  await page.getByRole("button", { name: "Open Bare full size" }).click();
  const full = page.getByRole("region", { name: "Draft Bare, full size" });
  await page.getByRole("button", { name: "Add element" }).click();
  const section = full.locator("section").last();
  let spot = (await section.boundingBox())!;
  // Its preview loads and fits itself to the window first.
  await expect
    .poll(async () => {
      const before = JSON.stringify(spot);
      spot = (await section.boundingBox())!;
      return spot.height > 100 && JSON.stringify(spot) === before;
    })
    .toBe(true);
  for (const kind of ["Heading", "Button"]) {
    const from = (await page.getByRole("button", { name: `${kind}: drag it where it goes` }).boundingBox())!;
    await page.mouse.move(from.x + 10, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(spot.x + spot.width - 80, spot.y + spot.height - 40, { steps: 8 });
    await expect(full.locator("[data-insertion]")).toBeVisible();
    await page.mouse.up();
    await expect(page.getByRole("status").filter({ hasText: `Added the ${kind}` })).toContainText("plain look");
  }
  expect(asked.map((a) => a.element.kind)).toEqual(["heading", "button"]);
  // Free positions would be Tailwind classes, which the dev server refuses here.
  for (const a of asked) expect(a.free).toBeUndefined();
});

test("the design system offers only names that exist, and checks a new name as it's typed", async ({ page }) => {
  const open2 = async (first = true) => {
    // It stays open over a reload.
    if (first) await page.getByRole("button", { name: "Styles", exact: true }).click();
    await expect(page.getByRole("region", { name: "Corners" }).getByRole("button", { name: "New corner" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "New corner" }).click();
    return page.getByRole("dialog", { name: "New corner" });
  };
  await open(page, "canvas");
  const fresh = await open2();
  await fresh.getByRole("textbox", { name: "Value" }).fill("4px");
  await fresh.getByRole("textbox", { name: "Name" }).fill("Bad Name!");
  await expect(fresh.getByRole("alert")).toContainText("lowercase letters, numbers and dashes");
  await expect(fresh.getByRole("button", { name: "Review change" })).toBeDisabled();
  await fresh.getByRole("textbox", { name: "Name" }).fill("good-name");
  await expect(fresh.getByRole("button", { name: "Review change" })).toBeEnabled();

  await withoutTailwind(page);
  await page.reload();
  const none = await open2(false);
  await expect(none).toContainText("this project doesn't have one");
  await none.getByRole("button", { name: "Cancel" }).click();
  const card = page.getByRole("article", { name: "rounded-md", exact: true });
  await card.getByRole("button", { name: "rounded-md", exact: true }).click();
  await page.getByRole("dialog", { name: "rounded-md" }).getByRole("button", { name: "Replace" }).click();
  const replace = page.getByRole("dialog", { name: "Replace rounded-md" });
  await expect(replace).toContainText("this project doesn't have one");
  await expect(replace.getByRole("combobox")).toHaveCount(0);
  await expect(replace.getByRole("button", { name: "Review change" })).toBeDisabled();
  // With nothing to choose, the keyboard still works.
  await page.keyboard.press("Escape");
  await expect(replace).toHaveCount(0);
});

test("double-clicking a heading on the live page types over it: Esc cancels, Enter and a click elsewhere keep it, undo puts it back", async ({ page }) => {
  await open(page);
  const heading = page.getByRole("heading", { name: /^Welcome back/ });
  const was = (await heading.innerText()).trim();
  const field = page.getByRole("textbox", { name: "Text", exact: true });

  await heading.dblclick({ position: { x: 30, y: 15 } });
  await expect(field).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  expect(await field.evaluate((f: HTMLTextAreaElement) => [f.selectionStart, f.selectionEnd])).toEqual([0, was.length]);
  await page.keyboard.type("Never mind");
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(heading).toHaveText(was);

  await heading.dblclick({ position: { x: 30, y: 15 } });
  await expect(field).toBeFocused();
  await page.keyboard.type("Good morning");
  await page.keyboard.press("Enter");
  const now = page.getByRole("heading", { name: "Good morning" });
  await expect(now).toBeVisible();
  await expect(page.getByText("Kept: Text: “Good morning”").first()).toBeVisible();
  await expect(dock(page).getByRole("button", { name: /^Changes/ })).toContainText("1");

  // Again, over words that aren't in the code yet, and kept by clicking somewhere else.
  await now.dblclick({ position: { x: 30, y: 15 } });
  await expect(field).toHaveValue("Good morning");
  await page.keyboard.type("Good evening");
  await page.locator("main h2").filter({ hasText: "Projects" }).click();
  await expect(page.getByRole("heading", { name: "Good evening" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(now).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(heading).toHaveText(was);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText("Nothing to undo.").first()).toBeVisible();
  // The app's own shortcuts heard none of it.
  expect(await heard(page)).toEqual([]);
});

test("text from a prop says so on double-click, and opens no field", async ({ page }) => {
  await open(page);
  const card = page.getByRole("heading", { name: "Atlas", exact: true });
  await card.dblclick();
  await expect(page.getByText("This text comes from a prop — edit it in code / send to editor").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Open in editor" }).first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Text", exact: true })).toHaveCount(0);
  await expect(card).toHaveText("Atlas");
});

/** Every frame from the first: whether the app could be seen, uncovered, before the canvas was there. */
const watchOpening = (page: Page) =>
  page.addInitScript(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = [] as string[]);
    const look = () => {
      const app = document.querySelector("#root")?.childElementCount;
      const at = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      if (app && at) seen.push(at.id === "pe-cover" ? "cover" : at.closest("[data-pe-overlay]") ? "canvas" : "app");
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
const seen = (page: Page) => page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)]);

test("opening Dev Mode's address goes straight to the canvas, without showing the app first", async ({ page }) => {
  await watchOpening(page);
  const canvas = page.getByRole("region", { name: "Canvas" });
  for (const go of [() => page.goto("/?pointedit"), () => page.reload()]) {
    await go();
    await expect(canvas).toBeVisible();
    await expect(page.locator("#pe-cover")).toHaveCount(0);
    expect(await seen(page)).toEqual(["cover", "canvas"]);
  }
  // The app as it is was open last: that's what shows.
  await page.evaluate(() => localStorage.setItem("pe:view", "preview"));
  await page.reload();
  await expect(page.getByRole("group", { name: "View" })).toBeVisible();
  expect(await seen(page)).not.toContain("cover");
  // The app's own address is never covered.
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
  expect(await seen(page)).toEqual(["app"]);
});

test("the cover goes when Dev Mode can't open, so the reason can be seen", async ({ page }) => {
  const cover = page.locator("#pe-cover");
  // Not let in: just the app.
  await page.route("**/__point-edit/session", (route) => route.fulfill({ status: 403, json: { ok: false } }));
  await page.goto("/?pointedit");
  await expect(cover).toHaveCount(0, { timeout: 3000 });
  await page.unroute("**/__point-edit/session");
  // The app stops before Dev Mode: what it shows is there to see.
  await page.route("**/src/main.tsx*", (route) => route.fulfill({ contentType: "text/javascript", body: "throw new Error('no')" }));
  await page.goto("/?pointedit");
  await expect(cover).toHaveCount(1);
  await expect(cover).toHaveCount(0, { timeout: 8000 });
});

test("while the app loads, the page says so, and Dev Mode comes back after a reload", async ({ page }) => {
  let slow = true;
  await page.route("**/src/main.tsx*", async (route) => {
    if (slow) await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  const note = page.getByText(/Loading your app… \d+ s\. Dev Mode opens when it's ready\./);
  const openBar = page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" });
  // Not for someone who hasn't opened Dev Mode.
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#pe-loading")).toHaveCount(0);

  await page.keyboard.press("Shift+D");
  await expect(openBar).toBeVisible();
  await page.reload({ waitUntil: "commit" });
  await expect(note).toBeVisible();
  await expect(openBar).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#pe-loading")).toHaveCount(0);

  // A visit that isn't a reload doesn't open Dev Mode, so the page doesn't say it will.
  slow = false;
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("pe:open", "1"));
  await page.goto("/?visit");
  await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
  await page.waitForTimeout(1200); // the note comes after 0.8 s
  await expect(page.locator("#pe-loading")).toHaveCount(0);
  await page.keyboard.press("Shift+D");
  await expect(openBar).toBeVisible();

  // Closed stays closed.
  await page.getByRole("button", { name: /^(Exit|Close) Dev Mode/ }).first().click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Open Dev Mode" })).toBeVisible();
  await expect(openBar).toHaveCount(0);
});

test("Problems ignores what a browser extension puts over the page, not what the app does", async ({ page }) => {
  await open(page);
  const cover = (tagged: boolean) =>
    page.evaluate((own) => {
      const box = document.createElement("lumze-panel");
      box.style.cssText = "position:fixed;inset:0;z-index:99999";
      if (own) box.innerHTML = '<i data-pe-id="src/App.tsx:1:1:App"></i>';
      document.body.appendChild(box);
    }, tagged);
  const heading = page.locator("main h2").first();
  await cover(false);
  await heading.dispatchEvent("click");
  await bar(page).fill("/diagnose");
  await bar(page).press("Enter");
  await expect(dock(page).getByRole("tab", { name: "Problems" })).toHaveAttribute("aria-selected", "true");
  await expect(dock(page)).not.toContainText("Something is on top of it");
  await cover(true);
  await page.locator("main h2").nth(1).dispatchEvent("click");
  await heading.dispatchEvent("click");
  await expect(dock(page)).toContainText("Something is on top of it");
});

test("/agent shows it's waiting, and can be cancelled there", async ({ page }) => {
  await open(page);
  await page.locator("main h2").first().dispatchEvent("click");
  await bar(page).fill("/agent turn this into a banner");
  await bar(page).press("Enter");
  await expect(page.getByText(/^Waiting for your agent: "turn this into a banner"/).first()).toBeVisible();
  await expect(dock(page).getByRole("list", { name: "Changes with your agent" })).toContainText("Waiting for your agent");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("Taken back. Your agent won't get it.").first()).toBeVisible();
  await expect(dock(page).getByRole("list", { name: "Changes with your agent" })).toHaveCount(0);
});

test("a draft that wasn't approved says what to check, and approving it settles that", async ({ page }) => {
  const problem = '"upgrade": agreed: Choosing Team moves the badge to Team. What happened instead: the badge stayed on Pro, after: press "Upgrade".';
  let draft: Record<string, unknown> = { id: "plans", name: "Plans", file: "src/Plans.tsx", description: "", summary: "Three plans", code: "", previewUrl: "/src/components/Settings.tsx", css: null, checks: [{ id: "plan", label: "Works as asked", status: "fail", problems: [problem] }], review: { verdict: "revise", issues: [] }, model: "test-model", attempts: 3, context: [], children: [], status: "review", needsReview: [problem, "Couldn't be tried: annual prices"] };
  await page.route("**/__point-edit/compose", (route) => {
    const body = route.request().postDataJSON();
    if (body.action !== "status") return route.fulfill({ json: { ok: true, action: "list", drafts: [draft] } });
    draft = { ...draft, status: body.status, needsReview: undefined };
    return route.fulfill({ json: { ok: true, action: "draft-updated", draft } });
  });
  await open(page, "canvas");
  const card = page.getByRole("article", { name: "Draft Plans" });
  const note = card.getByRole("note", { name: "Needs review" });
  await expect(note).toContainText("Try it before you use it.");
  await expect(note.getByRole("listitem")).toHaveCount(2);
  if (process.env.PE_SHOT) await card.screenshot({ path: process.env.PE_SHOT });
  await card.getByRole("combobox", { name: "Status of Plans" }).selectOption("approved");
  await expect(note).toHaveCount(0);
});

for (const [kind, capture] of [
  ["while the event bubbles", false],
  ["before anything else hears it", true],
] as const)
  test(`an open dialog that keeps focus inside itself lets you type in Dev Mode (${kind})`, async ({ page }) => {
    await open(page);
    await page.evaluate((capture) => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.innerHTML = `<input aria-label="Name">`;
      dialog.style.cssText = "position:fixed;top:80px;left:80px;z-index:50;background:#fff";
      document.body.append(dialog);
      const field = dialog.querySelector("input")!;
      const back = (at: unknown) => {
        if (at && !dialog.contains(at as Node)) field.focus();
      };
      document.addEventListener("focusin", (e) => back(e.target), capture);
      document.addEventListener("focus", (e) => back(e.target), true);
      document.addEventListener("focusout", (e) => back(e.relatedTarget), capture);
      // As dialogs do to everything beside them.
      for (const other of document.body.children) if (other !== dialog) other.setAttribute("inert", "");
      field.focus();
    }, capture);
    await bar(page).click();
    await expect(bar(page)).toBeFocused();
    await page.keyboard.type("bigger", { delay: 5 });
    await expect(bar(page)).toHaveValue("bigger");
    // The app's own field still works after.
    await page.getByRole("textbox", { name: "Name", exact: true }).focus();
    await page.keyboard.type("Ada");
    await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Ada");
  });
