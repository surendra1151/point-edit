import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { served } from "./served";

/** How something looks, from the inspector's Design tab: color, border, corners, size, and one part's style on another. */
const APP = path.join(process.env.PE_TEST_APP!, "src/App.tsx");
const before = fs.readFileSync(APP, "utf8");
const saved = { timeout: 15_000 };
const app = `const tones = { quiet: "bg-slate-100 text-slate-900", loud: "bg-rose-600 text-white" };

function Pill({ tone = "quiet", label }: { tone?: "quiet" | "loud"; label: string }) {
  return <span className={"inline-block rounded-full px-3 " + tones[tone]}>{label}</span>;
}

export default function App() {
  return (
    <main className="space-y-4 bg-white p-4 text-slate-900">
      <h1 className="text-2xl font-bold">Lamps</h1>
      <div className="flex gap-4">
        <button className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700">Buy</button>
        <button className="ml-2 border p-1">Later</button>
        <a href="#x" className="bg-gradient-to-r from-indigo-500 to-rose-500 px-4 text-white">Sale</a>
      </div>
      <p className="border p-2" style={{ color: "rgb(1, 2, 3)" }}>Own color</p>
      <p>
        <Pill label="First" tone="loud" />
      </p>
      <p>
        <Pill label="Second" />
      </p>
    </main>
  );
}
`;
const read = () => fs.readFileSync(APP, "utf8");

test.describe.configure({ mode: "serial" });
test.beforeEach(() => void (read() !== app && fs.writeFileSync(APP, app)));
test.afterAll(() => fs.writeFileSync(APP, before));

const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const design = (page: Page) => page.getByRole("region", { name: "Design", exact: true });
const list = (page: Page, name: string) => design(page).getByRole("combobox", { name, exact: true });
const color = (page: Page, name: string) => design(page).getByRole("button", { name, exact: true });
/** The classes of the tag around some text. */
const classes = (text: string) => new RegExp(`className="([^"]*)"[^<]*>${text}<`).exec(read())?.[1].split(" ").sort().join(" ");

async function open(page: Page) {
  await served(page, ["App.tsx"]);
  await page.goto("/?pointedit");
  await page.getByRole("tab", { name: "Page", exact: true }).click(saved);
  await expect(page.locator("[data-screen]")).toBeVisible(saved);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
}
async function pick(page: Page, name: RegExp) {
  await page.getByRole("region", { name: "Layers" }).getByRole("treeitem", { name }).first().click();
  await expect(design(page)).toBeVisible(saved);
}
/** What the browser makes of it on the page itself. */
const style = (page: Page, text: string, property: string) =>
  page.evaluate(([text, property]) => getComputedStyle([...document.querySelectorAll("#root *")].find((e) => !e.childElementCount && e.textContent === text)!).getPropertyValue(property), [text, property]);
const undo = async (page: Page) => {
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(read, saved).toBe(app);
};

test("a color is picked from the app's own, from all there are, or written out", async ({ page }) => {
  await open(page);
  await pick(page, /Later/);
  await expect(color(page, "Text color")).toContainText("not set here");
  await color(page, "Text color").click();
  // What the code uses comes first.
  const own = design(page).getByRole("listbox", { name: "Text color: in your app" });
  await own.getByRole("option", { name: "Indigo 600" }).click(saved);
  await expect.poll(() => classes("Later"), saved).toBe("border ml-2 p-1 text-indigo-600");
  await expect(status(page)).toContainText("Changed the text color of the button “Later” to Indigo 600.");
  await expect(color(page, "Text color")).toContainText("Indigo 600", saved);

  await color(page, "Background").click();
  await design(page).getByRole("button", { name: "More colors" }).click();
  await design(page).getByRole("listbox", { name: "Background: all colors" }).getByRole("option", { name: "Amber 200" }).click();
  await expect.poll(() => classes("Later"), saved).toBe("bg-amber-200 border ml-2 p-1 text-indigo-600");

  await color(page, "Background").click();
  await design(page).getByRole("textbox", { name: "Any other color" }).fill("#12ab34");
  await design(page).getByRole("button", { name: "Use", exact: true }).click();
  await expect.poll(() => style(page, "Later", "background-color"), saved).toBe("rgb(18, 171, 52)");
  await color(page, "Background").click();
  await design(page).getByRole("button", { name: "No background" }).click();
  await expect.poll(() => classes("Later"), saved).toBe("border ml-2 p-1 text-indigo-600");
});

test("a color is for one screen size when that was picked", async ({ page }) => {
  await open(page);
  await pick(page, /Buy/);
  await page.getByRole("radio", { name: "Only Desktop" }).click();
  await color(page, "Background").click();
  await design(page).getByRole("option", { name: "Rose 600" }).click(saved);
  await expect.poll(() => classes("Buy"), saved).toContain("lg:bg-rose-600");
  expect(classes("Buy")).toContain("bg-indigo-600");
  await undo(page);
});

test("a color takes the place of a gradient, and only for every size", async ({ page }) => {
  await open(page);
  await pick(page, /Sale/);
  await expect(color(page, "Background")).toContainText("A gradient");
  await page.getByRole("radio", { name: "Only Desktop" }).click();
  await color(page, "Background").click();
  await design(page).getByRole("option", { name: "Indigo 600" }).click(saved);
  await expect(status(page)).toContainText("It has a gradient on every size. Pick All sizes to replace it");
  expect(read()).toBe(app);
  await page.getByRole("radio", { name: "All sizes" }).click();
  await color(page, "Background").click();
  await design(page).getByRole("option", { name: "Indigo 600" }).click(saved);
  await expect.poll(() => classes("Sale"), saved).toBe("bg-indigo-600 px-4 text-white");
  await expect.poll(() => style(page, "Sale", "background-image"), saved).toBe("none");
});

