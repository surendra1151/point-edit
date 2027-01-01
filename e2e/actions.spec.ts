import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { served } from "./served";

// These write real files at once; they're put back afterwards.
const src = path.resolve(process.env.PE_TEST_APP!, "src");
const file = (name: string) => path.join(src, name);
const read = (name: string) => fs.readFileSync(file(name), "utf8");
const PLANS = "components/Plans.tsx";
const BUY = "components/Buy.tsx";
const saved = { timeout: 15_000 };
const app = read("App.tsx");

const buy = `export default function Buy() {
  return (
    <button type="button" className="rounded border px-3 py-1">
      Buy now
    </button>
  );
}
`;
const plans = `import Buy from "./Buy";

const plans = [
  { id: "small", name: "Small" },
  { id: "large", name: "Large" },
];

export default function Plans() {
  return (
    <section aria-label="Plans" className="space-y-3 p-4">
      <button type="button">More</button>
      <div data-layer="Details" className="p-2">
        <p>All the details</p>
      </div>
      <ul className="space-y-2">
        {plans.map((plan) => (
          <li key={plan.id}>
            <button type="button">Look</button>
            <em>About {plan.name}</em>
          </li>
        ))}
      </ul>
      <input aria-label="Your name" className="border" />
      <strong>Hello</strong>
      <Buy />
    </section>
  );
}
`;

test.beforeAll(() => {
  fs.writeFileSync(file(BUY), buy);
  fs.writeFileSync(file(PLANS), plans);
  fs.writeFileSync(file("App.tsx"), app.replace("import Stats from", 'import Plans from "./components/Plans";\nimport Stats from').replace("<Stats />", "<Plans />\n          <Stats />"));
});
test.afterEach(() => {
  if (read(BUY) !== buy) fs.writeFileSync(file(BUY), buy);
  if (read(PLANS) !== plans) fs.writeFileSync(file(PLANS), plans);
});
test.afterAll(() => {
  fs.writeFileSync(file("App.tsx"), app);
  for (const f of [BUY, PLANS]) fs.rmSync(file(f), { force: true });
});

const status = (page: Page) => page.getByRole("status").filter({ hasText: /./ });
const actions = (page: Page) => page.getByRole("region", { name: "Actions", exact: true });
const shows = (page: Page) => page.getByRole("region", { name: "Shows", exact: true });
const values = (page: Page) => page.getByRole("region", { name: "Values", exact: true });
const undo = (page: Page) => page.locator("body").press("ControlOrMeta+z");
const layer = (page: Page, name: string | RegExp) => page.getByRole("tree", { name: "Layers of what's open" }).getByRole("treeitem", { name });
/** Opens the plans at full size, with their layers. */
async function open(page: Page) {
  await served(page, [PLANS, BUY]);
  await page.goto("/?pointedit");
  await page.getByRole("treeitem", { name: "Plans", exact: true }).first().getByRole("button", { name: "Select Plans" }).click();
  await expect(page.getByRole("region", { name: "Plans, full size" }).locator("[data-screen]")).toBeVisible();
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await expect(page.getByRole("tree", { name: "Layers of what's open" })).toBeVisible();
  // It stays on this tab from one part to the next.
  await page.getByRole("tab", { name: "Behavior" }).click();
}
/** The app itself, without Dev Mode, where actions are tried. */
async function live(page: Page) {
  const there = await page.context().newPage();
  await there.goto("/");
  return there;
}
async function pickPart(form: Locator, name: string) {
  const part = form.getByLabel("Part", { exact: true });
  const option = part.locator("option", { hasText: new RegExp(`^\\s*(?:em “)?${name}`) });
  await part.selectOption((await option.getAttribute("value"))!);
}
async function newAction(page: Page) {
  await actions(page).getByRole("button", { name: "Add an action" }).click();
  return page.getByRole("form", { name: "New action" });
}

test("a button opens and closes another part, and undo takes it all back", async ({ page }) => {
  await open(page);
  await layer(page, /More/).click();
  const form = await newAction(page);
  await form.getByLabel("Do", { exact: true }).selectOption("show");
  await pickPart(form, "Details");
  await form.getByRole("button", { name: "Add" }).click();
  await expect.poll(() => read(PLANS), saved).toContain("{detailsOpen && (");
  expect(read(PLANS)).toContain("onClick={() => setDetailsOpen((now) => !now)}");
  await expect(actions(page)).toContainText("Switches detailsOpen on or off");
  // Hidden now, and still listed with what it waits for.
  await expect(values(page)).toContainText("Shown only sometimes");

  const there = await live(page);
  await expect(there.getByRole("button", { name: "More" })).toBeVisible(saved);
  await expect(there.getByText("All the details")).toHaveCount(0);
  await there.getByRole("button", { name: "More" }).click();
  await expect(there.getByText("All the details")).toBeVisible();
  await there.getByRole("button", { name: "More" }).click();
  await expect(there.getByText("All the details")).toHaveCount(0);
  await there.close();

  // Started open, it's back on the canvas to work on.
  await values(page).getByLabel("Details open").check();
  await expect.poll(() => read(PLANS), saved).toContain("useState(true)");
  await expect(layer(page, /Details/)).toBeVisible(saved);
  await undo(page);
  await expect.poll(() => read(PLANS), saved).toContain("useState(false)");
  await undo(page);
  await expect.poll(() => read(PLANS), saved).toBe(plans);
});

