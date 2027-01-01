import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { allowClipboard, copied } from "./clipboard";

// These tests write real files in the playground and put them back afterwards.
const FILE = path.resolve(process.env.PE_TEST_APP!, "src/components/Settings.tsx");
const original = fs.readFileSync(FILE, "utf8");

test.describe.configure({ mode: "serial" });
test.afterEach(() => {
  if (fs.readFileSync(FILE, "utf8") !== original) fs.writeFileSync(FILE, original);
});

const dock = (page: Page) => page.getByRole("dialog", { name: "Point and Edit inspector" });

/** Dev Mode's overlay loads lazily: wait until it's on screen before clicking, or the click isn't picked up. */
async function open(page: Page) {
  // These tests work on the live page; Dev Mode otherwise opens on the canvas.
  await page.addInitScript(() => localStorage.setItem("pe:view", "page"));
  // The test before may have just put the file back: wait until the dev server has noticed.
  await expect
    .poll(async () => (await page.request.get("/src/components/Settings.tsx")).text(), { timeout: 10_000 })
    .toContain("bg-slate-900 p-2 p-6 font-semibold");
  await page.goto("/?pointedit");
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible();
}

async function pick(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await target.dispatchEvent("click");
}

test("Apply to code shows the diff, writes it, checks the reload and undoes it", async ({ page }) => {
  await open(page);
  const button = page.getByRole("button", { name: "Save changes", exact: true });
  await pick(button);
  await dock(page)
    .getByRole("tab", { name: /Problems/ })
    .click();
  await dock(page).getByRole("button", { name: "Remove p-2" }).click();
  await expect(page.getByLabel("AI preview")).toBeVisible();
  await page.keyboard.press("k");

  await dock(page)
    .getByRole("button", { name: /^Changes/ })
    .click();
  await dock(page).getByRole("button", { name: "Apply to code" }).click();

  const review = page.getByRole("region", { name: "Review changes before writing" });
  await expect(review).toContainText("src/components/Settings.tsx");
  await allowClipboard(page);
  await review.getByRole("button", { name: "Copy diff" }).click();
  await expect.poll(() => copied(page)).toContain("+++ b/src/components/Settings.tsx");
  await expect(review).toContainText(
    `-        <button type="button" className="rounded-lg bg-slate-900 p-2 p-6 font-semibold text-white">`,
  );
  await expect(review).toContainText(
    `+        <button type="button" className="rounded-lg bg-slate-900 p-6 font-semibold text-white">`,
  );
  // The colored rows are as wide as the longest line, also when it's scrolled sideways.
  const row = await review.locator("pre").evaluate((pre) => {
    const line = [...pre.querySelectorAll("div")].find((d) => d.textContent?.startsWith("+") && !d.children.length)!;
    return { row: line.offsetWidth, all: pre.scrollWidth, shown: pre.clientWidth };
  });
  expect(row.all).toBeGreaterThan(row.shown);
  expect(row.row).toBe(row.all);
  expect(fs.readFileSync(FILE, "utf8")).toBe(original); // nothing written before confirming

  await review.getByRole("button", { name: "Write 1 file" }).click();
  const result = page.getByRole("region", { name: "Apply result" });
  await expect(result).toContainText("The page reloaded from source and shows all 1 change.", { timeout: 10_000 });
  expect(fs.readFileSync(FILE, "utf8")).toBe(original.replace("p-2 p-6", "p-6"));
  await expect(button).toHaveClass("rounded-lg bg-slate-900 p-6 font-semibold text-white");

  await result.getByRole("button", { name: "Undo apply" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored src/components/Settings.tsx" })).toBeVisible();
  expect(fs.readFileSync(FILE, "utf8")).toBe(original);
  await expect(button).toHaveClass(/p-2 p-6/);
});

/** Keeps "Remove p-2", from Problems, on the Save changes button and opens Changes. */
async function keepRemoveP2(page: Page) {
  await open(page);
  await pick(page.getByRole("button", { name: "Save changes", exact: true }));
  await dock(page)
    .getByRole("tab", { name: /Problems/ })
    .click();
  await dock(page).getByRole("button", { name: "Remove p-2" }).click();
  await expect(page.getByLabel("AI preview")).toBeVisible();
  await page.keyboard.press("k");
  await dock(page)
    .getByRole("button", { name: /^Changes/ })
    .click();
}

test("a kept change notices its part was edited in the code, and re-applies on the new code", async ({ page }) => {
  await keepRemoveP2(page);
  // Someone edits the same button in their editor.
  fs.writeFileSync(FILE, original.replace("p-2 p-6 font-semibold", "p-2 p-6 italic font-semibold"));
  const warning = dock(page).getByRole("status").filter({ hasText: "Changed in your code since you kept this" });
  await expect(warning).toBeVisible({ timeout: 10_000 });
  await expect(warning).toContainText(`className="rounded-lg bg-slate-900 p-2 p-6 italic font-semibold text-white"`);
  await expect(dock(page).getByRole("button", { name: "Apply to code" })).toBeVisible();

  await warning.getByRole("button", { name: "Re-apply on the new code" }).click();
  await expect(warning).toHaveCount(0);
  await dock(page).getByRole("button", { name: "Apply to code" }).click();
  const review = page.getByRole("region", { name: "Review changes before writing" });
  await expect(review).toContainText(`+        <button type="button" className="rounded-lg bg-slate-900 p-6 italic font-semibold text-white">`);
  await review.getByRole("button", { name: "Write 1 file" }).click();
  await expect(page.getByRole("region", { name: "Apply result" })).toBeVisible({ timeout: 10_000 });
  expect(fs.readFileSync(FILE, "utf8")).toBe(original.replace("p-2 p-6 font-semibold", "p-6 italic font-semibold"));
});

test("a kept change follows its part when lines are added above it, and is discarded when its part goes", async ({ page }) => {
  await keepRemoveP2(page);
  const moved = `// A note added in the editor.\n${original}`;
  fs.writeFileSync(FILE, moved);
  await page.waitForTimeout(3000); // two looks at the code
  await expect(dock(page).getByText("Changed in your code since you kept this")).toHaveCount(0);
  await dock(page).getByRole("button", { name: "Apply to code" }).click();
  const review = page.getByRole("region", { name: "Review changes before writing" });
  await expect(review).toContainText(`+        <button type="button" className="rounded-lg bg-slate-900 p-6 font-semibold text-white">`);
  await review.getByRole("button", { name: "Cancel" }).click();

  // The button goes, and the inspector with it: /changes still lists the change.
  fs.writeFileSync(FILE, moved.replace(/\s*<button type="button" className="rounded-lg bg-slate-900 p-2 p-6[^]*?<\/button>/, ""));
  await expect(page.getByRole("status").filter({ hasText: "is no longer in your code since you kept it. See /changes." })).toBeVisible({ timeout: 10_000 });
  await page.getByRole("combobox", { name: "Command bar" }).fill("/changes");
  await page.keyboard.press("Enter");
  const list = page.getByRole("dialog", { name: "Point and Edit changes" });
  const warning = list.getByRole("status").filter({ hasText: "No longer in your code" });
  await expect(warning).toBeVisible();
  await expect(warning.getByRole("button", { name: "Re-apply on the new code" })).toHaveCount(0);
  await warning.getByRole("button", { name: "Discard" }).click();
  await expect(list.getByRole("button", { name: "Apply to code" })).toHaveCount(0);
});

test("a change to one of six cards goes to Send to editor with a precise prompt", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => ((window as unknown as { __copied: string }).__copied = text) },
      configurable: true,
    });
  });
  // Nothing here may start a real editor.
  await page.route("**/__point-edit/open", (route) => route.fulfill({ json: { ok: true } }));
  await page.route("**/__point-edit/ai", (route) =>
    route.fulfill({
      json: {
        ok: true,
        model: "test",
        patch: { summary: "Gold ring on this card", note: "", ops: [{ op: "addClass", classes: ["ring-2"] }] },
      },
    }),
  );
  await open(page);
  await pick(page.getByRole("article").nth(1));
  const bar = page.getByRole("combobox", { name: "Command bar" });
  await bar.fill("add a gold ring");
  await bar.press("Enter");
  await expect(page.getByLabel("AI preview")).toBeVisible();
  await page.keyboard.press("k");

  await dock(page)
    .getByRole("button", { name: /^Changes/ })
    .click();
  await expect(dock(page)).toContainText("For your editor: Only one of 6 instances should change");
  await expect(dock(page).getByRole("button", { name: "Apply to code" })).toBeDisabled();

  const opened = page.waitForRequest("**/__point-edit/open");
  await dock(page).getByRole("button", { name: "Send to editor" }).click();
  expect((await opened).postDataJSON()).toMatchObject({ editor: "auto", file: "src/components/ProjectGrid.tsx" });
  const prompt = await page.evaluate(() => (window as unknown as { __copied: string }).__copied);
  expect(prompt).toContain("1. Gold ring on this card");
  expect(prompt).toContain("Element: ProjectCard (2 of 6) at src/components/ProjectGrid.tsx:");
  expect(prompt).toContain("Scope: only this one of 6 instances");
  expect(fs.readFileSync(FILE, "utf8")).toBe(original);
});

