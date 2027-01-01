import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { served } from "./served";

/** Spacing, text and arrangement from the inspector, on every screen size or one. */
const APP = path.join(process.env.PE_TEST_APP!, "src/App.tsx");
const before = fs.readFileSync(APP, "utf8");
const saved = { timeout: 15_000 };
const app = `const items = ["Oak", "Ash", "Elm"];

function Tag({ name }: { name: string }) {
  return <b className="inline-block bg-amber-100 px-2">{name}</b>;
}

export default function App() {
  return (
    <main className="space-y-4 bg-white p-4 text-slate-900">
      <h1 className="text-2xl font-bold text-red-700 md:text-4xl">Lamps</h1>
      <p className={items.length > 2 ? "p-4" : "p-2"}>Computed</p>
      <section className="flex gap-4 border p-4 pt-8">
        <div className="flex-1">One</div>
        <div>Two</div>
      </section>
      <ul className="grid grid-cols-3 gap-2">
        {items.map((item) => (
          <li key={item} className="border p-2">
            {item}
          </li>
        ))}
      </ul>
      <Tag name="First" />
      <Tag name="Second" />
    </main>
  );
}
`;
const read = () => fs.readFileSync(APP, "utf8");
const put = () => read() !== app && fs.writeFileSync(APP, app);

test.describe.configure({ mode: "serial" });
test.beforeEach(put);
test.afterAll(() => fs.writeFileSync(APP, before));

const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const layout = (page: Page) => page.getByRole("region", { name: "Design", exact: true });
const sizes = (page: Page) => page.getByRole("region", { name: "Screen sizes" });
const list = (page: Page, name: string) => layout(page).getByRole("combobox", { name, exact: true });
/** The classes of the element a line of the code opens. */
const classes = (code: string) => new RegExp(`${code}[^>]*?className="([^"]*)"`).exec(read())?.[1].split(" ").sort().join(" ");

async function open(page: Page, at?: "Phone" | "Tablet") {
  await served(page, ["App.tsx"]);
  await page.goto("/?pointedit");
  await page.getByRole("tab", { name: "Page", exact: true }).click(saved);
  await expect(page.locator("[data-screen]")).toBeVisible(saved);
  if (at) {
    await page.getByRole("group", { name: "Screen size" }).getByRole("button", { name: at }).click();
    await expect(page.getByText(`${at === "Phone" ? 390 : 820} px · edits apply to all sizes`)).toBeVisible(saved);
  }
  await page.getByRole("button", { name: "Layers", exact: true }).click();
}
async function pick(page: Page, name: RegExp) {
  await page.getByRole("region", { name: "Layers" }).getByRole("treeitem", { name }).first().click();
  await expect(layout(page)).toBeVisible(saved);
}
/** What a browser makes of something, in a real window of each width. */
async function styles(page: Page, selector: string, props: string[], at = [390, 767, 768, 1023, 1024, 1400]) {
  const other = await page.context().newPage();
  await other.goto("/");
  const out: Record<number, string> = {};
  for (const width of at) {
    await other.setViewportSize({ width, height: 800 });
    const el = other.locator(selector).first();
    await expect(el).toBeAttached(saved);
    out[width] = await el.evaluate((e, props) => props.map((p) => getComputedStyle(e).getPropertyValue(p)).join(" "), props);
  }
  await other.close();
  return out;
}
const undo = async (page: Page) => {
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(read, saved).toBe(app);
};
const PADDING = ["padding-top", "padding-right", "padding-bottom", "padding-left"];

test("padding changes for the phone only, on the sides that were picked", async ({ page }) => {
  await open(page, "Phone");
  await pick(page, /^Section/);
  await page.getByRole("radio", { name: "Only Phone" }).click();
  // Top and bottom differ already, so there's one for each side.
  await expect(list(page, "Padding, top")).toHaveValue("8");
  await list(page, "Padding, left").selectOption({ label: "4 px" });
  await expect.poll(() => classes("<section"), saved).toBe("border flex gap-4 max-md:pl-1 p-4 pt-8");
  await expect(status(page)).toContainText("Changed the padding of the section “OneTwo” to 4 px on Phone only.");
  const small = "32px 16px 16px 4px";
  const wide = "32px 16px 16px 16px";
  expect(await styles(page, "section", PADDING)).toEqual({ 390: small, 767: small, 768: wide, 1023: wide, 1024: wide, 1400: wide });
  await expect(layout(page).getByRole("list", { name: "padding on each screen" })).toContainText("Phone 32 16 16 4");
  await page.reload();
  await page.getByRole("tab", { name: "Page", exact: true }).or(page.locator("[data-screen]")).first().waitFor(saved);
  await undo(page);
});

