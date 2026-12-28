import { describe, expect, it } from "vitest";
import type { ItemList, ItemSource } from "@point-edit/core";
import { app, pages, ROUTER, routes } from "./pageApps.js";

/** A page for one item of the app's data, written the way the app is. */

const PARAMS = ROUTER.replace("export function Outlet", "export function useParams<T extends Record<string, string | undefined> = Record<string, string | undefined>>(): Partial<T>;\n  export function Outlet");
/** The router is only its types here: named as one the app has. */
const PACKAGE = JSON.stringify({ name: "x", dependencies: { react: "19", tailwindcss: "4", "react-router-dom": "7", "@tanstack/react-router": "1" } });
const DATA = `export type Product = { id: number; slug: string; name: string; description?: string; price: number; image: string };
export const products: Product[] = [
  { id: 7, slug: "lamp", name: "Lamp", description: "Warm", price: 20, image: "/lamp.png" },
  { id: 9, slug: "desk", name: "Desk", price: 90, image: "/desk.png" },
];
`;
const LIST = `import { Link } from "react-router-dom";
import { products } from "../data";

export default function Products() {
  return (
    <main>
      <Link to="/">Home</Link>
      <ul>
        {products.map((product) => (
          <li key={product.id} className="card">
            <h2>{product.name}</h2>
            <p>{product.price}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
`;
const WITH = '        <Route path="/" element={<Home />} />\n        <Route path="/products" element={<Products />} />\n        <Route path="*" element={<p>Not found</p>} />';
const shop = (more: Record<string, string> = {}) => {
  const p = app({ ...pages, "package.json": PACKAGE, "src/router.d.ts": PARAMS, "src/data.ts": DATA, "src/pages/Products.tsx": LIST, "src/App.tsx": routes(WITH, 'import Products from "./pages/Products";'), ...more });
  const items = async () => {
    const r = await p.editor({ action: "items" });
    return (r as unknown as { sources: ItemSource[] }).sources;
  };
  const lists = async (s: ItemSource) => ((await p.editor({ action: "item-lists", source: s.id, at: s.at })) as unknown as { lists: ItemList[] }).lists;
  const make = async (name: string, over: { key?: string; address?: string; link?: { list: string; text?: string }; shows?: ItemSource["fits"] } = {}) => {
    const s = (await items()).find((x) => x.name === name);
    if (!s) throw new Error(`no ${name}`);
    const key = over.key ?? s.keys[0].name;
    return p.add({ name: "Product", address: over.address ?? `/products/:${key}`, start: "item", item: { source: s.id, at: s.at, key, shows: over.shows ?? s.fits, ...(over.link && { link: over.link }) } });
  };
  return { ...p, items, lists, make, page: () => p.read("src/pages/Product.tsx") };
};

describe("what a page for one item can show", () => {
  it("offers lists with something to tell their items by, with the values there are", async () => {
    const [s, ...more] = await shop({ "src/tags.ts": 'export const tags = [{ word: "a", size: 2 }];\n' }).items();
    expect(more).toEqual([]);
    expect(s).toMatchObject({ name: "products", gives: "list", at: "", noun: "product", keys: [{ name: "id", values: ["7", "9"] }, { name: "slug", values: ["lamp", "desk"] }], fits: { picture: "image", title: "name", text: "description", detail: "price" } });
  });
  it("puts what gives just the one first, and leaves out what's asked for something else", async () => {
    const all = await shop({ "src/api.ts": 'import type { Product } from "./data";\nexport async function getProduct(id: number): Promise<Product> {\n  return (await fetch(`/api/${id}`)).json();\n}\nexport async function searchOne(words: string): Promise<Product> {\n  return (await fetch(`/api?${words}`)).json();\n}\n' }).items();
    expect(all.map((s) => [s.name, s.gives])).toEqual([["getProduct", "one"], ["products", "list"]]);
  });
  it("finds the item in what a query gives, past the query's own state", async () => {
    const all = await shop({ "src/useProduct.ts": 'import type { Product } from "./data";\nexport function useProduct(id: string): { data: Product | undefined; status: string; isLoading: boolean; error: Error | null } {\n  return { data: undefined, status: id, isLoading: true, error: null };\n}\n' }).items();
    expect(all[0]).toMatchObject({ name: "useProduct", gives: "one", at: "data", noun: "product" });
  });
});

