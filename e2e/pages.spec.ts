import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { served } from "./served";

// These write real files; they're put back afterwards.
const src = path.resolve(process.env.PE_TEST_APP!, "src");
const file = (name: string) => path.join(src, name);
const read = (name: string) => fs.readFileSync(file(name), "utf8");
const there = (name: string) => fs.existsSync(file(name));
const saved = { timeout: 15_000 };
const before = read("App.tsx");
const app = `import { Route, Routes } from "tiny-router";
import Frame from "./Frame";
import Home from "./pages/Home";
import Item from "./pages/Item";

export default function App() {
  return (
    <Routes>
      <Route element={<Frame />}>
        <Route index element={<Home />} />
        <Route path="items/:id" element={<Item />} />
        <Route path="*" element={<p>Nothing here</p>} />
      </Route>
    </Routes>
  );
}
`;
const FILES: Record<string, string> = {
  "App.tsx": app,
  "Frame.tsx": `import { Link, Outlet } from "tiny-router";

export default function Frame() {
  return (
    <main className="p-6">
      <nav aria-label="Main" className="flex gap-4">
        <Link to="/">Home</Link>
        <Link to="/items/7">Item seven</Link>
      </nav>
      <Outlet />
    </main>
  );
}
`,
  "pages/Home.tsx": `export default function Home() {
  return (
    <div className="space-y-4 py-6">
      <h1 className="text-2xl font-bold">Welcome home</h1>
      <p>The first page.</p>
    </div>
  );
}
`,
  "pages/Item.tsx": `import { useParams } from "tiny-router";

export default function Item() {
  return (
    <div className="space-y-4 py-6">
      <h1 className="text-2xl font-bold">Item {useParams().id}</h1>
    </div>
  );
}
`,
};
const put = () => {
  fs.rmSync(file("pages/AboutUs.tsx"), { force: true });
  for (const [name, code] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    if (!there(name) || read(name) !== code) fs.writeFileSync(file(name), code);
  }
};
test.beforeEach(put);
test.afterAll(() => {
  fs.writeFileSync(file("App.tsx"), before);
  for (const name of ["Frame.tsx", "pages"]) fs.rmSync(file(name), { recursive: true, force: true });
});

const real = (page: Page) => page.locator("#root");
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
async function open(page: Page) {
  await served(page, Object.keys(FILES));
  await page.goto("/?pointedit");
  await expect(real(page)).toContainText("Welcome home");
  await page.getByRole("button", { name: "Pages", exact: true }).click();
}

test("a page is found and opened, and one of many asks which", async ({ page }) => {
  await open(page);
  const pages = dialog(page, "Pages").getByRole("list", { name: "Pages" });
  await expect(pages.getByRole("button")).toHaveCount(2);
  await expect(pages.getByRole("button", { name: /Home/ })).toHaveAttribute("aria-current", "page");
  await dialog(page, "Pages").getByLabel("Find a page").fill("item");
  await pages.getByRole("button").click();
  // The one the page links to is filled in already.
  const id = dialog(page, "/items/:id").getByLabel("id");
  await expect(id).toHaveValue("7");
  await id.fill("12");
  await id.press("Enter");
  await expect(page).toHaveURL(/\/items\/12$/);
  await expect(real(page)).toContainText("Item 12", saved);
  // Dev Mode is still open, on the page itself.
  await expect(page.getByRole("status").filter({ hasText: "This is /items/12." })).toBeVisible(saved);
  await expect(page.locator("[data-screen]")).toBeVisible(saved);
});

test("a new page is reviewed, opened, ready to edit, and taken back as one", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "New page" }).click();
  const form = dialog(page, "New page");
  await form.getByLabel("Name").fill("About us");
  await expect(form.getByLabel("Address")).toHaveValue("/about-us");
  const menu = form.getByLabel("Link to it from");
  await menu.selectOption((await menu.locator("option", { hasText: "Item seven" }).getAttribute("value"))!);
  await form.getByRole("button", { name: "See the change" }).click();
  await expect(page.getByRole("button", { name: /^Write/ })).toBeVisible(saved);
  // Nothing is written before it was looked at.
  expect([read("App.tsx"), there("pages/AboutUs.tsx")]).toEqual([app, false]);
  await page.getByRole("button", { name: /^Write/ }).click();
  await expect(page).toHaveURL(/\/about-us$/, saved);
  await expect(real(page).getByRole("heading", { name: "About us" })).toBeVisible(saved);
  await expect(real(page).getByRole("link", { name: "About us" })).toBeVisible();
  expect(read("App.tsx")).toContain('<Route path="about-us" element={<AboutUs />} />\n        <Route path="*"');

  // Its parts can be worked on right away.
  await expect(page.locator("[data-screen]")).toBeVisible(saved);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await page.getByLabel("Find a layer").fill("New section");
  await page.getByRole("tree", { name: "Layers of what's open" }).getByRole("treeitem", { name: /New section/ }).last().click();
  await page.locator("body").press("Delete");
  await page.getByRole("alertdialog").getByRole("button", { name: /^Delete/ }).click();
  await expect.poll(() => read("pages/AboutUs.tsx"), saved).not.toContain("New section");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(() => read("pages/AboutUs.tsx"), saved).toContain("New section");

  // The next one back takes the page, its route and its link, and leaves its address.
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(() => there("pages/AboutUs.tsx"), saved).toBe(false);
  expect([read("App.tsx"), read("Frame.tsx")]).toEqual([app, FILES["Frame.tsx"]]);
  await expect(page).not.toHaveURL(/about-us/, saved);
  await expect(real(page)).toContainText("Welcome home", saved);
  // And it can be put back.
  await expect(page.getByRole("status").filter({ hasText: "Took back the page About us." })).toBeVisible(saved);
  await page.locator("body").press("ControlOrMeta+Shift+z");
  await expect(page).toHaveURL(/about-us/, saved);
  await expect(real(page).getByRole("heading", { name: "About us" })).toBeVisible(saved);
});

test("an app that loads itself anew when its routes change still goes on to the new page, with Dev Mode open", async ({ page }) => {
  await open(page);
  // As it is when the reload comes right after the write.
  await page.evaluate(() => {
    const session = (window as unknown as { __POINT_EDIT__: { undoSession: string } }).__POINT_EDIT__.undoSession;
    sessionStorage.setItem("pe:made", JSON.stringify([{ path: "/items/7", from: "/", address: "/items/7", name: "Seven" }]));
    sessionStorage.setItem("pe:undo", JSON.stringify({ session, entries: [{ applyId: "x", what: "Add the page Seven (src/pages/Seven.tsx)", endpoint: "/__point-edit/code" }], undone: [] }));
  });
  await page.reload();
  await expect(page).toHaveURL(/\/items\/7$/, saved);
  await expect(page.locator("[data-screen]")).toBeVisible(saved);
});

test("an address that's taken is told before anything is asked of the server", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "New page" }).click();
  const form = dialog(page, "New page");
  await form.getByLabel("Name").fill("Start");
  await form.getByLabel("Address").fill("/");
  await expect(form.getByRole("alert")).toContainText("There is a page at / already.");
  await form.getByRole("button", { name: "See the change" }).click();
  await expect(form).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  expect(read("App.tsx")).toBe(app);
});
