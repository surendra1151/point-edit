import { describe, expect, it } from "vitest";
import { app, FLAT, LAYOUT, pages, ROUTER, routes, view } from "./pageApps.js";

/** Another address, no page any more, and the browser tab's title. */

const PATHS = `export const paths = {
  home: "/",
  pricing: "/pricing",
  shop: { all: "/shop", cart: "/shop/cart", item: (id: string) => \`/shop/\${id}/more\` },
};
`;
const shop = {
  ...pages,
  "src/pages/Shop.tsx": view("Shop"),
  "src/pages/Cart.tsx": view("Cart"),
  "src/pages/More.tsx": view("More"),
  "src/App.tsx": routes('        <Route element={<Layout />}>\n          <Route index element={<Home />} />\n          <Route path="pricing" element={<Pricing />} />\n          <Route path="shop" element={<Shop />} />\n          <Route path="shop/cart" element={<Cart />} />\n          <Route path="shop/:id/more" element={<More />} />\n        </Route>', 'import Shop from "./pages/Shop";\nimport Cart from "./pages/Cart";\nimport More from "./pages/More";'),
};

describe("another address for a page", () => {
  it("changes the route and every link that's written out, and one undo takes it back", async () => {
    const p = app({
      ...shop,
      "src/paths.ts": PATHS,
      "src/Nav.tsx": 'import { Link } from "react-router-dom";\nexport const Nav = ({ pathname }: { pathname: string }) => (\n  <p>\n    <Link to="/pricing?tab=1#top" className={pathname === "/pricing" ? "on" : ""}>Prices</Link>\n    <a href={pathname ? "/pricing" : "/shop"}>Go</a>\n  </p>\n);\nexport const load = () => fetch("/pricing");\nexport const label = "/pricing";\n',
    });
    const before = ["src/App.tsx", "src/Layout.tsx", "src/paths.ts", "src/Nav.tsx"].map((f) => p.read(f));
    const done = await p.change({ action: "page-address", address: "/pricing", to: "plans/" });
    expect(done.error).toBeUndefined();
    expect(p.read("src/App.tsx")).toBe(before[0].replace('path="pricing"', 'path="plans"'));
    expect(p.read("src/Layout.tsx")).toBe(LAYOUT.replace("/pricing", "/plans"));
    expect(p.read("src/paths.ts")).toBe(PATHS.replace('"/pricing"', '"/plans"'));
    // A request to a server isn't a link, and a text that could be anything is only named.
    expect(p.read("src/Nav.tsx")).toBe(before[3].replace("/pricing?tab=1#top", "/plans?tab=1#top").replace('=== "/pricing"', '=== "/plans"').replace('? "/pricing" :', '? "/plans" :'));
    expect(done.note).toContain("/pricing stops working");
    expect(done.note).toContain("Look at src/Nav.tsx:9");
    p.apply.undo(done.id!);
    expect(["src/App.tsx", "src/Layout.tsx", "src/paths.ts", "src/Nav.tsx"].map((f) => p.read(f))).toEqual(before);
  });
  it("takes the pages under it along, also in links with a part that changes", async () => {
    const p = app({ ...shop, "src/paths.ts": PATHS });
    const done = await p.change({ action: "page-address", address: "/shop", to: "/store" });
    expect(done.note).toContain("These move with it: /store/cart, /store/:id/more".replace(/store/g, "shop"));
    expect(p.read("src/App.tsx")).toMatch(/path="store" [\s\S]*path="store\/cart" [\s\S]*path="store\/:id\/more"/);
    expect(p.read("src/paths.ts")).toBe(PATHS.replace(/\/shop/g, "/store"));
  });
  it("changes only the parent's part where routes are in routes", async () => {
    const p = app({ ...pages, "src/pages/Cart.tsx": view("Cart"), "src/App.tsx": routes('        <Route path="/" element={<Home />} />\n        <Route path="/shop/*" element={<Layout />}>\n          <Route index element={<Pricing />} />\n          <Route path="cart" element={<Cart />} />\n          <Route path="/shop/old" element={<Cart />} />\n        </Route>', 'import Cart from "./pages/Cart";') });
    expect((await p.change({ action: "page-address", address: "/shop/cart", to: "/basket" })).error).toContain("inside /shop");
    expect((await p.change({ action: "page-address", address: "/shop", to: "/store" })).error).toBeUndefined();
    expect(p.read("src/App.tsx")).toContain('<Route path="/store/*" element={<Layout />}>\n          <Route index element={<Pricing />} />\n          <Route path="cart" element={<Cart />} />\n          <Route path="/store/old"');
    expect((await p.list()).pages.map((x) => x.address)).toEqual(["/", "/store", "/store/cart", "/store/old"]);
  });
  it("keeps the part that changes, and what the links have there", async () => {
    const p = app({ ...pages, "src/pages/Item.tsx": view("Item"), "src/List.tsx": 'import { Link } from "react-router-dom";\nexport const List = ({ id, at }: { id: string; at: string }) => <p><Link to={`/items/${id}?a=1`}>One</Link><Link to="/items/7">Seven</Link><Link to={`/items/x-${id}`}>X</Link><Link to={`/${at}/${id}`}>Any</Link></p>;\n', "src/App.tsx": routes(`${FLAT}\n        <Route path="/items/:id" element={<Item />} />`, 'import Item from "./pages/Item";') });
    expect((await p.change({ action: "page-address", address: "/items/:id", to: "/things" })).error).toContain("Keep :id");
    const done = await p.change({ action: "page-address", address: "/items/:id", to: "/shop/things/:id" });
    expect(done.error).toBeUndefined();
    expect(p.read("src/App.tsx")).toContain('path="/shop/things/:id"');
    const list = p.read("src/List.tsx");
    expect(list).toContain("to={`/shop/things/${id}?a=1`}");
    expect(list).toContain('to="/shop/things/7"');
    expect(list).toContain("to={`/${at}/${id}`}");
    expect(done.note).toContain("Look at src/List.tsx:2");
  });
  it("refuses what's taken, the first page, and what isn't an address", async () => {
    const p = app(shop);
    const to = async (address: string, to: string) => (await p.change({ action: "page-address", address, to })).error;
    expect(await to("/pricing", "/Shop")).toContain("is a page already");
    expect(await to("/", "/home")).toContain("first page");
    expect(await to("/pricing", "/")).toContain("first page is there");
    expect(await to("/pricing", "/a b")).toContain("letters, numbers");
    expect(await to("/pricing", "/x/:id")).toContain("in the code");
    expect(await to("/pricing", "/pricing/")).toContain("already");
    expect(await to("/gone", "/x")).toContain("any more");
  });
  it("says when a route before it would take the new address", async () => {
    const p = app({ ...pages, "src/App.tsx": routes('        <Route path="/docs" component={Home} />\n        <Route path="/pricing" component={Pricing} />').replace(/Routes\b/g, "Switch") });
    expect((await p.change({ action: "page-address", address: "/pricing", to: "/docs/pricing" })).error).toContain("comes first");
  });
  it("knows a sub-address in plain links, and addresses after a #", async () => {
    const link = (href: string) => `export const Foot = () => <a href="${href}">Prices</a>;\n`;
    const base = app({ ...pages, "src/Foot.tsx": link("/app/pricing"), "src/App.tsx": routes(FLAT).replace("<BrowserRouter>", '<BrowserRouter basename="/app">') });
    expect((await base.change({ action: "page-address", address: "/pricing", to: "/app/plans" })).error).toBeUndefined();
    expect(base.read("src/App.tsx")).toContain('path="/plans"');
    expect(base.read("src/Foot.tsx")).toBe(link("/app/plans"));
    const hash = app({ ...pages, "src/Foot.tsx": link("#/pricing"), "src/App.tsx": routes(FLAT).replace(/BrowserRouter/g, "HashRouter") });
    expect((await hash.change({ action: "page-address", address: "/pricing", to: "/plans" })).error).toBeUndefined();
    expect(hash.read("src/Foot.tsx")).toBe(link("#/plans"));
  });
  it("moves the file where a route is one, with what's under it", async () => {
    const route = (id: string, name: string, more = "") => `import { createFileRoute } from '@/router'\n${more}\nexport const Route = createFileRoute('${id}')({\n  component: ${name},\n})\n\n${view(name, `<h1>${name}</h1>`, "")}`;
    const files = {
      "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", strict: true, skipLibCheck: true, module: "esnext", moduleResolution: "bundler", target: "es2022", paths: { "@/*": ["./src/*"] } }, include: ["src"] }),
      "src/router.ts": 'export function createFileRoute<T extends "/" | "/_app" | "/_app/bills/" | "/_app/bills/$id">(id: T): (o: { component: () => unknown }) => unknown {\n  return () => id;\n}\n',
      "src/money.ts": "export const money = 1;\n",
      "src/routes/index.tsx": route("/", "Home"),
      "src/routes/_app.tsx": route("/_app", "Shell"),
      "src/routes/_app/bills/index.tsx": route("/_app/bills/", "Bills"),
      "src/routes/_app/bills/$id.tsx": route("/_app/bills/$id", "Bill", "import { money } from '../../../money'\nexport const m = money\n"),
    };
    const p = app(files);
    const done = await p.change({ action: "page-address", address: "/bills", to: "/money/invoices" });
    expect(done.error).toBeUndefined();
    expect(p.read("src/routes/_app/money/invoices/index.tsx")).toContain("createFileRoute('/_app/money/invoices/')");
    expect(p.read("src/routes/_app/money/invoices/$id.tsx")).toContain("createFileRoute('/_app/money/invoices/$id')");
    expect(p.read("src/routes/_app/money/invoices/$id.tsx")).toContain("from '../../../../money'");
    expect(p.there("src/routes/_app/bills/index.tsx")).toBe(false);
    p.apply.undo(done.id!);
    expect(p.read("src/routes/_app/bills/$id.tsx")).toBe(files["src/routes/_app/bills/$id.tsx"]);
    expect(p.there("src/routes/_app/money/invoices/$id.tsx")).toBe(false);
  });
});