test("in a list, only the clicked item opens", async ({ page }) => {
  await open(page);
  await page.getByLabel("Find a layer").fill("Look");
  await layer(page, /^Button.*Look/).first().click();
  const form = await newAction(page);
  await form.getByLabel("Do", { exact: true }).selectOption("show");
  await pickPart(form, "About");
  await form.getByRole("button", { name: "Add" }).click();
  await expect.poll(() => read(PLANS), saved).toContain("=== plan.id &&");
  const there = await live(page);
  await there.getByRole("button", { name: "Look" }).nth(1).click();
  await expect(there.getByText("About Large")).toBeVisible(saved);
  await expect(there.getByText("About Small")).toHaveCount(0);
  await there.close();
});

test("a part opens in a dialog that Escape closes", async ({ page }) => {
  await open(page);
  await layer(page, /More/).click();
  const form = await newAction(page);
  await form.getByLabel("Do", { exact: true }).selectOption("show");
  await form.getByLabel("Do what").selectOption("open");
  await pickPart(form, "Details");
  await form.getByLabel("In a dialog over the page").check();
  await form.getByRole("button", { name: "Add" }).click();
  await expect.poll(() => read(PLANS), saved).toContain("<dialog");
  const there = await live(page);
  const more = there.getByRole("button", { name: "More" });
  const dialog = there.getByRole("dialog", { name: "Details" });
  await more.click();
  await expect(dialog).toContainText("All the details");
  await there.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await more.click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await there.close();
});

test("a value is added, typed into, shown, and used as a condition", async ({ page }) => {
  await open(page);
  await layer(page, /^Field|Your name/).click();
  await values(page).getByRole("button", { name: "Add a value" }).click();
  const value = page.getByRole("form", { name: "New value" });
  await value.getByLabel("Name").fill("Your name");
  await value.getByLabel("Kind").selectOption("text");
  await value.getByRole("button", { name: "Add" }).click();
  await expect.poll(() => read(PLANS), saved).toContain('const [yourName, setYourName] = useState("");');
  await expect(values(page).getByLabel("Your name")).toBeVisible();
  const form = await newAction(page);
  await form.getByLabel("Do", { exact: true }).selectOption("typed");
  await form.getByLabel("Value").selectOption("yourName");
  await form.getByRole("button", { name: "Add" }).click();
  await expect.poll(() => read(PLANS), saved).toContain("onChange={(event) => setYourName(event.target.value)}");

  await layer(page, /^Text “(?!All)/).click();
  await values(page).getByRole("button", { name: "Use one here" }).click();
  const use = page.getByRole("form", { name: "Use a value" });
  await use.getByLabel("Value").selectOption("yourName");
  await use.getByLabel("As").selectOption({ label: "Its text" });
  await use.getByRole("button", { name: "Use it" }).click();
  await expect.poll(() => read(PLANS), saved).toContain("<strong>{yourName}</strong>");

  await shows(page).getByRole("button", { name: "Show only when…" }).click();
  const when = page.getByRole("form", { name: "Show only when" });
  await when.getByLabel("When").selectOption("yourName");
  await when.getByLabel("Is").selectOption("filled");
  await when.getByRole("button", { name: "Set" }).click();
  await expect.poll(() => read(PLANS), saved).toContain("{!!yourName && <strong>{yourName}</strong>}");

  const there = await live(page);
  await expect(there.getByLabel("Your name")).toBeVisible(saved);
  await expect(there.locator("strong", { hasText: "Ada" })).toHaveCount(0);
  await there.getByLabel("Your name").fill("Ada");
  await expect(there.locator("strong", { hasText: "Ada" })).toBeVisible();
  await there.close();

  // What's used can't go.
  await layer(page, /^Field|Your name/).click();
  await expect(values(page).getByRole("button", { name: "Delete yourName" })).toBeDisabled();
});

test("a button in a component of its own, and removing an action is asked first", async ({ page }) => {
  await open(page);
  await layer(page, /^Buy/).click();
  await expect(actions(page)).toContainText("Inside Buy");
  const form = await newAction(page);
  await form.getByLabel("Where").fill("javascript:alert(1)");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(status(page)).toContainText("Use a page of your app");
  const again = await newAction(page);
  await again.getByLabel("Where").fill("/pricing");
  await again.getByRole("button", { name: "Add" }).click();
  await expect.poll(() => read(BUY), saved).toContain("/pricing");
  expect(read(PLANS)).toBe(plans);
  await actions(page).getByRole("button", { name: "Remove: Goes to /pricing" }).click();
  const sure = page.getByRole("alertdialog");
  await expect(sure).toContainText("Goes to /pricing");
  await sure.getByRole("button", { name: /^Delete/ }).click();
  await expect.poll(() => read(BUY), saved).toBe(buy);

  // Opening something outside it goes over two files, so that's looked at first.
  const outside = await newAction(page);
  await outside.getByLabel("Do", { exact: true }).selectOption("show");
  await pickPart(outside, "Details");
  await outside.getByRole("button", { name: "Add" }).click();
  const review = page.getByRole("button", { name: /^Write/ });
  await expect(review).toBeVisible(saved);
  expect(read(BUY)).toBe(buy);
  await review.click();
  await expect.poll(() => read(BUY), saved).toContain("onToggleDetails?.()");
  await expect.poll(() => read(PLANS), saved).toContain("<Buy onToggleDetails={() => setDetailsOpen((now) => !now)} />");
});
