import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/** Text the code only names, as in t("title"): typed over on the page, written to the language file. */
const APP = path.resolve(process.env.PE_TEST_APP!);
const FROM = path.join(import.meta.dirname, "words");
const fileOf = (lng: string) => `words/locales/${lng}/basket.json`;
const original = Object.fromEntries(["en", "de"].map((l) => [l, fs.readFileSync(path.join(FROM, fileOf(l)), "utf8")]));
const read = (lng: string) => fs.readFileSync(path.join(APP, fileOf(lng)), "utf8");

test.describe.configure({ mode: "serial" });
// Its page is in the app only while these run.
test.beforeAll(async ({ browser }) => {
  for (const part of ["words", "words.html"]) fs.cpSync(path.join(FROM, part), path.join(APP, part), { recursive: true });
  const page = await browser.newPage();
  await page.goto("/words.html", { waitUntil: "networkidle" });
  await page.close();
});
test.afterAll(() => {
  for (const part of ["words", "words.html"]) fs.rmSync(path.join(APP, part), { recursive: true, force: true });
});
test.afterEach(() => {
  for (const l of ["en", "de"]) if (read(l) !== original[l]) fs.writeFileSync(path.join(APP, fileOf(l)), original[l]);
});

async function open(page: Page, view: "page" | "canvas", query = "") {
  await page.addInitScript((v) => localStorage.setItem("pe:view", v), view);
  await page.goto(`/words.html?pointedit${query}`);
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible();
}
/** On the words, not in the empty rest of the line. */
const LETTERS = { x: 20, y: 8 };
const field = (page: Page) => page.getByRole("textbox", { name: "Text", exact: true });
const card = (page: Page) => page.getByRole("dialog", { name: "Change this text in its language file" });

test("words are typed over on the page, reviewed, written to the language shown and undone", async ({ page }) => {
  await open(page, "page");
  await page.locator("h1").dblclick({ position: LETTERS });
  await expect(field(page)).toHaveValue("Your basket");
  await field(page).fill("My basket");
  await field(page).press("Enter");
  await expect(card(page)).toContainText(fileOf("en"));
  await expect(card(page)).toContainText("The other language stays as it is");
  await expect(card(page).getByRole("button", { name: "Translate with AI" })).toHaveCount(0);
  expect(read("en")).toBe(original.en);
  await card(page).getByRole("button", { name: "Write to 1 file" }).click();
  await expect(page.locator("h1")).toHaveText("My basket", { timeout: 15_000 });
  expect(read("en")).toBe(original.en.replace("Your basket", "My basket"));
  expect(read("de")).toBe(original.de);
  await page.locator("#basket").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("h1")).toHaveText("Your basket", { timeout: 15_000 });
  expect(read("en")).toBe(original.en);
});

test("a value in the text stays one, in the language the page shows, and the other can change too", async ({ page }) => {
  await open(page, "page", "&lng=de");
  await page.locator("#basket p").first().dblclick({ position: LETTERS });
  await expect(field(page)).toHaveValue("3 Dinge darin");
  await field(page).fill("3 Sachen darin");
  await field(page).press("Enter");
  const german = card(page).getByRole("textbox", { name: "German text" });
  await expect(german).toHaveValue("{{count}} Sachen darin");
  await german.fill("Sachen darin");
  await expect(card(page).getByRole("status")).toContainText("Keep {{count}}");
  await expect(card(page).getByRole("button", { name: /^Write/ })).toBeDisabled();
  await german.fill("{{count}} Sachen darin");
  await card(page).getByLabel("English").fill("{{count}} items in it");
  await card(page).getByRole("button", { name: "Write to 2 files" }).click();
  await expect(page.locator("#basket p").first()).toHaveText("3 Sachen darin", { timeout: 15_000 });
  expect(read("de")).toBe(original.de.replace("Dinge", "Sachen"));
  expect(read("en")).toBe(original.en.replace("things", "items"));
});

test("it says where else the text shows, and Escape changes nothing", async ({ page }) => {
  await open(page, "page");
  await page.locator("#basket button").dblclick();
  await field(page).fill("Buy");
  await field(page).press("Enter");
  await expect(card(page)).toContainText("It changes there too: words/Basket.tsx:9");
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  expect(read("en")).toBe(original.en);
});

test("the AI translates the other languages on request, to check before writing", async ({ page }) => {
  // The dev server has no key here: its answers are filled in.
  await page.route("**/__point-edit/words", async (route) => {
    const body = route.request().postDataJSON() as { action: string; to?: unknown[] };
    if (body.action === "translate") return route.fulfill({ json: { ok: true, action: "translate", texts: ["Mein Korb"], model: "test-model" } });
    if (body.action !== "find") return route.continue();
    const answer = await (await route.fetch()).json();
    return route.fulfill({ json: { ...answer, found: { ...answer.found, canTranslate: true } } });
  });
  await open(page, "page");
  await page.locator("h1").dblclick({ position: LETTERS });
  await field(page).fill("My basket");
  await field(page).press("Enter");
  await card(page).getByRole("button", { name: "Translate with AI" }).click();
  await expect(card(page).getByLabel("German")).toHaveValue("Mein Korb");
  await expect(card(page).getByRole("status")).toContainText("Translated by test-model. Check it");
  expect(read("de")).toBe(original.de);
  await card(page).getByRole("button", { name: "Write to 2 files" }).click();
  await expect(page.locator("h1")).toHaveText("My basket", { timeout: 15_000 });
  expect(read("de")).toBe(original.de.replace("Dein Korb", "Mein Korb"));
});

test("text no language file has is refused as before", async ({ page }) => {
  await open(page, "page");
  await page.locator("#basket small").dblclick({ position: LETTERS });
  await expect(page.getByText("edit it in code / send to editor").first()).toBeAttached();
  await expect(field(page)).toHaveCount(0);
});

test("on the canvas it opens the same review", async ({ page }) => {
  await open(page, "canvas");
  await page.getByRole("treeitem", { name: "Basket", exact: true }).first().getByRole("button", { name: "Select Basket" }).click();
  const screen = page.getByRole("region", { name: "Basket, full size" }).locator("[data-screen]");
  await expect(screen).toBeVisible();
  const at = await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("#basket h1")!);
    const [o, r] = [document.querySelector("#basket")!.getBoundingClientRect(), range.getBoundingClientRect()];
    return { x: (r.left + r.width / 2 - o.left) / o.width, y: (r.top + r.height / 2 - o.top) / o.height };
  });
  const s = (await screen.boundingBox())!;
  await page.mouse.dblclick(s.x + at.x * s.width, s.y + at.y * s.height);
  // On the page itself; the inspector has them too.
  const typed = page.getByRole("region", { name: "Basket, full size" }).getByRole("textbox", { name: "Text", exact: true });
  await expect(typed).toHaveValue("Your basket");
  await typed.fill("My basket");
  await typed.press("Enter");
  await card(page).getByRole("button", { name: "Write to 1 file" }).click();
  await expect(page.locator("#basket h1").first()).toHaveText("My basket", { timeout: 15_000 });
  expect(read("en")).toBe(original.en.replace("Your basket", "My basket"));

  const words = page.getByRole("dialog", { name: "Point and Edit inspector" }).getByRole("textbox", { name: "Text", exact: true });
  await expect(words).toHaveValue("My basket", { timeout: 15_000 });
  await words.fill("The basket");
  await words.press("Enter");
  await card(page).getByRole("button", { name: "Write to 1 file" }).click();
  await expect.poll(() => read("en"), { timeout: 15_000 }).toBe(original.en.replace("Your basket", "The basket"));
});