test("Send to agent: an MCP client lists the change, edits the source and gets the page check back", async ({
  page,
  baseURL,
}) => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");

  await open(page);
  const button = page.getByRole("button", { name: "Save changes", exact: true });
  await pick(button);
  await dock(page)
    .getByRole("tab", { name: /Problems/ })
    .click();
  await dock(page).getByRole("button", { name: "Remove p-2" }).click();
  await expect(page.getByLabel("AI preview")).toBeVisible();
  await page.keyboard.press("k");
  await dock(page)
    .getByRole("button", { name: /^Changes/ })
    .click();
  await dock(page).getByRole("button", { name: "Send to agent" }).click();

  // The preview comes off the page, so what shows next comes from source.
  await expect(button).toHaveClass(/p-2 p-6/);
  await expect(dock(page)).toContainText("Waiting for your agent");

  const agent = new Client({ name: "e2e-agent", version: "1.0.0" });
  await agent.connect(new StreamableHTTPClientTransport(new URL("/__point-edit/mcp", baseURL)));
  const text = (r: Awaited<ReturnType<typeof agent.callTool>>) => (r.content as { text: string }[])[0].text;

  const listed = text(await agent.callTool({ name: "list_changes", arguments: {} }));
  expect(listed).toContain("Remove p-2, which p-6 overrides");
  expect(listed).toContain("The page is open in Dev Mode");
  expect(listed).toContain("src/components/Settings.tsx:");
  const id = /## (\S+):/.exec(listed)![1];

  // Claiming it's done without editing: the page check says what's missing.
  const early = await agent.callTool({ name: "complete_change", arguments: { id, summary: "Removed p-2" } });
  expect(early.isError).toBe(true);
  expect(text(early)).toContain("Missing: −p-2");
  await expect(dock(page)).toContainText("Not on the page yet: missing −p-2");

  // The agent edits the source; the page hot-reloads and the check passes.
  fs.writeFileSync(FILE, original.replace("p-2 p-6", "p-6"));
  const verified = await agent.callTool({ name: "complete_change", arguments: { id, summary: "Removed p-2 from the button" } });
  expect(text(verified)).toBe('Verified: the page shows "Remove p-2, which p-6 overrides" on Settings.');
  await expect(button).toHaveClass("rounded-lg bg-slate-900 p-6 font-semibold text-white");
  await expect(dock(page)).toContainText("Verified on the page");
  await expect(dock(page)).toContainText("“Removed p-2 from the button”");
  await agent.close();
});

