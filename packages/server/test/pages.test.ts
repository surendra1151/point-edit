import { describe, expect, it } from "vitest";
import { app, FLAT, LAYOUT, pages, ROUTER, routes, view } from "./pageApps.js";

/** The app's pages, and a new one written the way the app writes its own. */

describe("the app's pages", () => {
  it("lists them with what they're shown in, and where a new one can go", async () => {
    const p = app({ ...pages, "src/pages/Item.tsx": view("Item"), "src/App.tsx": routes('        <Route element={<Layout />}>\n          <Route index element={<Home />} />\n          <Route path="pricing" element={<Pricing />} />\n          <Route path="shop/:id" element={<Item />} />\n        </Route>', 'import Item from "./pages/Item";') });
    const now = await p.list();
    expect(now.pages).toEqual([
      { address: "/", name: "Home", file: "src/pages/Home.tsx", inside: ["Layout"], params: [], copy: true },
      { address: "/pricing", name: "Pricing", file: "src/pages/Pricing.tsx", inside: ["Layout"], params: [], copy: true },
      { address: "/shop/:id", name: "Item", file: "src/pages/Item.tsx", inside: ["Layout"], params: ["id"] },
    ]);
    expect(now.places.map((x) => [x.address, x.inside, x.pages.length])).toEqual([["/", ["Layout"], 3], ["/", [], 0]]);
    expect(now.menus).toEqual([{ id: "src/Layout.tsx#0", name: "Layout", file: "src/Layout.tsx", links: ["Home", "Pricing"] }]);
    expect(now.why).toBeUndefined();
  });
  it("says so when the app has no routes, and adds nothing", async () => {
    const p = app({ "src/App.tsx": view("App") });
    expect(await p.list()).toMatchObject({ pages: [], places: [], why: expect.stringContaining("no routes yet") });
    expect((await p.add()).error).toContain("no routes yet");
  });
  it("shows where to add it when routes are worked out in code", async () => {
    const p = app({ ...pages, "src/App.tsx": 'import { createBrowserRouter } from "react-router-dom";\nimport Home from "./pages/Home";\nconst made = ["a", "b"].map((path) => ({ path, element: <Home /> }));\nexport default createBrowserRouter(made);\n' });
    const now = await p.list();
    expect(now.places).toEqual([]);
    expect(now.why).toBeTruthy();
  });
  it("knows a sub-address and addresses after a #", async () => {
    const base = app({ ...pages, "src/App.tsx": routes(FLAT).replace("<BrowserRouter>", '<BrowserRouter basename="/app">') });
    expect((await base.list()).base).toBe("/app");
    expect(await base.add({ address: "/app/about" })).not.toHaveProperty("error");
    expect(base.read("src/App.tsx")).toContain('path="/about"');
    const hash = app({ ...pages, "src/App.tsx": routes(FLAT).replace(/BrowserRouter/g, "HashRouter") });
    expect((await hash.list()).hash).toBe(true);
  });
});