describe("a page that goes", () => {
  it("takes its route, its menu link, its import and its file with it, and one undo brings all back", async () => {
    const p = app({ ...pages, "src/App.tsx": routes(FLAT, "").replace("Layout, Home, Pricing]", "Layout, Home]") });
    expect(await p.facts("/pricing")).toMatchObject({ under: [], menus: [{ file: "src/Layout.tsx", line: 8 }], links: [], file: "src/pages/Pricing.tsx" });
    const before = p.read("src/App.tsx");
    const done = await p.change({ action: "page-delete", address: "/pricing" });
    expect(done.error).toBeUndefined();
    expect(p.read("src/App.tsx")).toBe(before.replace('import Pricing from "./pages/Pricing";\n', "").replace('        <Route path="/pricing" element={<Pricing />} />\n', ""));
    expect(p.read("src/Layout.tsx")).toBe(LAYOUT.replace('        <Link to="/pricing" className="link">Pricing</Link>\n', ""));
    expect(p.there("src/pages/Pricing.tsx")).toBe(false);
    p.apply.undo(done.id!);
    expect([p.read("src/App.tsx"), p.read("src/Layout.tsx"), p.there("src/pages/Pricing.tsx")]).toEqual([before, LAYOUT, true]);
  });
  it("keeps the file when something else needs it", async () => {
    const p = app({ ...pages, "src/App.tsx": routes(FLAT) });
    const facts = await p.facts("/pricing");
    expect([facts.file, facts.fileStays]).toEqual([undefined, "src/App.tsx uses src/pages/Pricing.tsx too"]);
    // `kept` in the routes' own file still has it.
    const done = await p.change({ action: "page-delete", address: "/pricing" });
    expect(done.note).toContain("Its file stays: src/App.tsx uses src/pages/Pricing.tsx too");
    expect(p.there("src/pages/Pricing.tsx")).toBe(true);
  });
  it("points the other links to another page, or names them", async () => {
    const nav = 'import { Link } from "react-router-dom";\nexport const Note = ({ pathname }: { pathname: string }) => <p>{pathname === "/pricing" && "Here"} See <Link to="/pricing?x=1">prices</Link></p>;\n';
    const files = { ...pages, "src/Note.tsx": nav, "src/App.tsx": routes(FLAT) };
    const left = await app(files).change({ action: "page-delete", address: "/pricing" });
    expect(left.note).toContain("Look at src/Note.tsx:2");
    const p = app(files);
    expect(await p.facts("/pricing")).toMatchObject({ links: [{ file: "src/Note.tsx" }], uses: [{ file: "src/Note.tsx" }] });
    expect((await p.change({ action: "page-delete", address: "/pricing", instead: "/pricing" })).error).toContain("another page");
    await p.change({ action: "page-delete", address: "/pricing", instead: "/" });
    expect(p.read("src/Note.tsx")).toBe(nav.replace("/pricing?x=1", "/"));
  });
  it("isn't the first page, nor one with others under it", async () => {
    const p = app(shop);
    expect((await p.change({ action: "page-delete", address: "/" })).error).toContain("first page");
    expect((await p.change({ action: "page-delete", address: "/shop" })).error).toBe("/shop/:id/more, /shop/cart are under it. Delete those first.");
    expect((await p.facts("/shop")).stays).toContain("under it");
  });
  it("takes the route around it too when that's left with nothing, and what was only loaded for it", async () => {
    const p = app({ "src/router.d.ts": ROUTER, "src/pages/Home.tsx": view("Home"), "src/pages/Team.tsx": view("Team"), "src/Layout.tsx": LAYOUT, "src/App.tsx": 'import { lazy, Suspense } from "react";\nimport { Route, Routes } from "react-router-dom";\nimport Home from "./pages/Home";\nimport Layout from "./Layout";\n\nconst Team = lazy(() => import("./pages/Team"));\n\nexport default function App() {\n  return (\n    <Routes>\n      <Route path="/" element={<Home />} />\n      <Route path="/team" element={<Layout />}>\n        <Route index element={<Suspense><Team /></Suspense>} />\n      </Route>\n    </Routes>\n  );\n}\n' });
    expect((await p.change({ action: "page-delete", address: "/team" })).error).toBeUndefined();
    expect(p.read("src/App.tsx")).toBe('import { Route, Routes } from "react-router-dom";\nimport Home from "./pages/Home";\n\nexport default function App() {\n  return (\n    <Routes>\n      <Route path="/" element={<Home />} />\n    </Routes>\n  );\n}\n');
  });
  it("leaves lists of routes and links whole", async () => {
    const nav = 'const links = [\n  { label: "Home", to: "/" },\n  { label: "Pricing", to: "/pricing" },\n  { label: "Team", to: "/team" },\n];\nexport const Nav = () => <nav>{links.map((l) => <a key={l.to} href={l.to}>{l.label}</a>)}</nav>;\n';
    const list = 'import { createBrowserRouter } from "react-router-dom";\nimport Home from "./pages/Home";\nimport Pricing from "./pages/Pricing";\nimport Team from "./pages/Team";\n\nexport const router = createBrowserRouter([\n  { path: "/", element: <Home /> },\n  { path: "/team", element: <Team /> },\n  { path: "/pricing", element: <Pricing /> }\n]);\n';
    const p = app({ ...pages, "src/Layout.tsx": view("Layout"), "src/pages/Team.tsx": view("Team"), "src/Nav.tsx": nav, "src/router.tsx": list });
    expect((await p.change({ action: "page-delete", address: "/pricing" })).error).toBeUndefined();
    expect(p.read("src/router.tsx")).toBe(list.replace(',\n  { path: "/pricing", element: <Pricing /> }', "").replace('import Pricing from "./pages/Pricing";\n', ""));
    expect(p.read("src/Nav.tsx")).toBe(nav.replace('  { label: "Pricing", to: "/pricing" },\n', ""));
  });
});

