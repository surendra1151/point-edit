import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { served } from "./served";

// These write real files at once; they're put back afterwards.
const src = path.resolve(process.env.PE_TEST_APP!, "src");
const file = (name: string) => path.join(src, name);
const read = (name: string) => fs.readFileSync(file(name), "utf8");
const NOTICE = "components/Notice.tsx";
const PANEL = "components/Notices.tsx";
const kept = Object.fromEntries(["App.tsx", "components/Stats.tsx", "components/Activity.tsx"].map((f) => [f, read(f)]));
const saved = { timeout: 15_000 };

const notice = `type Props = { title: string; tone?: "info" | "warning"; count?: number; open?: boolean };

export default function Notice({ title, tone = "info", count = 1, open = false }: Props) {
  return (
    <div data-tone={tone} data-open={open} className="rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="font-semibold">{title}</h3>
      <p className="text-sm text-slate-600">Read it soon</p>
      <span className="text-xs">{count}</span>
    </div>
  );
}
`;
const notices = `import Notice from "./Notice";

export default function Notices() {
  return (
    <section aria-label="Notices" className="space-y-3">
      <Notice title="First" />
      <Notice title="Second" />
    </section>
  );
}
`;

test.beforeAll(() => {
  fs.writeFileSync(file(NOTICE), notice);
  fs.writeFileSync(file(PANEL), notices);
  fs.writeFileSync(file("App.tsx"), kept["App.tsx"].replace('import Stats from', 'import Notices from "./components/Notices";\nimport Stats from').replace("<Stats />", "<Notices />\n          <Stats />"));
});
test.afterEach(() => {
  for (const f of ["components/Stats.tsx", "components/Activity.tsx"]) if (read(f) !== kept[f]) fs.writeFileSync(file(f), kept[f]);
  if (read(NOTICE) !== notice) fs.writeFileSync(file(NOTICE), notice);
  if (read(PANEL) !== notices) fs.writeFileSync(file(PANEL), notices);
});
test.afterAll(() => {
  fs.writeFileSync(file("App.tsx"), kept["App.tsx"]);
  for (const f of [NOTICE, PANEL, "components/ActivityRow.tsx"]) fs.rmSync(file(f), { force: true });
});

const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const settings = (page: Page) => page.getByRole("region", { name: "Settings", exact: true });
const item = (page: Page) => page.getByRole("region", { name: "List item" });
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Layout" });
const undo = (page: Page) => page.locator("body").press("ControlOrMeta+z");
/** Opens a component at full size. */
async function open(page: Page, name: string) {
  await served(page, [PANEL, NOTICE, "components/Stats.tsx", "components/Activity.tsx"]);
  await page.goto("/?pointedit");
  await page.getByRole("treeitem", { name, exact: true }).first().getByRole("button", { name: `Select ${name}` }).click();
  const full = page.getByRole("region", { name: `${name}, full size` });
  await expect(full.locator("[data-screen]")).toBeVisible();
  return full;
}
async function openLayers(page: Page, name: string) {
  const full = await open(page, name);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await expect(page.getByRole("tree", { name: "Layers of what's open" })).toBeVisible();
  return full;
}
const layer = (page: Page, name: string | RegExp) => page.getByRole("tree", { name: "Layers of what's open" }).getByRole("treeitem", { name });

test("a component's settings change where it's used, and undo", async ({ page }) => {
  await openLayers(page, "Notices");
  await layer(page, /^Notice\b/).nth(1).click();
  await expect(settings(page).getByRole("heading")).toHaveText("Settings of Notice");
  await expect(settings(page).getByLabel("Title")).toHaveValue("Second");
  await settings(page).getByLabel("Tone").selectOption("warning");
  await expect.poll(() => read(PANEL), saved).toContain('<Notice title="First" />\n      <Notice title="Second" tone="warning" />');
  await expect(status(page)).toContainText("Set tone");
  await expect(page.locator('main [data-tone="warning"]').first()).toBeAttached(saved);
  await settings(page).getByLabel("Open").check();
  await expect.poll(() => read(PANEL), saved).toContain('tone="warning" open />');
  // A number is only written once it's done, and Escape leaves it.
  await settings(page).getByLabel("Count").fill("7");
  await page.keyboard.press("Escape");
  await expect(settings(page).getByLabel("Count")).toHaveValue("");
  await settings(page).getByRole("button", { name: "Clear tone" }).click();
  await expect.poll(() => read(PANEL), saved).toContain('<Notice title="Second" open />');
  await expect(status(page)).toContainText("Took tone away");
  for (let i = 0; i < 3; i++) await undo(page);
  await expect.poll(() => read(PANEL), saved).toBe(notices);
});

test("a setting changes in every place at once", async ({ page }) => {
  await openLayers(page, "Notices");
  await layer(page, /^Notice\b/).first().click();
  await settings(page).getByRole("radio", { name: "All 2 places" }).click();
  await settings(page).getByLabel("Tone").selectOption("warning");
  await expect.poll(() => read(PANEL).split('tone="warning"').length, saved).toBe(3);
  await expect(status(page)).toContainText("in every place");
  await undo(page);
  await expect.poll(() => read(PANEL), saved).toBe(notices);
});