test("weight, border, corners and shadow", async ({ page }) => {
  await open(page);
  await pick(page, /Later/);
  await list(page, "Weight").selectOption("bold");
  await list(page, "Border").selectOption({ label: "2 px" });
  await color(page, "Border color").click();
  await design(page).getByRole("option", { name: "Rose 600" }).click(saved);
  await list(page, "Corners").selectOption("full");
  await list(page, "Shadow").selectOption("md");
  await expect.poll(() => classes("Later"), saved).toBe("border-2 border-rose-600 font-bold ml-2 p-1 rounded-full shadow-md");
  await expect.poll(() => style(page, "Later", "border-top-width"), saved).toBe("2px");
  expect(await style(page, "Later", "font-weight")).toBe("700");
  // One corner by itself.
  await design(page).getByRole("button", { name: "Corners: set each side" }).click();
  await list(page, "Corners, top left").selectOption("none");
  await expect.poll(() => style(page, "Later", "border-top-left-radius"), saved).toBe("0px");
  expect(classes("Later")).toBe("border-2 border-rose-600 font-bold ml-2 p-1 rounded-full rounded-tl-none shadow-md");
});

test("a width is typed, fills the room or goes by what's in it", async ({ page }) => {
  await open(page);
  await pick(page, /Later/);
  const px = design(page).getByRole("textbox", { name: "Width in pixels" });
  await px.fill("200");
  await px.press("Enter");
  await expect.poll(() => style(page, "Later", "width"), saved).toBe("200px");
  await expect(list(page, "Width")).toHaveValue("fixed", saved);
  await list(page, "Width").selectOption("full");
  await expect.poll(() => classes("Later"), saved).toBe("border ml-2 p-1 w-full");
  await list(page, "Width").selectOption("auto");
  await expect.poll(read, saved).toBe(app);
  await expect(status(page)).toContainText("goes by what's in and around it");
});

test("one button gets the look of another, also on hover, and stays where it is", async ({ page }) => {
  await open(page);
  await pick(page, /Buy/);
  await expect(design(page).getByRole("button", { name: "Paste style" })).toBeDisabled();
  await design(page).getByRole("button", { name: "Copy style" }).click();
  await expect(status(page)).toContainText("Copied the style of the button “Buy”");
  await pick(page, /Later/);
  await design(page).getByRole("button", { name: "Paste style" }).click();
  await expect.poll(() => classes("Later"), saved).toBe("bg-indigo-600 font-semibold hover:bg-indigo-700 ml-2 px-4 py-2 rounded-lg text-white");
  await expect(status(page)).toContainText("looks like the button “Buy” now");
  for (const p of ["background-color", "color", "padding-left", "border-top-width", "border-top-left-radius"]) await expect.poll(() => style(page, "Later", p), { ...saved, message: p }).toBe(await style(page, "Buy", p));
  await undo(page);

  // The same with the keyboard, after a reload.
  await page.reload();
  await expect(page.locator("[data-screen]")).toBeVisible(saved);
  await pick(page, /Lamps/);
  await page.keyboard.press("ControlOrMeta+Alt+KeyV");
  await expect.poll(() => classes("Lamps"), saved).toContain("bg-indigo-600");
  await undo(page);
});

test("two uses of one component differ by its settings, so that's what is copied", async ({ page }) => {
  await open(page);
  await pick(page, /First/);
  await expect(design(page)).toContainText("The page shows this 2 times from the same code");
  await design(page).getByRole("button", { name: "Copy style" }).click();
  await expect(status(page)).toContainText("Copied the style");
  await pick(page, /Second/);
  await design(page).getByRole("button", { name: "Paste style" }).click();
  await expect.poll(read, saved).toContain('<Pill label="Second" tone="loud" />');
  await expect.poll(() => style(page, "Second", "background-color"), saved).toBe(await style(page, "First", "background-color"));
});

test("it says when something else decides the color", async ({ page }) => {
  await open(page);
  await pick(page, /Own color/);
  await color(page, "Text color").click();
  await design(page).getByRole("option", { name: "Indigo 600" }).click(saved);
  await expect(status(page)).toContainText("Something else sets it too", saved);
  expect(classes("Own color") ?? read()).toContain("text-indigo-600");
});

test("three tabs, and Problems only where there are some", async ({ page }) => {
  await open(page);
  await pick(page, /Buy/);
  const dock = page.getByRole("dialog", { name: "Point and Edit inspector" });
  await expect(dock.getByRole("tab")).toHaveText(["Design", "Behavior", "Code"]);
  await expect(page.getByRole("region", { name: "Actions", exact: true })).toHaveCount(0);
  await dock.getByRole("textbox", { name: "Text", exact: true }).fill("Buy now");
  await page.keyboard.press("Enter");
  await expect.poll(read, saved).toContain(">Buy now<");
  await dock.getByRole("tab", { name: "Behavior" }).click();
  await expect(page.getByRole("region", { name: "Actions", exact: true })).toBeVisible(saved);
  await expect(page.getByRole("region", { name: "Settings", exact: true })).toBeVisible(saved);
  await expect(design(page)).toHaveCount(0);
  // It stays for the next part.
  await page.getByRole("region", { name: "Layers" }).getByRole("treeitem", { name: /Later/ }).first().click();
  await expect(dock.getByRole("tab", { name: "Behavior" })).toHaveAttribute("aria-selected", "true");
});