describe("the browser tab's title", () => {
  const react18 = JSON.stringify({ name: "x", dependencies: { react: "18" } });
  const title = (p: ReturnType<typeof app>, address: string, title: string) => p.change({ action: "page-title", address, title });
  it("is a <title> in the page where the app has no way of its own", async () => {
    const p = app({ ...pages, "src/App.tsx": routes(FLAT) });
    expect((await p.facts("/pricing")).title).toEqual({});
    expect((await title(p, "/pricing", "  Prices &  plans ")).error).toBeUndefined();
    expect(p.read("src/pages/Pricing.tsx")).toContain('<title>{"Prices & plans"}</title>');
    expect((await p.facts("/pricing")).title).toEqual({ text: "Prices & plans" });
    await title(p, "/pricing", "Plans");
    expect(p.read("src/pages/Pricing.tsx")).toContain('<title>{"Plans"}</title>');
    expect((await p.list()).title).toEqual({ like: "Plans" });
    expect((await title(p, "/pricing", " ")).error).toContain("can't be empty");
  });
  it("is set with the app's own hook, found from the page's place", async () => {
    const p = app({ ...pages, "src/hooks/useTitle.ts": "export function useTitle(t: string) {\n  document.title = t;\n}\n", "src/pages/Home.tsx": 'import { useTitle } from "../hooks/useTitle";\n\nexport default function Home() {\n  useTitle("Home | Acme");\n  return <p>Hi</p>;\n}\n', "src/App.tsx": routes(FLAT), "src/pages/in/Team.tsx": view("Team", "a", "export ") });
    expect((await p.facts("/pricing")).title).toEqual({ like: "Home | Acme" });
    await title(p, "/pricing", "Pricing | Acme");
    expect(p.read("src/pages/Pricing.tsx")).toBe('import { useTitle } from "../hooks/useTitle";\n\nexport default function Pricing() {\n  useTitle("Pricing | Acme");\n  return <div><h1>Pricing</h1></div>;\n}\n');
    await p.add({ title: "About | Acme" });
    expect(p.read("src/pages/About.tsx")).toContain('  useTitle("About | Acme");\n  return (');
  });
  it("comes in what the others have it in, and document.title is one too", async () => {
    const helmet = 'declare module "react-helmet" {\n  import type { ReactNode } from "react";\n  export function Helmet(p: { children?: ReactNode }): ReactNode;\n}\n';
    const p = app({ ...pages, "node.d.ts": "", "src/helmet.d.ts": helmet, "src/pages/Home.tsx": 'import { Helmet } from "react-helmet";\n\nexport default function Home() {\n  return (\n    <main>\n      <Helmet>\n        <title>Home</title>\n      </Helmet>\n    </main>\n  );\n}\n', "src/pages/Pricing.tsx": 'export default function Pricing() {\n  return (\n    <main>\n      <h1>Pricing</h1>\n    </main>\n  );\n}\n', "src/App.tsx": routes(FLAT) });
    const done = await title(p, "/pricing", "Pricing");
    // The package isn't installed in this small app: what matters is how it's written.
    if (!done.error) expect(p.read("src/pages/Pricing.tsx")).toContain('    <main>\n      <Helmet>\n        <title>Pricing</title>\n      </Helmet>\n      <h1>');
    else expect(done.error).toContain("react-helmet");
    const doc = app({ ...pages, "package.json": react18, "src/pages/Home.tsx": 'import { useEffect } from "react";\n\nexport default function Home() {\n  useEffect(() => {\n    document.title = "Home";\n  }, []);\n  return <p>Hi</p>;\n}\n', "src/App.tsx": routes(FLAT) });
    await title(doc, "/pricing", "Pricing");
    expect(doc.read("src/pages/Pricing.tsx")).toContain('import { useEffect } from "react";\n\nexport default function Pricing() {\n  useEffect(() => {\n    document.title = "Pricing";\n  }, []);\n  return');
  });
  it("is changed where a component of the app takes it, and left alone when worked out", async () => {
    const p = app({ ...pages, "src/Page.tsx": 'import type { ReactNode } from "react";\nexport function Page({ title, children }: { title: string; children: ReactNode }) {\n  return <><title>{`${title} | Acme`}</title>{children}</>;\n}\n', "src/pages/Home.tsx": 'import { Page } from "../Page";\nexport default function Home() {\n  return <Page title="Home">Hi</Page>;\n}\n', "src/pages/Pricing.tsx": 'import { Page } from "../Page";\nexport default function Pricing({ of = "x" }: { of?: string }) {\n  return <Page title={of}>Hi</Page>;\n}\n', "src/App.tsx": routes(FLAT) });
    await title(p, "/", 'The "first"');
    expect(p.read("src/pages/Home.tsx")).toContain('<Page title={"The \\"first\\""}>');
    expect((await p.facts("/pricing")).title.why).toContain("worked out in src/pages/Pricing.tsx, line 3");
    const other = app({ ...pages, "src/Screen.tsx": 'import type { ReactNode } from "react";\nexport const Screen = ({ title, tab, children }: { title: string; tab: string; children: ReactNode }) => <><title>{tab}</title><h1>{title}</h1>{children}</>;\n', "src/pages/Pricing.tsx": 'import { Screen } from "../Screen";\nexport default function Pricing() {\n  return <Screen title="Prices" tab="Our prices">Hi</Screen>;\n}\n', "src/App.tsx": routes(FLAT) });
    expect((await other.facts("/pricing")).title).toEqual({ text: "Our prices" });
    await title(other, "/pricing", "Plans");
    expect(other.read("src/pages/Pricing.tsx")).toContain('<Screen title="Prices" tab="Plans">');
    const seo = app({ ...pages, "src/Seo.tsx": "export default function Seo({ title }: { title: string }) {\n  return <title>{title}</title>;\n}\n", "src/pages/Home.tsx": 'import Seo from "../Seo";\nexport default function Home() {\n  return <main><Seo title="Home" />Hi</main>;\n}\n', "src/App.tsx": routes(FLAT) });
    expect((await title(seo, "/pricing", "Plans")).error).toBeUndefined();
    expect(seo.read("src/pages/Pricing.tsx")).toContain('import Seo from "../Seo";');
    expect(seo.read("src/pages/Pricing.tsx")).toContain('<Seo title="Plans" />');
  });
  it("isn't set in a page when one for all pages would win, but can be inside the app's Helmet", async () => {
    const all = app({ ...pages, "src/Layout.tsx": LAYOUT.replace("  return (", '  document.title = "Acme";\n  return ('), "src/App.tsx": routes(FLAT) });
    expect((await all.facts("/pricing")).title.why).toBe("This app sets its tab titles in src/Layout.tsx. Change it there.");
    expect((await title(all, "/pricing", "Plans")).error).toContain("src/Layout.tsx");
    const helmet = 'import type { ReactNode } from "react";\nexport const Helmet = ({ children }: { children: ReactNode }) => <>{children}</>;\n';
    const p = app({ ...pages, "src/Helmet.tsx": helmet, "src/Layout.tsx": LAYOUT.replace("<nav>", "<Helmet><title>Acme</title></Helmet>\n      <nav>").replace("import", 'import { Helmet } from "./Helmet";\nimport'), "src/App.tsx": routes(FLAT) });
    expect((await title(p, "/pricing", "Plans")).error).toBeUndefined();
    expect(p.read("src/pages/Pricing.tsx")).toContain('import { Helmet } from "../Helmet";');
    expect(p.read("src/pages/Pricing.tsx")).toMatch(/<Helmet>\s+<title>Plans<\/title>\s+<\/Helmet>/);
  });
  it("isn't an icon's <title>, and goes around a page that is one component", async () => {
    const p = app({ ...pages, "src/pages/Pricing.tsx": 'import Layout from "../Layout";\n\nexport default function Pricing() {\n  return <Layout />;\n}\n', "src/pages/Home.tsx": "export default function Home() {\n  return (\n    <svg>\n      <title>Star</title>\n    </svg>\n  );\n}\n", "src/App.tsx": routes(FLAT) });
    expect((await p.facts("/")).title).toEqual({});
    await title(p, "/pricing", "Pricing");
    expect(p.read("src/pages/Pricing.tsx")).toContain("return <>\n    <title>Pricing</title>\n    <Layout />\n  </>;");
  });
  it("can't be set on React 18 without a way of the app's own, and says so", async () => {
    const p = app({ ...pages, "package.json": react18, "src/App.tsx": routes(FLAT) });
    expect((await p.list()).title.why).toContain("needs React 19");
    expect((await title(p, "/pricing", "Pricing")).error).toContain("needs React 19");
    const done = await p.add({ title: "About" });
    expect(done.note).toContain("Its tab title isn't set");
    expect(p.there("src/pages/About.tsx")).toBe(true);
  });
  it("is in the route's head where routes are files", async () => {
    const route = (id: string, name: string, head = "") => `import { createFileRoute } from "./router";\n\nexport const Route = createFileRoute("${id}")({\n${head}  component: ${name},\n});\n\n${view(name, "a", "")}`;
    const p = app({ "src/routes/router.ts": 'export function createFileRoute(id: string): (o: { head?: () => { meta: { title: string }[] }; component: () => unknown }) => unknown {\n  return () => id;\n}\n', "src/routes/index.tsx": route("/", "Home", '  head: () => ({ meta: [{ title: "Home" }] }),\n'), "src/routes/bills.tsx": route("/bills", "Bills") });
    expect((await p.facts("/")).title).toEqual({ text: "Home" });
    expect((await title(p, "/bills", "Bills")).error).toBeUndefined();
    expect(p.read("src/routes/bills.tsx")).toBe(route("/bills", "Bills", '  head: () => ({ meta: [{ title: "Bills" }] }),\n'));
  });
});