test("text that changed everywhere can change in only one place", async ({ page }) => {
  const full = await openLayers(page, "Notices");
  await layer(page, /Read it soon/).nth(1).click();
  // The full-size view is a picture of the page: the same place in it.
  const at = await page.evaluate(() => {
    const top = document.querySelector('[aria-label="Notices"]')!;
    const o = top.getBoundingClientRect();
    const r = top.querySelectorAll("p")[1].getBoundingClientRect();
    return { x: (r.left + 10 - o.left) / o.width, y: (r.top + r.height / 2 - o.top) / o.height };
  });
  const screen = (await full.locator("[data-screen]").boundingBox())!;
  await page.mouse.dblclick(screen.x + at.x * screen.width, screen.y + at.y * screen.height);
  await full.getByRole("textbox", { name: "Text" }).fill("Read it now");
  await page.keyboard.press("Enter");
  await expect.poll(() => read(NOTICE), saved).toContain("Read it now");
  await expect(status(page)).toContainText("in all 2 places");
  await page.getByRole("button", { name: "Only this one" }).last().click();
  // Two files: looked at first.
  await page.getByRole("button", { name: /^Write/ }).click(saved);
  await expect.poll(() => read(NOTICE), saved).toContain('text = "Read it soon"');
  expect(read(PANEL)).toContain('<Notice title="First" />\n      <Notice title="Second" text="Read it now" />');
});

test("list items change, move, are added and deleted in the data, with a warning first", async ({ page }) => {
  await open(page, "StatCard");
  await expect(item(page).getByRole("heading")).toHaveText("Item 1 of 4 in STATS");
  await item(page).getByLabel("Value").fill("2M");
  await page.keyboard.press("Enter");
  await expect.poll(() => read("components/Stats.tsx"), saved).toContain('label: "Requests", value: "2M"');
  await item(page).getByRole("button", { name: "Add an item like it" }).click();
  await expect.poll(() => read("components/Stats.tsx"), saved).toContain('label: "Requests 2", value: "2M"');
  await expect(item(page).getByRole("heading")).toHaveText("Item 1 of 5 in STATS", saved);
  // The new line above it doesn't close what's open.
  await expect(page.getByRole("region", { name: "StatCard, full size" })).toBeVisible();
  await item(page).getByRole("button", { name: "Move item later" }).click();
  await expect(item(page).getByRole("heading")).toHaveText("Item 2 of 5 in STATS", saved);
  await item(page).getByRole("button", { name: "Delete item" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Delete this item?");
  await expect(ask).toContainText("can't be undone");
  await ask.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => read("components/Stats.tsx"), saved).not.toContain('label: "Requests",');
  for (let i = 0; i < 4; i++) await undo(page);
  await expect.poll(() => read("components/Stats.tsx"), saved).toBe(kept["components/Stats.tsx"]);
});

/** The row that holds "Comet", found by searching the layers. */
async function pickRow(page: Page) {
  await page.getByRole("textbox", { name: "Find a layer" }).or(page.getByRole("searchbox", { name: "Find a layer" })).fill("Comet");
  await expect(layer(page, /Comet/)).toHaveCount(1);
  await layer(page, /^(?:Box|Row|Grid|Column)/).last().click();
}

test("a part is repeated as a list, whose items then have values of their own", async ({ page }) => {
  await openLayers(page, "Activity");
  await pickRow(page);
  await toolbar(page).getByRole("button", { name: "Repeat as a list" }).click();
  await expect.poll(() => read("components/Activity.tsx"), saved).toContain('{ id: 3, text: "Comet", text2: "preview ready" }');
  await expect(status(page)).toContainText("as a list");
  await expect(page.locator("main").getByText("preview ready")).toHaveCount(3, saved);
  await undo(page);
  await expect.poll(() => read("components/Activity.tsx"), saved).toBe(kept["components/Activity.tsx"]);
});

test("a part becomes a component, after a look at the change", async ({ page }) => {
  await openLayers(page, "Activity");
  await pickRow(page);
  await toolbar(page).getByRole("button", { name: "Make component" }).click();
  const dialog = page.getByRole("dialog", { name: "Make component" });
  await dialog.getByLabel("Name").fill("activity row");
  await expect(dialog).toContainText("It will be called ActivityRow.");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /^Write/ }).click(saved);
  await expect.poll(() => fs.existsSync(file("components/ActivityRow.tsx")), saved).toBe(true);
  expect(read("components/Activity.tsx")).toContain("<ActivityRow />");
  expect(read("components/ActivityRow.tsx")).toContain("export default function ActivityRow() {");
  await expect(page.locator("main").getByText("preview ready")).toHaveCount(1, saved);
});

test("a list item dragged past others moves in the data", async ({ page }) => {
  await openLayers(page, "Stats");
  const order = () => [...read("components/Stats.tsx").matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
  await expect(layer(page, /^StatCard/)).toHaveCount(4);
  const [from, to] = [(await layer(page, /^StatCard/).nth(2).boundingBox())!, (await layer(page, /^StatCard/).first().boundingBox())!];
  await page.mouse.move(from.x + from.width / 2, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(order, saved).toEqual(["p95 latency", "Requests", "Error rate", "Deploys"]);
  await expect(status(page)).toContainText("Moved the item in STATS");
  // And one step at a time, with the keyboard.
  await expect(page.locator('main [aria-label="Key numbers"] > div').first()).toContainText("p95 latency", saved);
  await expect(layer(page, /^StatCard/).first()).toHaveAttribute("aria-selected", "true", saved);
  await page.locator("body").press("Alt+ArrowDown");
  await expect.poll(order, saved).toEqual(["Requests", "p95 latency", "Error rate", "Deploys"]);
  await undo(page);
  await expect.poll(order, saved).toEqual(["p95 latency", "Requests", "Error rate", "Deploys"]);
  await undo(page);
  await expect.poll(() => read("components/Stats.tsx"), saved).toBe(kept["components/Stats.tsx"]);
});