describe("a new page", () => {
  it("goes next to the others, before the one that catches the rest, and one undo takes all of it back", async () => {
    const p = app({ ...pages, "src/App.tsx": routes(FLAT) });
    const [before, layout] = [p.read("src/App.tsx"), p.read("src/Layout.tsx")];
    const { menus } = await p.list();
    const done = await p.add({ name: "About us", address: "about-us/", menu: menus[0].id });
    expect(done.error).toBeUndefined();
    expect(p.read("src/App.tsx")).toContain('<Route path="/pricing" element={<Pricing />} />\n        <Route path="/about-us" element={<AboutUs />} />\n        <Route path="*"');
    expect(p.read("src/App.tsx")).toContain('import Layout from "./Layout";\nimport AboutUs from "./pages/AboutUs";');
    expect(p.read("src/Layout.tsx")).toContain('Pricing</Link>\n        <Link to="/about-us" className="link">About us</Link>\n      </nav>');
    expect(p.read("src/pages/AboutUs.tsx")).toMatch(/^export default function AboutUs\(\)[\s\S]*<h1 [^>]*>About us<\/h1>/);
    expect((await p.list()).pages.map((x) => x.address)).toContain("/about-us");
    p.apply.undo(done.id!);
    expect([p.read("src/App.tsx"), p.read("src/Layout.tsx"), p.there("src/pages/AboutUs.tsx")]).toEqual([before, layout, false]);
  });
  it("goes in a layout with an address of its kind, in place of `index`", async () => {
    const p = app({ ...pages, "src/App.tsx": routes('        <Route path="/" element={<Layout />}>\n          <Route index element={<Home />} />\n        </Route>') });
    expect((await p.add()).error).toBeUndefined();
    expect(p.read("src/App.tsx")).toContain('<Route index element={<Home />} />\n          <Route path="about" element={<About />} />\n        </Route>');
  });
  it("refuses an address that's taken, also in another case or as a redirect", async () => {
    const p = app({ ...pages, "src/App.tsx": routes(`${FLAT}\n        <Route path="/old" element={<Navigate to="/" />} />`) });
    expect((await p.add({ address: "/Pricing" })).error).toContain("is a page already");
    expect((await p.add({ address: "/old" })).error).toContain("sends people to another page");
    expect((await p.add({ address: "/about/:id" })).error).toContain("Pick “A page for each item”");
    expect((await p.add({ address: "/a b" })).error).toContain("letters, numbers and dashes");
    expect((await p.add({ name: "  " })).error).toContain("needs a name");
    expect((await p.add({ place: "gone#1" })).error).toContain("changed meanwhile");
  });
  it("goes before a page whose address would take it", async () => {
    const p = app({ ...pages, "src/App.tsx": routes('        <Route path="/" element={<Home />} />\n        <Route path="/:shop" element={<Pricing />} />') });
    expect((await p.add()).error).toBeUndefined();
    const code = p.read("src/App.tsx");
    expect(code.indexOf('path="/about"')).toBeLessThan(code.indexOf('path="/:shop"'));
  });
  it("goes before `/` where that takes every address", async () => {
    const p = app({ ...pages, "src/App.tsx": routes('        <Route path="/pricing" component={Pricing} />\n        <Route path="/" component={Home} />').replace(/Routes\b/g, "Switch") });
    expect((await p.add()).error).toBeUndefined();
    expect(p.read("src/App.tsx")).toContain('<Route path="/pricing" component={Pricing} />\n        <Route path="/about" component={About} />\n        <Route path="/" component={Home} />');
  });
  it("stays behind the login when that's where it's put", async () => {
    const p = app({ ...pages, "src/Private.tsx": 'import type { ReactNode } from "react";\nexport function Private({ children }: { children: ReactNode }) {\n  return <>{children}</>;\n}\n', "src/pages/Bills.tsx": view("Bills"), "src/App.tsx": routes('        <Route path="/" element={<Home />} />\n        <Route path="/pricing" element={<Pricing />} />\n        <Route path="/bills" element={<Private><Bills /></Private>} />', 'import { Private } from "./Private";\nimport Bills from "./pages/Bills";') });
    const { places } = await p.list();
    expect(places.map((x) => x.inside)).toEqual([[], ["Private"]]);
    const done = await p.add({ place: places[1].id });
    expect(done.note).toContain("shown inside Private");
    expect(p.read("src/App.tsx")).toContain('<Route path="/about" element={<Private><About /></Private>} />');
    expect((await p.add({ name: "Team", address: "/team" })).error).toBeUndefined();
    expect(p.read("src/App.tsx")).toContain('<Route path="/team" element={<Team />} />');
  });
  it("is loaded when it's opened, like the others", async () => {
    const lazy = 'import { lazy } from "react";\nimport { Routes, Route } from "react-router-dom";\nconst Home = lazy(() => import("./views/home-page"));\nconst Tasks = lazy(() => import("./views/tasks-page").then((m) => ({ default: m.TasksPage })));\nconst Notes = lazy(() => import("./views/notes-page").then((m) => ({ default: m.NotesPage })));\n';
    const p = app({ "src/router.d.ts": ROUTER, "src/views/home-page.tsx": view("HomePage"), "src/views/tasks-page.tsx": view("TasksPage", "a", "export "), "src/views/notes-page.tsx": view("NotesPage", "a", "export "), "src/App.tsx": `${lazy}export default function App() {\n  return (\n    <Routes>\n      <Route path="/" element={<Home />} />\n      <Route path="/tasks" element={<Tasks />} />\n      <Route path="/notes" element={<Notes />} />\n    </Routes>\n  );\n}\n` });
    expect((await p.add()).error).toBeUndefined();
    expect(p.read("src/App.tsx")).toMatch(/const About = lazy\(\(\) => import\("\.\/views\/about(?:-page)?"\)\.then\(\(m\) => \(\{ default: m\.About \}\)\)\);/);
    expect(p.read("src/App.tsx")).toContain('<Route path="/about" element={<About />} />');
  });
  it("joins a list of routes, without the data and id of its neighbour", async () => {
    const list = `import { createBrowserRouter, type RouteObject } from "react-router-dom";\nimport Home from './pages/Home';\nimport Pricing from './pages/Pricing';\nimport Layout from './Layout';\n\nconst routes: RouteObject[] = [\n  {\n    path: '/',\n    element: <Layout />,\n    children: [\n      { index: true, element: <Home /> },\n      {\n        path: 'pricing',\n        id: 'pricing',\n        loader: () => fetch('/api/prices'),\n        element: <Pricing />,\n        handle: { title: 'Pricing' },\n      },\n      { path: '*', element: <p>Lost</p> },\n    ],\n  },\n];\nexport const router = createBrowserRouter(routes);\n`;
    const p = app({ ...pages, "src/router.tsx": list });
    expect((await p.add()).error).toBeUndefined();
    expect(p.read("src/router.tsx")).toContain("      {\n        path: 'about',\n        element: <About />,\n      },\n      { path: '*'");
    expect(p.read("src/router.tsx")).toContain("import About from './pages/About';");
  });
  it("is loaded by the route itself where that's the way", async () => {
    const p = app({ "src/router.d.ts": ROUTER, "src/pages/home/home-page.tsx": view("HomePage", "a", "export "), "src/router.tsx": 'import { createBrowserRouter } from "react-router-dom";\nexport const router = createBrowserRouter([\n  {\n    path: "home",\n    async lazy() {\n      const { HomePage } = await import("./pages/home/home-page");\n      return { element: <HomePage /> };\n    },\n  },\n]);\n' });
    expect((await p.add()).error).toBeUndefined();
    expect(p.read("src/router.tsx")).toMatch(/const \{ AboutPage \} = await import\("\.\/pages\/(?:about|home)\/about-page"\);\n\s+return \{ element: <AboutPage \/> \};/);
  });
  it("gets a file of its own where routes are files", async () => {
    const route = (id: string, name: string) => `import { createFileRoute } from '@/router'\n\nexport const Route = createFileRoute('${id}')({\n  component: ${name},\n})\n\n${view(name, `<h1>${name}</h1>`, "")}`;
    const p = app({ "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", strict: true, skipLibCheck: true, module: "esnext", moduleResolution: "bundler", target: "es2022", paths: { "@/*": ["./src/*"] } }, include: ["src"] }), "src/router.ts": 'export function createFileRoute<T extends "/" | "/_app/bills" | "/_app">(id: T): (o: { component: () => unknown }) => unknown {\n  return () => id;\n}\n', "src/routes/index.tsx": route("/", "Home"), "src/routes/_app.tsx": route("/_app", "Shell"), "src/routes/_app/bills.tsx": route("/_app/bills", "Bills") });
    const { places, pages } = await p.list();
    expect(pages.map((x) => x.address)).toEqual(["/", "/bills"]);
    const place = places.find((x) => x.inside.includes("Shell"))!;
    expect((await p.add({ place: place.id })).error).toBeUndefined();
    expect(p.read("src/routes/_app/about.tsx")).toMatch(/^import \{ createFileRoute \} from '@\/router'\n\nexport const Route = createFileRoute\('\/_app\/about'\)\(\{\n  component: About,\n\}\)\n\nfunction About\(\)/);
    expect((await p.add({ place: place.id, name: "More", address: "/more", start: "copy", copy: "/bills" })).error).toBeUndefined();
    expect(p.read("src/routes/_app/more.tsx")).toContain("createFileRoute('/_app/more')({\n  component: More,");
  });
  it("can start as a copy, with what the page brings in found from its new place", async () => {
    const p = app({ ...pages, "src/pages/shop/Shop.tsx": 'import { price } from "./price";\nimport Layout from "../../Layout";\n\nexport function Shop() {\n  const Shop = "x";\n  return <div title={Shop}>{price}<Layout /></div>;\n}\n'.replace('  const Shop = "x";\n', "").replace("{Shop}", '"Shop"'), "src/pages/shop/price.ts": "export const price = 3;\n", "src/App.tsx": routes(`${FLAT}\n        <Route path="/shop" element={<Shop />} />`, 'import { Shop } from "./pages/shop/Shop";') });
    expect((await p.add({ start: "copy", copy: "/shop" })).error).toBeUndefined();
    const code = p.read("src/pages/About.tsx");
    expect(code).toContain('import { price } from "./shop/price";\nimport Layout from "../Layout";');
    expect(code).toContain("function About()");
    expect(code).toContain('title="Shop"');
    expect(code).toContain("export default About;");
  });
  it("copies a page that asks a server for something, as that page does already", async () => {
    const p = app({ ...pages, "src/pages/Pricing.tsx": 'export default function Pricing() {\n  return <button type="button" onClick={() => void fetch("/api")}>Load</button>;\n}\n', "src/App.tsx": routes(FLAT) });
    expect((await p.add({ start: "copy", copy: "/pricing" })).error).toBeUndefined();
    expect(p.read("src/pages/About.tsx")).toContain('fetch("/api")');
  });
  it("takes another name when the first is in use", async () => {
    const p = app({ ...pages, "src/pages/About.tsx": view("About"), "src/App.tsx": routes(FLAT) });
    expect((await p.add()).error).toBeUndefined();
    expect(p.read("src/App.tsx")).toContain('<Route path="/about" element={<AboutPage />} />');
    expect(p.read("src/pages/About.tsx")).toBe(view("About"));
  });
  it("adds its link to a list of links, with words and address of its own", async () => {
    const nav = 'const links = [\n  { id: 1, icon: "home", label: "Home", to: "/", about: "Start here" },\n  { id: 2, icon: "tag", label: "Pricing", to: "/pricing", about: "What it costs" },\n];\nexport const Nav = () => <nav>{links.map((l) => <a key={l.id} href={l.to} title={l.about}>{l.icon}{l.label}</a>)}</nav>;\n';
    const p = app({ ...pages, "src/Layout.tsx": view("Layout"), "src/Nav.tsx": nav, "src/App.tsx": routes(FLAT) });
    const { menus } = await p.list();
    expect(menus).toMatchObject([{ name: "links", links: ["Home", "Pricing"] }]);
    const done = await p.add({ name: 'Q & "A"', address: "/qa", menu: menus[0].id });
    expect(done.note).toContain("icon of “Pricing”");
    expect(p.read("src/Nav.tsx")).toContain('to: "/pricing", about: "What it costs" },\n  { id: 3, icon: "tag", label: "Q & \\"A\\"", to: "/qa"');
  });
  it("still adds the page when its link wouldn't pass", async () => {
    const nav = 'type Known = "/" | "/pricing";\nconst links: { label: string; to: Known }[] = [\n  { label: "Home", to: "/" },\n  { label: "Pricing", to: "/pricing" },\n];\nexport const Nav = () => <nav>{links.map((l) => <a key={l.to} href={l.to}>{l.label}</a>)}</nav>;\n';
    const p = app({ ...pages, "src/Layout.tsx": view("Layout"), "src/Nav.tsx": nav, "src/App.tsx": routes(FLAT) });
    const done = await p.add({ menu: (await p.list()).menus[0].id });
    expect(done).toMatchObject({ note: expect.stringContaining("couldn't be added") });
    expect(p.read("src/Nav.tsx")).toBe(nav);
    expect(p.there("src/pages/About.tsx")).toBe(true);
  });
});
