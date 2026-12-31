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
  const pages = page.getByRole("region", { name: "Pages" }).getByRole("list", { name: "Pages" });
  await expect(pages.getByRole("listitem")).toHaveCount(2);
  await expect(pages.getByRole("button", { name: /Home/ })).toHaveAttribute("aria-current", "page");
  await page.getByRole("region", { name: "Pages" }).getByLabel("Find a page").fill("item");
  await expect(pages.getByRole("listitem")).toHaveCount(1);
  await pages.getByRole("button", { name: /Item/ }).first().click();
  // The one the page links to is filled in already.
  const id = dialog(page, "/items/:id").getByLabel("id");
  await expect(id).toHaveValue("7");
  await id.fill("12");
  await id.press("Enter");
  await expect(page).toHaveURL(/\/items\/12(?:\?pointedit)?$/);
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
  await expect(page).toHaveURL(/\/about-us(?:\?pointedit)?$/, saved);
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

const LAMPS = `export const lamps = [
  { id: 3, name: "Moon", note: "Soft and round", cost: 40 },
  { id: 4, name: "Sun", note: "Bright", cost: 60 },
];
`;
const LIST = `import { lamps } from "../lamps";

export default function Lamps() {
  return (
    <div className="space-y-4 py-6">
      <h1 className="text-2xl font-bold">Lamps</h1>
      <ul>
        {lamps.map((lamp) => (
          <li key={lamp.id}>
            <strong>{lamp.name}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
`;

test("a page for each item shows the one in its address, is linked from the list, and says when there's none", async ({ page }) => {
  const routed = app.replace('import Item from', 'import Lamps from "./pages/Lamps";\nimport Item from').replace("        <Route path=\"items", '        <Route path="lamps" element={<Lamps />} />\n        <Route path="items');
  fs.writeFileSync(file("lamps.ts"), LAMPS);
  fs.writeFileSync(file("pages/Lamps.tsx"), LIST);
  fs.writeFileSync(file("App.tsx"), routed);
  try {
    await served(page, ["App.tsx", "lamps.ts", "pages/Lamps.tsx", "pages/Home.tsx"]);
    await page.goto("/?pointedit");
    await expect(real(page)).toContainText("Welcome home");
    await page.getByRole("button", { name: "Pages", exact: true }).click();
    await page.getByRole("button", { name: "New page" }).click();
    const form = dialog(page, "New page");
    await form.getByLabel("Start with").selectOption("item");
    const data = form.getByLabel(/^Data/);
    await expect(data).toBeVisible(saved);
    await data.selectOption((await data.locator("option", { hasText: /^lamps:/ }).getAttribute("value"))!);
    // What it's called, where it goes and what it shows are filled in.
    await expect(form.getByRole("textbox", { name: "Name" })).toHaveValue("Lamp");
    await expect(form.getByLabel("Address", { exact: true })).toHaveValue("/lamps/:id");
    await expect(form.getByLabel(/^Title/)).toHaveValue("name");
    await expect(form.getByLabel(/^Open it with/)).toHaveValue("3");
    await form.getByLabel(/^Text/).selectOption("note");
    const links = form.getByLabel(/^Link each lamp/);
    await expect(links).toBeVisible(saved);
    await links.selectOption({ label: "Lamps: the whole item" });
    // The button that goes on is above the bar at the bottom.
    await form.getByRole("button", { name: "See the change" }).click();
    await page.getByRole("button", { name: /^Write/ }).click(saved);
    await expect(page).toHaveURL(/\/lamps\/3(?:\?pointedit)?$/, saved);
    await expect(real(page).getByRole("heading", { name: "Moon" })).toBeVisible(saved);
    await expect(real(page)).toContainText("Soft and round");
    await expect(page.getByRole("status").filter({ hasText: "This is /lamps/3." })).toBeVisible(saved);

    const other = await page.context().newPage();
    await other.goto("/lamps/99");
    await expect(real(other).getByRole("heading", { name: "Lamp not found" })).toBeVisible();
    await real(other).getByRole("link", { name: "Back to lamps" }).click();
    await real(other).getByRole("link", { name: "Sun" }).click();
    await expect(other).toHaveURL(/\/lamps\/4$/);
    await expect(real(other).getByRole("heading", { name: "Sun" })).toBeVisible();
    await other.close();

    await page.locator("body").press("ControlOrMeta+z");
    await expect.poll(() => there("pages/Lamp.tsx"), saved).toBe(false);
    expect([read("App.tsx"), read("pages/Lamps.tsx")]).toEqual([routed, LIST]);
  } finally {
    fs.writeFileSync(file("App.tsx"), app);
    for (const name of ["lamps.ts", "pages/Lamps.tsx", "pages/Lamp.tsx"]) fs.rmSync(file(name), { force: true });
  }
});

