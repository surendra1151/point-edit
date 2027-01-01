import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { served } from "./served";

// These write real files; they're put back afterwards.
const src = path.resolve(process.env.PE_TEST_APP!, "src");
const file = (name: string) => path.join(src, name);
const read = (name: string) => fs.readFileSync(file(name), "utf8");
const SHOP = "components/Shop.tsx";
const API = "shopApi.ts";
const saved = { timeout: 15_000 };
const app = read("App.tsx");

// The answers come from the test, so there's no server to have.
const api = `export type Lamp = { id: string; name: string; price: number };
export async function getLamps(): Promise<Lamp[]> {
  const answer = await fetch("/api/lamps");
  if (!answer.ok) throw new Error("No lamps");
  return answer.json();
}
export async function saveContact(contact: { email: string; note?: string }): Promise<{ ok: boolean }> {
  const answer = await fetch("/api/contact", { method: "POST", body: JSON.stringify(contact) });
  return { ok: answer.ok };
}
`;
const shop = `export default function Shop() {
  return (
    <section aria-label="Shop" className="space-y-3 p-4">
      <ul className="space-y-2">
        <li className="rounded border p-2">
          <h3>First sample</h3>
          <b>10</b>
        </li>
        <li className="rounded border p-2">
          <h3>Second sample</h3>
          <b>20</b>
        </li>
      </ul>
      <div data-layer="Contact" className="space-y-2">
        <input aria-label="Email" className="border" />
        <textarea aria-label="Note" className="border" />
        <button className="rounded border px-3 py-1">Send it</button>
      </div>
    </section>
  );
}
`;

test.beforeAll(() => {
  fs.writeFileSync(file(API), api);
  fs.writeFileSync(file(SHOP), shop);
  fs.writeFileSync(file("App.tsx"), app.replace("import Stats from", 'import Shop from "./components/Shop";\nimport Stats from').replace("<Stats />", "<Shop />\n          <Stats />"));
});
test.afterEach(() => {
  if (read(SHOP) !== shop) fs.writeFileSync(file(SHOP), shop);
});
test.afterAll(() => {
  fs.writeFileSync(file("App.tsx"), app);
  for (const f of [SHOP, API]) fs.rmSync(file(f), { force: true });
});

const LAMPS = [
  { id: "a", name: "Desk lamp", price: 30 },
  { id: "b", name: "Floor lamp", price: 90 },
];
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const layer = (page: Page, name: string | RegExp) => page.getByRole("tree", { name: "Layers of what's open" }).getByRole("treeitem", { name });
const screen = (page: Page) => page.getByRole("region", { name: "Shop, full size" }).locator("[data-screen]");
/** The page itself, which the canvas draws a copy of. */
const real = (page: Page) => page.locator("#root").getByRole("region", { name: "Shop", exact: true });
async function open(page: Page) {
  await served(page, [SHOP]);
  await page.goto("/?pointedit");
  await page.getByRole("treeitem", { name: "Shop", exact: true }).first().getByRole("button", { name: "Select Shop" }).click();
  await expect(screen(page)).toBeVisible();
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await expect(page.getByRole("tree", { name: "Layers of what's open" })).toBeVisible();
  // It stays on this tab from one part to the next.
  await page.getByRole("tab", { name: "Behavior" }).click();
}
const write = (page: Page) => page.getByRole("button", { name: /^Write/ }).click();