describe("data that's put another way", () => {
  it("names a default export without a name after its file", async () => {
    const p = shop({ "src/game-list.ts": 'export default { total: 1, results: [{ id: 1, title: "Chess", avatarColor: "red" }] };\n' });
    const s = (await p.items()).find((x) => x.name === "gameList");
    expect(s).toMatchObject({ at: "results", fits: { title: "title" } });
    expect(s!.fits.picture).toBeUndefined();
    expect((await p.make("gameList", { address: "/games/:id" })).error).toBeUndefined();
    expect(p.page()).toContain('import gameList from "../game-list";');
    expect(p.page()).toContain("gameList.results.find((one) => String(one.id) === id)");
  });
  it("leaves out what does things, such as a router", async () => {
    const p = shop({ "src/router.ts": 'export const router = { routes: [{ id: "a", path: "/" }], navigate: (to: string) => void to };\n' });
    expect((await p.items()).map((s) => s.name)).toEqual(["products"]);
  });
});

describe("a page for one item", () => {
  it("looks it up in the app's list, says when there's none, and one undo takes it back", async () => {
    const p = shop();
    const [before, list] = [p.read("src/App.tsx"), p.read("src/pages/Products.tsx")];
    const [shown] = await p.lists((await p.items())[0]);
    expect(shown).toMatchObject({ name: "Products", whole: true, texts: ["name", "price"] });
    const done = await p.make("products", { link: { list: shown.id } });
    expect(done.error).toBeUndefined();
    const code = p.page();
    expect(p.read("src/App.tsx")).toContain('<Route path="/products/:id" element={<Product />} />\n        <Route path="*"');
    expect(code).toContain("const { id } = useParams();");
    expect(code).toContain("const product = products.find((one) => String(one.id) === id);");
    expect(code).toMatch(/if \(!product\) \{\n {4}return \([\s\S]*Product not found[\s\S]*<Link to="\/products">Back to products<\/Link>/);
    expect(code).toContain("src={product.image} alt={product.name}");
    expect(code).toMatch(/<h1[^>]*>\{product\.name\}<\/h1>/);
    expect(code).not.toMatch(/PE[A-Z]+PE/);
    expect(p.read("src/pages/Products.tsx")).toMatch(/<li key=\{product\.id\} className="card">\n {12}<Link to=\{`\/products\/\$\{product\.id\}`\}[^>]*>\n {14}<h2>/);
    p.apply.undo(done.id!);
    expect([p.read("src/App.tsx"), p.read("src/pages/Products.tsx"), p.there("src/pages/Product.tsx")]).toEqual([before, list, false]);
  });
  it("goes by another field, and links one text", async () => {
    const p = shop();
    const [shown] = await p.lists((await p.items())[0]);
    expect((await p.make("products", { key: "slug", link: { list: shown.id, text: "name" } })).error).toBeUndefined();
    expect(p.page()).toContain("products.find((one) => one.slug === slug)");
    expect(p.read("src/pages/Products.tsx")).toContain("<h2><Link to={`/products/${product.slug}`}>{product.name}</Link></h2>");
  });
  it("asks for it by itself, with a number from the address, again when the address changes", async () => {
    const p = shop({ "src/api.ts": 'import type { Product } from "./data";\nexport async function getProduct(id: number): Promise<Product | null> {\n  return (await fetch(`/api/${id}`)).json();\n}\n' });
    expect((await p.make("getProduct")).error).toBeUndefined();
    const code = p.page();
    expect(code).toContain("const productId = Number(id);");
    expect(code).toContain("getProduct(productId).then(");
    expect(code).toContain("}, [productId]);");
    // Not found isn't the same as not here yet.
    expect(code).toContain("setProduct(found ?? null);");
    expect(code).toContain("if (product === undefined) {");
    expect(code.indexOf("if (productFailed)")).toBeLessThan(code.indexOf("if (product === undefined)"));
    expect(code.indexOf("if (product === undefined)")).toBeLessThan(code.indexOf("if (!product)"));
  });
  it("uses a hook with what it says about itself", async () => {
    const p = shop({ "src/useProduct.ts": 'import type { Product } from "./data";\nexport function useProduct(id: string): { data: Product | undefined; isLoading: boolean; error: Error | null } {\n  return { data: undefined, isLoading: Boolean(id), error: null };\n}\n' });
    expect((await p.make("useProduct")).error).toBeUndefined();
    const code = p.page();
    expect(code).toContain('const { id = "" } = useParams();');
    expect(code).toContain("const { data: product, isLoading, error } = useProduct(id);");
    expect(code).toMatch(/if \(error\) \{[\s\S]*if \(isLoading\) \{[\s\S]*if \(!product\) \{/);
  });
  it("reads the address with the app's own hook", async () => {
    const p = shop({ "src/hooks.ts": 'import { useParams } from "react-router-dom";\nexport function useRouteParams() {\n  return useParams();\n}\n', "src/pages/Pricing.tsx": 'import { useRouteParams } from "../hooks";\nexport default function Pricing() {\n  const { plan } = useRouteParams();\n  return <div>{plan}</div>;\n}\n' });
    expect((await p.make("products")).error).toBeUndefined();
    expect(p.page()).toContain("const { id } = useRouteParams();");
    expect(p.page()).toContain('from "../hooks"');
  });
  it("tells a hook what's in the address when its types ask for it", async () => {
    const p = shop({ "src/router.d.ts": ROUTER.replace("export function Outlet", "export function useParams<T = {}>(): T;\n  export function Outlet") });
    expect((await p.make("products")).error).toBeUndefined();
    expect(p.page()).toContain("useParams<{ id: string }>()");
  });
  it("only shows a picture when there is one", async () => {
    const p = shop({ "src/data.ts": DATA.replace("image: string", "image?: string") });
    expect((await p.make("products")).error).toBeUndefined();
    expect(p.page()).toContain("{product.image && <img src={product.image}");
  });
  it("doesn't mix up the address and the item when they're called the same", async () => {
    const p = shop({ "src/api.ts": 'import type { Product } from "./data";\nexport async function getProduct(slug: string): Promise<Product | null> {\n  return (await fetch(`/api/${slug}`)).json();\n}\n' });
    expect((await p.make("getProduct", { address: "/products/:product" })).error).toBeUndefined();
    expect(p.page()).toContain('const { product: productKey = "" } = useParams();');
    expect(p.page()).toContain("getProduct(productKey).then(");
  });
  it("goes in a route of its list, and gets a tab title", async () => {
    const p = shop({ "src/App.tsx": routes('        <Route path="/" element={<Home />} />\n        <Route path="/products" element={<Layout />}>\n          <Route index element={<Products />} />\n        </Route>', 'import Products from "./pages/Products";') });
    const place = (await p.list()).places.find((x) => x.address === "/products")!.id;
    const done = await p.add({ name: "Product", title: "One product", address: "/products/:slug", place, start: "item", item: { source: "src/data.ts#products", at: "", key: "slug", shows: { title: "name" } } });
    expect(done.error).toBeUndefined();
    expect(p.read("src/App.tsx")).toContain('<Route path=":slug" element={<Product />} />');
    // On the page itself, not on the ones for when something's wrong.
    expect(p.page().match(/<title>One product<\/title>/g)).toHaveLength(1);
    expect(p.page().indexOf("<title>")).toBeGreaterThan(p.page().indexOf("not found"));
  });
  it("works in an app written in JavaScript", async () => {
    const js = (f: string) => f.replace(/: Product\[\]/g, "").replace(/^export type.*\n/m, "");
    const p = app({
      "package.json": PACKAGE, "src/router.d.ts": PARAMS,
      "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", allowJs: true, skipLibCheck: true, module: "esnext", moduleResolution: "bundler", target: "es2022" }, include: ["src"] }),
      "src/data.js": js(DATA), "src/pages/Products.jsx": LIST, "src/pages/Home.jsx": "export default function Home() {\n  return <div>Home</div>;\n}\n",
      "src/App.jsx": 'import { BrowserRouter, Route, Routes } from "react-router-dom";\nimport Home from "./pages/Home";\nimport Products from "./pages/Products";\n\nexport default function App() {\n  return (\n    <BrowserRouter>\n      <Routes>\n        <Route path="/" element={<Home />} />\n        <Route path="/products" element={<Products />} />\n      </Routes>\n    </BrowserRouter>\n  );\n}\n',
    });
    const done = await p.add({ name: "Product", address: "/products/:id", start: "item", item: { source: "src/data.js#products", at: "", key: "id", shows: { title: "name" } } });
    expect(done.error).toBeUndefined();
    expect(p.read("src/pages/Product.jsx")).toContain("products.find((one) => String(one.id) === id)");
  });
  it("refuses an address without a changing part, with two, or one that's taken", async () => {
    const p = shop();
    expect((await p.make("products", { address: "/products/one" })).error).toContain("which item");
    expect((await p.make("products", { address: "/:a/:b" })).error).toContain("which item");
    expect((await p.make("products", { address: "/products/:class" })).error).toContain("can't be used");
    expect((await p.make("products")).error).toBeUndefined();
    expect((await p.add({ name: "Other", address: "/products/:slug", start: "item", item: { source: "src/data.ts#products", at: "", key: "slug", shows: { title: "name" } } })).error).toContain("is a page already");
  });
  it("refuses what isn't there", async () => {
    const p = shop();
    expect((await p.add({ name: "X", address: "/x/:id", start: "item", item: { source: "src/data.ts#gone", at: "", key: "id", shows: { title: "name" } } })).error).toContain("isn't in the project any more");
    expect((await p.make("products", { shows: { title: "nope" } })).error).toContain("changed");
    expect((await p.make("products", { shows: {} })).error).toContain("at least one");
  });
});

describe("links from a list", () => {
  it("doesn't put a link around what takes clicks already", async () => {
    const p = shop({ "src/pages/Products.tsx": LIST.replace("<p>{product.price}</p>", "<button onClick={() => {}}>{product.price}</button>") });
    const [shown] = await p.lists((await p.items())[0]);
    expect(shown).toMatchObject({ texts: ["name"] });
    expect(shown.whole).toBeUndefined();
    expect((await p.make("products", { link: { list: shown.id } })).error).toContain("take clicks already");
  });
  it("sees a button inside the item's own component", async () => {
    const p = shop({ "src/Card.tsx": 'import type { Product } from "./data";\nexport default function Card({ product }: { product: Product }) {\n  return <div>{product.name}<button>Buy</button></div>;\n}\n', "src/pages/Products.tsx": 'import Card from "../Card";\nimport { products } from "../data";\nexport default function Products() {\n  return <main>{products.map((p) => <Card key={p.id} product={p} />)}</main>;\n}\n' });
    expect(await p.lists((await p.items())[0])).toMatchObject([{ texts: [], why: expect.stringContaining("clicks") }]);
  });
  it("goes around a component, with its key", async () => {
    const p = shop({ "src/Card.tsx": 'import type { Product } from "./data";\nexport default function Card({ product }: { product: Product }) {\n  return <div>{product.name}</div>;\n}\n', "src/pages/Products.tsx": 'import Card from "../Card";\nimport { products } from "../data";\nexport default function Products() {\n  return (\n    <main>\n      {products.map((p) => (\n        <Card key={p.id} product={p} />\n      ))}\n    </main>\n  );\n}\n' });
    const [shown] = await p.lists((await p.items())[0]);
    expect((await p.make("products", { link: { list: shown.id } })).error).toBeUndefined();
    const code = p.read("src/pages/Products.tsx");
    expect(code).toMatch(/<Link key=\{p\.id\} to=\{`\/products\/\$\{p\.id\}`\}[^>]*><Card product=\{p\} \/><\/Link>/);
    expect(code).toContain('import { Link } from "react-router-dom";');
  });
});

describe("routes with a file each", () => {
  it("reads the address from its own route", async () => {
    const router = `declare module "@tanstack/react-router" {
  import type { ComponentType, ReactNode } from "react";
  export function createFileRoute(path: string): (o: { component: ComponentType }) => { useParams: () => { id: string } };
  export function createRootRoute(o: { component: ComponentType }): unknown;
  export function Outlet(): ReactNode;
  export function Link(p: { to: string; params?: Record<string, string>; className?: string; children?: ReactNode }): ReactNode;
}
`;
    const route = (id: string, name: string, body: string, head = "") => `import { createFileRoute, Link } from "@tanstack/react-router";\n${head}\nexport const Route = createFileRoute("${id}")({\n  component: ${name},\n});\n\nfunction ${name}() {\n  return (\n    <div>\n      <Link to="/">Home</Link>\n${body}\n    </div>\n  );\n}\n`;
    const p = app({
      "package.json": PACKAGE, "src/router.d.ts": router, "src/data.ts": DATA,
      "src/routes/__root.tsx": 'import { createRootRoute, Outlet } from "@tanstack/react-router";\nexport const Route = createRootRoute({ component: () => <Outlet /> });\n',
      "src/routes/index.tsx": route("/", "Home", "      <p>Hi</p>"),
      "src/routes/products.tsx": route("/products", "Products", "      <ul>\n        {products.map((p) => (\n          <li key={p.id}>{p.name}</li>\n        ))}\n      </ul>", 'import { products } from "../data";'),
    });
    const { lists } = (await p.editor({ action: "item-lists", source: "src/data.ts#products", at: "" })) as unknown as { lists: ItemList[] };
    const now = await p.list();
    const place = now.places.find((x) => x.address === "/")!.id;
    const done = await p.add({ name: "Product", address: "/products/:id", start: "item", place, item: { source: "src/data.ts#products", at: "", key: "id", shows: { title: "name" }, link: { list: lists[0].id } } });
    expect(done.error).toBeUndefined();
    const file = (await p.list()).pages.find((x) => x.params.length)!.file!;
    expect(p.read(file)).toContain("const { id } = Route.useParams();");
    expect(p.read(file)).toMatch(/createFileRoute\("\/products\/\$id"\)/);
    expect(p.read("src/routes/products.tsx")).toContain('<Link to="/products/$id" params={{ id: String(p.id) }}');
  });
});