test("an app that loads itself anew when its routes change still goes on to the new page, with Dev Mode open", async ({ page }) => {
  await open(page);
  // As it is when the reload comes right after the write.
  await page.evaluate(() => {
    const session = (window as unknown as { __POINT_EDIT__: { undoSession: string } }).__POINT_EDIT__.undoSession;
    sessionStorage.setItem("pe:made", JSON.stringify([{ path: "/items/7", from: "/", address: "/items/7", name: "Seven", what: ["Add the page Seven (", ")"], undone: "Took back the page Seven" }]));
    sessionStorage.setItem("pe:undo", JSON.stringify({ session, entries: [{ applyId: "x", what: "Add the page Seven (src/pages/Seven.tsx)", endpoint: "/__point-edit/code" }], undone: [] }));
  });
  await page.reload();
  await expect(page).toHaveURL(/\/items\/7(?:\?pointedit)?$/, saved);
  await expect(page.locator("[data-screen]")).toBeVisible(saved);
});

test("going to a page goes on when the app loading itself anew came in between", async ({ page }) => {
  await open(page);
  await page.evaluate(() => sessionStorage.setItem("pe:going", JSON.stringify({ address: "/items/7", label: "Item", path: "/items/7", left: location.href })));
  await page.reload();
  await expect(page).toHaveURL(/\/items\/7(?:\?pointedit)?$/, saved);
  await expect(page.getByRole("status").filter({ hasText: "This is /items/7." })).toBeVisible(saved);
});

/** The app loads itself anew after the write, before its answer is there. */
async function reloadBeforeAnswer(page: Page, action: string) {
  let done = false;
  await page.route(/\/__point-edit\/code$/, async (route) => {
    if (done || route.request().postDataJSON()?.action !== action) return route.fallback();
    done = true;
    await route.fetch();
    void page.evaluate(() => location.reload()).catch(() => {});
  });
}

test("a change whose answer never came is still followed, undone and put back", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "New page" }).click();
  await dialog(page, "New page").getByLabel("Name").fill("About us");
  await dialog(page, "New page").getByRole("button", { name: "See the change" }).click();
  await expect(page.getByRole("button", { name: /^Write/ })).toBeVisible(saved);
  await reloadBeforeAnswer(page, "write");
  await page.getByRole("button", { name: /^Write/ }).click();
  await expect(page).toHaveURL(/\/about-us(?:\?pointedit)?$/, saved);
  await expect(page.getByRole("status").filter({ hasText: "This is /about-us." })).toBeVisible(saved);
  await reloadBeforeAnswer(page, "undo");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(() => there("pages/AboutUs.tsx"), saved).toBe(false);
  await expect(page).not.toHaveURL(/about-us/, saved);
  await expect(page.getByRole("status").filter({ hasText: "Took back the page About us." })).toBeVisible(saved);
  await page.locator("body").press("ControlOrMeta+Shift+z");
  await expect(page).toHaveURL(/about-us/, saved);
  expect(there("pages/AboutUs.tsx")).toBe(true);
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

/** The page of one item, with its options open. */
async function options(page: Page, address: string) {
  await page.getByRole("region", { name: "Pages" }).getByRole("button", { name: `Options for ${address}`, exact: true }).click();
  await expect(dialog(page, address).getByRole("button", { name: /^Change address/ })).toBeVisible(saved);
}
const write = (page: Page) => page.getByRole("button", { name: /^Write/ }).click(saved);