test("a list shows the app's data, and each of its views can be looked at", async ({ page }) => {
  await page.context().route("**/api/lamps", (r) => r.fulfill({ json: LAMPS }));
  await open(page);
  await layer(page, /^List\b/).first().click();
  await region(page, "Data").getByRole("button", { name: "Connect data" }).click();
  const form = page.getByRole("form", { name: "Connect data" });
  const data = form.getByLabel("Data", { exact: true });
  await data.selectOption((await data.locator("option", { hasText: "getLamps" }).getAttribute("value"))!);
  // The name is matched already; the price is for the person to say.
  await expect(form.getByLabel(/^Title/)).toHaveValue("name");
  await form.getByLabel(/^Text/).selectOption("price");
  await form.getByRole("button", { name: "Look at the change" }).click();
  // Nothing is written before it was looked at.
  await expect(page.getByRole("button", { name: /^Write/ })).toBeVisible(saved);
  expect(read(SHOP)).toBe(shop);
  await write(page);
  await expect.poll(() => read(SHOP), saved).toContain("{lamps?.map((lamp) => (");
  await expect(real(page)).toContainText("Floor lamp", saved);
  await expect(real(page)).not.toContainText("First sample");

  const now = read(SHOP);
  await layer(page, /^List\b/).first().click();
  const preview = region(page, "Shows").getByLabel("Preview", { exact: true });
  for (const [option, words] of [["Loading", "Loading…"], ["loaded", "This couldn't be loaded"], ["nothing", "There's nothing here yet."]]) {
    await preview.selectOption((await preview.locator("option", { hasText: option }).getAttribute("value"))!);
    await expect(real(page)).toContainText(words, saved);
    await expect(real(page).getByText("Desk lamp")).toBeHidden();
  }
  // It stays while the view itself is worked on.
  await layer(page, /nothing here yet/).click();
  await expect(region(page, "Shows")).toContainText("Only when lamps is empty");
  await expect(real(page)).toContainText("There's nothing here yet.");
  await expect(preview).toHaveValue("lamps?.length === 0");
  await preview.selectOption("");
  await expect(real(page).getByText("Desk lamp")).toBeVisible(saved);
  await expect(real(page)).not.toContainText("Loading…");
  expect(read(SHOP)).toBe(now);

  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(() => read(SHOP), saved).toBe(shop);
});

test("a box of fields becomes a form that checks, sends once and keeps what's typed when it fails", async ({ page }) => {
  await open(page);
  await layer(page, /Contact/).click();
  await region(page, "Form").getByRole("button", { name: "Make it a form" }).click();
  const form = page.getByRole("form", { name: "Set up the form" });
  const to = form.getByLabel("Send it to");
  await to.selectOption((await to.locator("option", { hasText: "saveContact" }).getAttribute("value"))!);
  await form.getByRole("button", { name: "Rules for Email" }).click();
  await form.getByLabel("Has to be filled in").check();
  await form.getByLabel("Is an email address").check();
  await form.getByRole("button", { name: "Look at the change" }).click();
  await write(page);
  await expect.poll(() => read(SHOP), saved).toContain("await saveContact({");
  // The box is a form now, and still the one that's selected.
  await expect(region(page, "Form").getByRole("button", { name: "Change the fields" })).toBeVisible(saved);

  let ok = false;
  const sent: string[] = [];
  await page.context().route("**/api/contact", async (r) => {
    sent.push(r.request().postData() ?? "");
    await new Promise((done) => setTimeout(done, 300));
    await r.fulfill({ status: ok ? 200 : 500, json: {} });
  });
  await served(page, [SHOP]);
  const there = await page.context().newPage();
  await there.goto("/");
  const send = there.getByRole("button", { name: "Send it" });
  await send.click();
  expect(sent).toEqual([]);
  await there.getByLabel("Email").fill("ann@example.com");
  await there.getByLabel("Note", { exact: true }).fill("Hello");
  await send.dblclick();
  await expect(there.getByRole("alert")).toHaveText("That didn't work. Try again.");
  expect(sent).toEqual([JSON.stringify({ email: "ann@example.com", note: "Hello" })]);
  await expect(there.getByLabel("Email")).toHaveValue("ann@example.com");
  ok = true;
  await send.click();
  await expect(there.getByText("Thank you. It was sent.")).toBeVisible();
  await expect(there.getByLabel("Email")).toHaveValue("");
  await expect(there.getByRole("alert")).toHaveCount(0);
  await there.close();
});