test.describe("starting Claude Code from the panel", () => {
  // Playwright always starts an isolated server with the stand-in agent.
  // After a failure it may still be working, and would edit the file under the next test.
  test.afterEach(async ({ page }) => {
    await page.request.post("/__point-edit/agent", { data: { action: "stop" } });
  });
  const agentPart = (page: Page) => dock(page).getByRole("region", { name: "Agent", exact: true });

  test("it edits the source, the page is checked, and its edits undo", async ({ page }) => {
    await open(page);
    const button = page.getByRole("button", { name: "Save changes", exact: true });
    await pick(button);
    await dock(page).getByRole("tab", { name: /Problems/ }).click();
    await dock(page).getByRole("button", { name: "Remove p-2" }).click();
    await expect(page.getByLabel("AI preview")).toBeVisible();
    await page.keyboard.press("k");
    await dock(page).getByRole("button", { name: /^Changes/ }).click();
    await dock(page).getByRole("button", { name: "Send to agent" }).click();

    // Nothing starts by itself the first time.
    await expect(dock(page)).toContainText("Waiting for your agent");
    await expect(dock(page).getByRole("button", { name: "Codex (not installed)" })).toBeDisabled();
    expect(fs.readFileSync(FILE, "utf8")).toBe(original);
    await dock(page).getByRole("button", { name: "Claude Code", exact: true }).click();

    await expect(agentPart(page).getByRole("button", { name: "Stop" })).toBeVisible();
    await expect(dock(page)).toContainText("Being worked on");
    await expect(page.getByText("Claude Code is on it.").first()).toBeVisible();
    await expect(agentPart(page)).toContainText("Claude Code changed 1 file", { timeout: 15_000 });
    await expect(agentPart(page)).toContainText("“Removed p-2 from the button.”");
    await expect(agentPart(page)).toContainText("src/components/Settings.tsx");
    await expect(dock(page)).toContainText("Verified on the page", { timeout: 15_000 });
    await expect(button).toHaveClass("rounded-lg bg-slate-900 p-6 font-semibold text-white");

    // A reload keeps the result until it's been seen.
    await page.reload();
    await pick(button);
    await dock(page).getByRole("button", { name: /^Changes/ }).click();
    await agentPart(page).getByRole("button", { name: "Undo its edits" }).click();
    await expect.poll(() => fs.readFileSync(FILE, "utf8")).toBe(original);
    await expect(agentPart(page)).toHaveCount(0);
  });

  test("once chosen, /agent starts it; Stop ends it and keeps what it did for review", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("pe:agent", "claude"));
    await open(page);
    await pick(page.getByRole("button", { name: "Save changes", exact: true }));
    const input = page.getByRole("combobox", { name: "Command bar" });
    await input.fill("/agent take your time");
    await input.press("Enter");
    await expect.poll(() => fs.readFileSync(FILE, "utf8"), { timeout: 10_000 }).not.toBe(original);
    await agentPart(page).getByRole("button", { name: "Stop" }).click();
    await expect(agentPart(page)).toContainText("Claude Code was stopped.");
    await expect(agentPart(page)).toContainText("Claude Code changed 1 file");
    await expect(dock(page)).toContainText("Waiting for your agent");
    // Like any other write, the newest one undoes from the keyboard.
    await page.locator("body").press("ControlOrMeta+z");
    await expect.poll(() => fs.readFileSync(FILE, "utf8")).toBe(original);
    await expect(agentPart(page)).toHaveCount(0);
  });
});