test("a page gets another address, its links follow, and you stay on it", async ({ page }) => {
  await served(page, Object.keys(FILES));
  await page.goto("/items/7?pointedit");
  await expect(real(page)).toContainText("Item 7");
  await page.getByRole("button", { name: "Pages", exact: true }).click();
  await options(page, "/items/:id");
  await page.getByRole("button", { name: /^Change address/ }).click();
  const form = dialog(page, "Address of /items/:id");
  await expect(form).toContainText("The link to it in the code changes too.");
  await expect(form.getByLabel("New address")).toBeFocused();
  await form.getByLabel("New address").fill("/");
  await expect(form.getByRole("alert")).toContainText("There is a page at / already.");
  await form.getByLabel("New address").fill("/things/:id");
  await form.getByRole("button", { name: "See the change" }).click();
  await expect(page.getByRole("button", { name: /^Write/ })).toBeVisible(saved);
  expect(read("App.tsx")).toBe(app);
  await write(page);
  await expect(page).toHaveURL(/\/things\/7(?:\?pointedit)?$/, saved);
  await expect(real(page)).toContainText("Item 7", saved);
  await expect(page.getByRole("status").filter({ hasText: "This is /things/7." })).toBeVisible(saved);
  expect(read("App.tsx")).toBe(app.replace("items/:id", "things/:id"));
  expect(read("Frame.tsx")).toBe(FILES["Frame.tsx"].replace("/items/7", "/things/7"));
  await page.locator("body").press("ControlOrMeta+z");
  await expect(page).toHaveURL(/\/items\/7/, saved);
  await expect(real(page)).toContainText("Item 7", saved);
  expect([read("App.tsx"), read("Frame.tsx")]).toEqual([app, FILES["Frame.tsx"]]);
});

test("deleting a page warns first, and one undo brings it back", async ({ page }) => {
  await served(page, Object.keys(FILES));
  await page.goto("/items/7?pointedit");
  await page.getByRole("button", { name: "Pages", exact: true }).click();
  // The first page can't go.
  await page.getByRole("region", { name: "Pages" }).getByRole("button", { name: "Options for /", exact: true }).click();
  await expect(dialog(page, "/").getByRole("button", { name: /^Delete page/ })).toBeDisabled(saved);
  await dialog(page, "/").getByRole("button", { name: "Cancel", exact: true }).click();
  await options(page, "/items/:id");
  await page.getByRole("button", { name: /^Delete page/ }).click();
  const warning = page.getByRole("alertdialog", { name: "Delete /items/:id?" });
  await expect(warning).toContainText("You can undo this only until the dev server restarts. After that, it can't be undone.");
  await expect(warning).toContainText("Frame.tsx:8");
  // Out of it with the keyboard: nothing happened.
  await page.keyboard.press("Escape");
  await expect(warning).toBeHidden();
  expect(there("pages/Item.tsx")).toBe(true);
  await options(page, "/items/:id");
  await page.getByRole("button", { name: /^Delete page/ }).click();
  await warning.getByRole("button", { name: "See the change" }).click();
  await expect(page.getByRole("button", { name: /^Write/ })).toBeVisible(saved);
  expect(there("pages/Item.tsx")).toBe(true);
  await write(page);
  await expect.poll(() => there("pages/Item.tsx"), saved).toBe(false);
  await expect(page).not.toHaveURL(/items/, saved);
  await expect(real(page)).toContainText("Welcome home", saved);
  await expect(real(page).getByRole("link", { name: "Item seven" })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Deleted the page Item." })).toBeVisible(saved);
  await page.locator("body").press("ControlOrMeta+z");
  await expect(page).toHaveURL(/\/items\/7/, saved);
  await expect(real(page)).toContainText("Item 7", saved);
  expect([read("App.tsx"), read("Frame.tsx"), read("pages/Item.tsx")]).toEqual([app, FILES["Frame.tsx"], FILES["pages/Item.tsx"]]);
});

test("the browser tab's title can't be set on React 18 with no way of the app's own, and says so", async ({ page }) => {
  await open(page);
  await options(page, "/");
  const title = page.getByRole("button", { name: /^Browser tab title/ });
  await expect(title).toBeDisabled();
  await expect(title).toContainText("needs React 19");
});

test("the browser tab gets a title the way another page has it, and it can be taken back", async ({ page }) => {
  fs.writeFileSync(file("pages/Item.tsx"), FILES["pages/Item.tsx"].replace('import { useParams }', 'import { useEffect } from "react";\nimport { useParams }').replace("  return (", '  useEffect(() => {\n    document.title = "Items of Acme";\n  }, []);\n  return ('));
  await open(page);
  await options(page, "/");
  await page.getByRole("button", { name: /^Browser tab title/ }).click();
  const form = dialog(page, "Browser tab title of /");
  await form.getByLabel("Title", { exact: true }).fill("Home of Acme");
  await form.getByRole("button", { name: "See the change" }).click();
  await write(page);
  await expect.poll(() => page.title(), saved).toBe("Home of Acme");
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(() => read("pages/Home.tsx"), saved).toBe(FILES["pages/Home.tsx"]);
});