test("what differs by size changes for the size looked at, until All sizes is picked", async ({ page }) => {
  await open(page);
  await pick(page, /Lamps/);
  await expect(list(page, "Text size")).toHaveValue("4xl");
  await expect(layout(page).getByRole("group", { name: "Text size" })).toContainText("Desktop only");
  // The color and the weight stay.
  await list(page, "Text size").selectOption("6xl");
  await expect.poll(() => classes("<h1"), saved).toBe("font-bold lg:text-6xl md:text-4xl text-2xl text-red-700");
  expect(await styles(page, "h1", ["font-size", "color"], [390, 800, 1400]).then((s) => Object.values(s).map((v) => v.split(" ")[0]))).toEqual(["24px", "36px", "60px"]);
  await layout(page).getByRole("button", { name: "Same text size on Phone as on Desktop" }).click();
  await expect.poll(() => styles(page, "h1", ["font-size"], [390, 800, 1400]), saved).toEqual({ 390: "60px", 800: "36px", 1400: "60px" });
  await page.getByRole("radio", { name: "All sizes" }).click();
  await list(page, "Text size").selectOption("lg");
  await expect.poll(() => classes("<h1"), saved).toBe("font-bold text-lg text-red-700");
});

test("quick changes add up to the last one, also right after another edit", async ({ page }) => {
  await open(page);
  await pick(page, /^Section/);
  const gap = list(page, "Gap");
  await gap.focus();
  for (const step of ["5", "6", "7", "8", "9"]) await gap.selectOption(step);
  await expect.poll(() => classes("<section"), saved).toBe("border flex gap-9 p-4 pt-8");
  await list(page, "Padding, top").selectOption("4");
  await layout(page).getByRole("radiogroup", { name: "alignment", exact: true }).getByRole("radio", { name: "Center" }).click();
  await sizes(page).getByRole("button", { name: "Show on Phone" }).click();
  await expect.poll(() => classes("<section"), saved).toBe("border flex gap-9 items-center max-md:hidden p-4");
  await expect(status(page)).toContainText("Hidden on Phone");
});

test("a row becomes a column, a grid gets other columns, and each can be undone", async ({ page }) => {
  await open(page, "Phone");
  await pick(page, /^Section/);
  await page.getByRole("radio", { name: "Only Phone" }).click();
  await layout(page).getByRole("radio", { name: "Column" }).click();
  await expect.poll(() => classes("<section"), saved).toBe("border flex gap-4 max-md:flex-col p-4 pt-8");
  await expect(status(page)).toContainText("1 part inside has a width of its own");
  expect(await styles(page, "section", ["flex-direction"], [390, 767, 768])).toEqual({ 390: "column", 767: "column", 768: "row" });
  await undo(page);

  await pick(page, /^List/);
  await list(page, "Number of columns").selectOption("1");
  await expect.poll(() => classes("<ul"), saved).toMatch(/grid-cols-1/);
  await undo(page);
  // For every size it takes the place of the one that's there.
  await pick(page, /^Section/);
  await layout(page).getByRole("radio", { name: "Right" }).click();
  await expect.poll(() => classes("<section"), saved).toMatch(/text-right/);
});

test("list items and shared components change everywhere, and it says so", async ({ page }) => {
  await open(page);
  await pick(page, /Oak/);
  await list(page, "Padding, left and right").selectOption("6");
  await expect.poll(() => classes("<li"), saved).toBe("border px-6 py-2");
  await expect(status(page)).toContainText("in all 3 places");
  await undo(page);
  await pick(page, /First/);
  await list(page, "Padding, left and right").selectOption("4");
  await expect.poll(() => classes("<b"), saved).toBe("bg-amber-100 inline-block px-4");
  await expect(status(page)).toContainText("in all 2 places");
});

test("it says where space comes from, and leaves computed classes alone", async ({ page }) => {
  await open(page);
  await pick(page, /Computed/);
  await expect(layout(page)).toContainText("Some of the space around it comes from the box it's in");
  await list(page, "Padding, left and right").selectOption("6");
  await expect(status(page).filter({ hasText: /className is computed.*ask with \/code/ })).toBeVisible(saved);
  expect(read()).toBe(app);
  await layout(page).getByRole("button", { name: "Select that box" }).click();
  await expect(list(page, "Padding, left and right")).toHaveValue("4");
});

test("a draft's part changes the same way", async ({ page }) => {
  await open(page);
  const name = `E2eLayout${Date.now() % 100000}`;
  const post = (body: object) =>
    page.evaluate(async (body) => (await fetch("/__point-edit/compose", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(), body);
  const { draft } = (await post({ action: "blank", name })) as { draft: { id: string } };
  const code = async () => ((await post({ action: "list" })) as { drafts: { id: string; code: string }[] }).drafts.find((d) => d.id === draft.id)!.code;
  try {
    await post({ action: "element", element: { kind: "heading", className: "text-2xl" }, target: { draftId: draft.id }, position: "inside-end" });
    await page.reload();
    // Drafts are with the cards.
    await page.getByRole("tab", { name: "Components" }).click();
    await page.getByRole("button", { name: `Open ${name} full size` }).click();
    await expect(page.getByRole("region", { name: `Draft ${name}, full size` }).locator("[data-frame] h2").first()).toBeVisible(saved);
    if (!(await page.getByRole("region", { name: "Layers" }).isVisible())) await page.getByRole("button", { name: "Layers", exact: true }).click();
    await pick(page, /^Heading/);
    // One after the other: a draft is drawn anew each time.
    await list(page, "Text size").selectOption("4xl");
    await list(page, "Padding, left and right").selectOption("8");
    await expect.poll(code, saved).toMatch(/<h2 className="text-4xl px-8"/);
    expect(read()).toBe(app);
  } finally {
    await post({ action: "discard", draftId: draft.id });
  }
});