test("a part placed freely lands where the guides showed it, can be dragged on, and undoes", async ({ page }) => {
  const file = path.resolve(process.env.PE_TEST_APP!, "src/components/Welcome.tsx");
  const before = fs.readFileSync(file, "utf8");
  try {
    await page.goto("/?pointedit");
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("treeitem", { name: "Welcome", exact: true }).getByRole("button", { name: "Select Welcome" }).click();
    const full = page.getByRole("region", { name: "Welcome, full size" });
    const screen = full.locator("[data-screen]");
    await expect(screen).toBeVisible();
    const box = (await screen.boundingBox())!;
    const note = page.getByRole("status").filter({ hasText: /(?:Added|Moved|Undone)/ });
    const free = full.locator('[data-insertion="free"]');
    const gaps = async () => ({
      right: Number(await full.locator("[data-distance=right]").textContent()),
      bottom: Number(await full.locator("[data-distance=bottom]").textContent()),
    });
    const onPage = () =>
      page.evaluate(() => {
        const button = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "New button");
        // The file is saved before the page draws it.
        if (!button) return null;
        const b = button.getBoundingClientRect();
        const s = button.closest("section")!.getBoundingClientRect();
        return { right: Math.round(s.right - b.right), bottom: Math.round(s.bottom - b.bottom) };
      });
    const drop = async (fromX: number, fromY: number, x: number, y: number, alt = false) => {
      if (alt) await page.keyboard.down("Alt");
      await page.mouse.move(fromX, fromY);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 8 });
      await expect(free).toBeVisible();
      const shown = await gaps();
      const was = fs.readFileSync(file, "utf8");
      await page.mouse.up();
      if (alt) await page.keyboard.up("Alt");
      await expect.poll(() => fs.readFileSync(file, "utf8"), { timeout: 15_000 }).not.toBe(was);
      await expect.poll(onPage).toEqual(shown);
      await expect(note).not.toContainText("overlap");
    };

    const tile = (await page.getByRole("button", { name: "Button: drag it where it goes" }).boundingBox())!;
    await drop(tile.x + 20, tile.y + 10, box.x + box.width * 0.7, box.y + box.height * 0.6, true);

    // Drag it on: its position is rewritten, not added to.
    await full.getByRole("button", { name: "Elements" }).click();
    const placed = (await full.locator("[data-marker=element]").filter({ hasText: "Button" }).nth(2).boundingBox())!;
    await full.getByRole("button", { name: "Move", exact: true }).click();
    await drop(placed.x + 10, placed.y + 10, box.x + box.width * 0.75, box.y + box.height * 0.85);
    const code = fs.readFileSync(file, "utf8");
    expect(code.match(/absolute/g)).toHaveLength(1);
    expect(code.match(/relative/g)).toHaveLength(1);

    await note.getByRole("button", { name: "Undo" }).click();
    await expect(note).toContainText("Undone");
    expect(fs.readFileSync(file, "utf8")).not.toBe(code);
  } finally {
    if (fs.readFileSync(file, "utf8") !== before) fs.writeFileSync(file, before);
  }
});

test("a picked editor is opened by the dev server, and says when it isn't installed", async ({ page }) => {
  // Nothing here may start a real editor.
  const asked: unknown[] = [];
  let answer = "Antigravity isn't installed on this computer. Pick another editor.";
  await page.route("**/__open-in-editor*", (route) => route.fulfill({ body: "" }));
  await page.route("**/__point-edit/open", (route) => {
    const body = route.request().postDataJSON() as { editor: string };
    asked.push(body);
    return body.editor === "cursor"
      ? route.fulfill({ json: { ok: true } })
      : route.fulfill({ status: 422, json: { ok: false, error: answer } });
  });
  await open(page);
  await pick(page.getByRole("article").nth(1));
  await dock(page).getByRole("tab", { name: "Code", exact: true }).click();
  await dock(page).getByRole("combobox", { name: /^Editor/ }).selectOption("cursor");
  await dock(page).getByRole("button", { name: "Open in editor" }).click();
  await expect.poll(() => asked).toEqual([
    { editor: "cursor", file: "src/components/ProjectGrid.tsx", line: expect.any(Number), column: expect.any(Number) },
  ]);

  await dock(page).getByRole("combobox", { name: /^Editor/ }).selectOption("antigravity");
  await dock(page).getByRole("button", { name: "Open in editor" }).click();
  await expect(dock(page)).toContainText("Antigravity isn't installed on this computer.");

  // Auto says when nothing could be opened too.
  answer = "No editor was found on this computer.";
  await dock(page).getByRole("combobox", { name: /^Editor/ }).selectOption({ label: "Auto" });
  await dock(page).getByRole("button", { name: "Open in editor" }).click();
  await expect(dock(page)).toContainText(answer);
  expect(asked.at(-1)).toMatchObject({ editor: "auto" });
});
