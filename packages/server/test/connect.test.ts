import { describe, expect, it } from "vitest";
import type { ComposeEnd, DataChange, FormChange, PartData, PartForm } from "@point-edit/core";
import { createEditor } from "../src/editor.js";
import { page, project } from "./project.js";

/** Lists, texts and forms joined to what the app has, the way the canvas asks for it. */

function app(files: Record<string, string>) {
  const p = project(files);
  const editor = createEditor({ root: p.root, apply: p.apply, compose: p.compose });
  const look = async <A extends "data" | "form">(action: A, target: ComposeEnd): Promise<A extends "data" ? PartData : PartForm> => {
    const r = await editor.handle({ action, target });
    if (!r.ok) throw new Error(r.error);
    return r as never;
  };
  const run = async (request: Parameters<typeof p.compose.handle>[0]) => {
    const r = await p.compose.handle(request);
    if (!r.ok) return { error: r.error };
    if (r.action !== "plan") throw new Error(r.action);
    const done = p.apply.write(r.planId);
    if ("error" in done) throw new Error(done.error);
    return { note: r.note };
  };
  return {
    ...p,
    data: (target: ComposeEnd) => look("data", target),
    form: (target: ComposeEnd) => look("form", target),
    /** `fields` by what a slot is called; the server knows them by place. */
    connect: async (target: ComposeEnd, change: Partial<DataChange> & { source: string }) => {
      const now = await look("data", target);
      const slots = change.list === undefined ? now.slots : (now.item?.slots ?? []);
      const fields = Object.fromEntries(Object.entries(change.fields ?? {}).map(([k, v]) => [slots.find((s) => s.name === k)?.id ?? k, v]));
      return run({ action: "data", target, change: { views: [], ...change, fields } });
    },
    send: (target: ComposeEnd, change: FormChange) => run({ action: "form", target, change }),
  };
}
const flat = (s: string) => s.replace(/\s+/g, " ");

const TYPES = 'export type Product = { id: string; name: string; price: number; image: string | null; maker?: { title: string }; tags: string[] };\n';
const API = `import type { Product } from "./types";\nexport async function getProducts(): Promise<Product[]> {\n  const r = await fetch("/api/products");\n  return r.json();\n}\nexport async function getByShop(shop: string): Promise<{ items: Product[]; next?: string }> {\n  const r = await fetch("/api/" + shop);\n  return r.json();\n}\n`;
const HOOK = 'import type { Product } from "./types";\nexport function useProducts(): { data?: Product[]; isLoading: boolean; error: Error | null } {\n  return { data: undefined, isLoading: true, error: null };\n}\n';
const CARDS = '<ul className="grid">\n        <li className="card">\n          <h3>Lamp</h3>\n          <img src="/a.png" alt="A lamp" />\n          <b>12</b>\n        </li>\n        <li className="card">\n          <h3>Chair</h3>\n          <img src="/b.png" alt="A chair" />\n          <b>40</b>\n        </li>\n      </ul>';
const base = { "src/types.ts": TYPES, "src/api.ts": API, "src/useProducts.ts": HOOK };

describe("what could fill a part", () => {
  it("finds hooks, requests and values, with a first guess", async () => {
    const p = app({ ...base, "src/plans.ts": 'export const PLANS = [{ id: 1, title: "Free" }];\nexport const add = (a: number) => a;\n', "src/A.tsx": page(CARDS) });
    const r = await p.data(p.at("<ul"));
    expect(r.item).toMatchObject({ name: "li", count: 2 });
    expect(r.item!.slots.map((s) => [s.name, s.sample])).toEqual([["title", "Lamp"], ["src", "/a.png"], ["alt", "A lamp"], ["text", "12"]]);
    const by = Object.fromEntries(r.sources.map((s) => [s.name, s]));
    expect(Object.keys(by).sort()).toEqual(["PLANS", "getByShop", "getProducts", "items", "useProducts"].sort());
    expect(by.useProducts).toMatchObject({ kind: "hook", views: ["loading", "error", "empty"], lists: [{ path: "data", fits: { "1": "name", "2": "image" } }] });
    expect(by.useProducts.lists[0].fields.map((f) => f.path)).toEqual(["id", "name", "price", "image", "maker.title"]);
    expect(by.getByShop).toMatchObject({ needs: { name: "shop", kind: "text" }, lists: [{ path: "items" }] });
    expect(by.PLANS).toMatchObject({ kind: "value", views: ["empty"] });
  });
  it("still finds the rest beside a type that goes round for ever", async () => {
    const p = app({ ...base, "src/theme.ts": "type Mix = { mix: (by: Mix, then: (m: Mix) => Mix) => Mix; of: Mix[]; with: (x: { m: Mix }) => (y: Mix) => Mix };\nexport function useTheme(): Mix {\n  return null as never;\n}\n", "src/A.tsx": page(CARDS) });
    expect((await p.data(p.at("<ul"))).sources.map((s) => s.name)).toEqual(expect.arrayContaining(["useProducts", "getProducts"]));
  });
  it("says why one can't be used", async () => {
    const p = app({ "src/api.ts": "export async function find(a: string, b: string): Promise<{ id: string }[]> { return [{ id: a + b }]; }\nexport async function by(q: { a: string }): Promise<{ id: string }[]> { return [{ id: q.a }]; }\nexport async function raw() { return (await fetch('/x')).json(); }\n", "src/A.tsx": page(CARDS) });
    const r = await p.data(p.at("<ul"));
    expect(r.sources.find((s) => s.name === "find")!.why).toContain("2 things (a, b)");
    expect(r.sources.find((s) => s.name === "by")!.why).toContain("given q");
    expect(r.sources.find((s) => s.name === "raw")).toBeUndefined();
  });
});

describe("filling a list", () => {
  it("shows an item per thing a hook gives, with the views around it", async () => {
    const p = app({ ...base, "src/A.tsx": page(CARDS) });
    const r = await p.connect(p.at("<ul"), { source: "src/useProducts.ts#useProducts", list: "data", fields: { title: "name", src: "image", alt: "name", text: "price" }, views: ["loading", "error", "empty"] });
    expect(r).toEqual({ note: expect.stringContaining("2 samples are replaced") });
    const code = p.read();
    expect(code).toContain('import { useProducts } from "./useProducts";');
    expect(code).toContain("const { data: products, isLoading, error } = useProducts();");
    expect(flat(code)).toContain('{isLoading && <li role="status">Loading…</li>} {!!error && <li role="alert">');
    expect(flat(code)).toContain("{products?.length === 0 && <li>There's nothing here yet.</li>}");
    expect(flat(code)).toContain('{products?.map((product) => ( <li key={product.id} className="card"> <h3>{product.name}</h3> <img src={product.image ?? undefined} alt={product.name} /> <b>{product.price}</b> </li> ))}');
    expect(code).not.toContain("Chair");
  });
  it("shows the first few, sorted, without changing the list itself", async () => {
    const p = app({ ...base, "src/A.tsx": page(CARDS) });
    await p.connect(p.at("<ul"), { source: "src/useProducts.ts#useProducts", list: "data", fields: { title: "name" }, first: 3, sort: { by: "price", down: true } });
    expect(p.read()).toContain("{[...(products ?? [])].sort((a, b) => b.price - a.price).slice(0, 3).map((product) => (");
    const q = app({ ...base, "src/A.tsx": page(CARDS) });
    await q.connect(q.at("<ul"), { source: "src/useProducts.ts#useProducts", list: "data", fields: { title: "name" }, sort: { by: "maker.title" } });
    expect(q.read()).toContain('(a.maker?.title ?? "").localeCompare((b.maker?.title ?? ""))');
  });
  it("loads with a request function: late answers are left out, and it's asked once", async () => {
    const p = app({ ...base, "src/A.tsx": page(CARDS) });
    expect(await p.connect(p.at("<ul"), { source: "src/api.ts#getProducts", list: "", fields: { title: "name" }, views: ["loading", "error", "empty"] })).not.toHaveProperty("error");
    const code = p.read();
    expect(code).toContain("useState<Awaited<ReturnType<typeof getProducts>> | null>(null)");
    expect(flat(code)).toContain("return () => { current = false; }; }, []);");
    expect(code).toContain("{!products && !productsFailed && <li");
    expect(code).toContain("{productsFailed && <li");
  });
  it("gives a request what it needs, and asks again when that changes", async () => {
    const p = app({ ...base, "src/A.tsx": `export default function A({ shop, item }: { shop: string; item: { a: string } }) {\n  return (\n    <main title={item.a}>\n      ${CARDS}\n    </main>\n  );\n}\n` });
    const at = () => p.at("<ul");
    expect((await p.data(at())).values).toEqual([{ name: "shop", kind: "text" }]);
    expect(await p.connect(at(), { source: "src/api.ts#getByShop", list: "items", fields: { title: "name" } })).toEqual({ error: "Say what to give it as shop." });
    expect(await p.connect(at(), { source: "src/api.ts#getByShop", give: { value: 3 }, list: "items", fields: { title: "name" } })).toEqual({ error: "shop can't be that." });
    expect(await p.connect(at(), { source: "src/api.ts#getByShop", give: { name: "item" }, list: "items", fields: { title: "name" } })).toHaveProperty("error");
    expect(await p.connect(at(), { source: "src/api.ts#getByShop", give: { name: "shop" }, list: "items", fields: { title: "name" } })).not.toHaveProperty("error");
    expect(p.read()).toContain("getByShop(shop).then(");
    expect(p.read()).toContain("}, [shop]);");
    expect(p.read()).toContain("{byShop?.items.map((item2) => (");
  });
  it("loads the way the app does elsewhere", async () => {
    const p = app({
      ...base,
      "src/loader.ts": "export function useLoad<T>(o: { key: string[]; load: () => Promise<T> }): { data?: T; isPending: boolean; isError: boolean } {\n  void o;\n  return { data: undefined, isPending: true, isError: false };\n}\n",
      "src/orders.ts": "export async function getOrders(): Promise<{ id: string }[]> { return []; }\n",
      "src/Orders.tsx": 'import { useLoad } from "./loader";\nimport { getOrders } from "./orders";\nexport function Orders() {\n  const { data } = useLoad({ key: ["orders"], load: getOrders });\n  return <p>{data?.length}</p>;\n}\n',
      "src/A.tsx": page(CARDS),
    });
    expect(await p.connect(p.at("<ul"), { source: "src/api.ts#getProducts", list: "", fields: { title: "name" }, views: ["loading", "error"] })).not.toHaveProperty("error");
    expect(p.read()).toContain('const { data: products, isPending, isError } = useLoad({ key: ["products"], load: getProducts });');
    expect(p.read()).toContain("{isError && <li");
    expect(p.read()).not.toContain("useEffect");
  });
  it("waits in a component that runs on the server", async () => {
    const p = app({ ...base, "package.json": '{"name":"x","dependencies":{"react":"19","next":"16"}}', "src/A.tsx": `export default async function A() {\n  return (\n    <main>\n      ${CARDS}\n    </main>\n  );\n}\n` });
    expect(await p.connect(p.at("<ul"), { source: "src/api.ts#getProducts", list: "", fields: { title: "name" }, views: ["empty"] })).not.toHaveProperty("error");
    expect(p.read()).toContain("const products = await getProducts();");
    expect(p.read()).not.toContain("use client");
    expect(p.read()).toContain("{products.length === 0 && <li");
    expect(await p.connect(p.at("<ul"), { source: "src/useProducts.ts#useProducts", fields: { title: "isLoading" } })).toHaveProperty("error");
  });
  it("puts other data in a list that's there, and takes the samples out", async () => {
    const p = app({ ...base, "src/A.tsx": 'const people = [{ title: "Ann", href: "/a" }];\n\nexport default function A() {\n  return (\n    <ul>\n      {people.map(({ title, href }) => <li key={title}><a href={href}>{title}</a></li>)}\n    </ul>\n  );\n}\n' });
    const r = await p.data(p.at("<ul"));
    expect(r.item).toMatchObject({ live: true, slots: [{ id: "href", needed: true }, { id: "title", needed: true }] });
    const use = { source: "src/useProducts.ts#useProducts", list: "data" };
    expect(await p.connect(p.at("<li"), { ...use, fields: { title: "name" } })).toEqual({ error: "Say what fills href: the list shows it now." });
    expect(await p.connect(p.at("<ul"), { ...use, fields: { title: "name", href: "id" } })).not.toHaveProperty("error");
    expect(p.read()).toContain("{products?.map((product) => <li key={product.id}><a href={product.id}>{product.name}</a></li>)}");
    expect(p.read()).not.toContain("people");
  });
  it("keeps a name that's only a word in a text, and puts the first import after use client", async () => {
    const p = app({ ...base, "src/A.tsx": `"use client";\nexport default function A() {\n  return (\n    <ul>\n      <li className="product">\n        <h3>A product</h3>\n      </li>\n    </ul>\n  );\n}\n` });
    expect(await p.connect(p.at("<ul"), { source: "src/useProducts.ts#useProducts", list: "data", fields: { title: "name" } })).not.toHaveProperty("error");
    expect(p.read()).toMatch(/^"use client";\n\nimport \{ useProducts \} from ".\/useProducts";\n\nexport default/);
    expect(p.read()).toContain(".map((product) => (");
  });
  it("counts items that have nothing to tell them apart", async () => {
    const p = app({ "src/names.ts": 'export const names = ["a", "b"];\n', "src/A.tsx": page("<p>One</p>\n      <p>Two</p>") });
    expect(await p.connect(p.at("<p>One"), { source: "src/names.ts#names", list: "", fields: { text: "" } })).not.toHaveProperty("error");
    expect(p.read()).toContain("{names.map((name, index) => (");
    expect(p.read()).toContain("<p key={index}>{name}</p>");
  });
  it("uses the call a component has already, and stores the way the app picks from them", async () => {
    const p = app({ ...base, "src/A.tsx": `import { useProducts } from "./useProducts";\nexport default function A() {\n  const { isLoading } = useProducts();\n  return (\n    <main aria-busy={isLoading}>\n      ${CARDS}\n    </main>\n  );\n}\n` });
    await p.connect(p.at("<ul"), { source: "src/useProducts.ts#useProducts", list: "data", fields: { title: "name" }, views: ["loading"] });
    expect(p.read()).toContain("const { isLoading, data: products } = useProducts();");
    const s = app({
      "src/store.ts": 'type S = { notes: { id: number; text: string }[]; add: (t: string) => void };\nconst state: S = { notes: [], add: () => {} };\nexport function useNotes(): S;\nexport function useNotes<T>(pick: (s: S) => T): T;\nexport function useNotes<T>(pick?: (s: S) => T) { return pick ? pick(state) : state; }\n',
      "src/B.tsx": 'import { useNotes } from "./store";\nexport const B = () => { const n = useNotes((s) => s.notes); return <i>{n.length}</i>; };\n',
      "src/A.tsx": page(CARDS),
    });
    expect(await s.connect(s.at("<ul"), { source: "src/store.ts#useNotes", list: "notes", fields: { title: "text" } })).not.toHaveProperty("error");
    expect(s.read()).toContain("const notes = useNotes((state) => state.notes);");
    expect(s.read()).toContain("{notes.map((note) => (");
  });
  it("refuses what can't be repeated, with nothing written", async () => {
    const p = app({ ...base, "src/A.tsx": 'export default function A() {\n  return <p>Hello</p>;\n}\n' });
    const before = p.read();
    expect((await p.connect(p.at("<p>"), { source: "src/useProducts.ts#useProducts", list: "data", fields: { title: "name" } })) as object).toHaveProperty("error");
    expect(p.read()).toBe(before);
    const q = app({ ...base, "src/A.tsx": page('<div><label htmlFor="a">A</label><input id="a" /></div>\n      <div><label htmlFor="b">B</label><input id="b" /></div>') });
    expect(await q.connect(q.at("<div><label htmlFor=\"a"), { source: "src/useProducts.ts#useProducts", list: "data", fields: { label: "name" } })).toHaveProperty("error");
  });
});

describe("filling one part", () => {
  it("shows single values, also ones that may be missing", async () => {
    const p = app({ "src/useMe.ts": "export function useMe(): { user: { name: string; photo?: string } | null; loading: boolean } { return { user: null, loading: true }; }\n", "src/A.tsx": page('<div>\n        <img src="/me.png" alt="" />\n        <h2>Ann</h2>\n      </div>') });
    const r = await p.data(p.at("<div>"));
    const me = r.sources.find((s) => s.name === "useMe")!;
    expect(r.slots.map((s) => s.name)).toEqual(["src", "alt", "title"]);
    expect(me.values.map((v) => v.path)).toContain("user.name");
        expect(await p.connect(p.at("<div>"), { source: me.id, fields: { title: "user.name", src: "user.photo" }, views: ["loading"] })).not.toHaveProperty("error");
    expect(p.read()).toContain("const { user, loading } = useMe();");
    expect(p.read()).toContain("<h2>{user?.name}</h2>");
    expect(p.read()).toContain("<img src={user?.photo}");
    expect(p.read()).toContain('{loading && <p role="status">Loading…</p>}');
  });
});

const SAVE = "export type Contact = { email: string; age?: number; agree: boolean; plan: \"free\" | \"pro\" };\nexport async function saveContact(c: Contact): Promise<{ ok: boolean }> {\n  return { ok: Boolean(c) };\n}\nexport async function join(email: string): Promise<void> {\n  void email;\n}\n";
const FORM = '<div className="box">\n        <label htmlFor="e">Work email</label>\n        <input id="e" />\n        <input type="number" placeholder="Age" />\n        <label><input type="checkbox" /> Agree</label>\n        <select aria-label="Plan"><option>free</option></select>\n        <button className="go">Send it</button>\n      </div>';

describe("forms", () => {
  it("says what fields there are, and what they could be sent to", async () => {
    const p = app({ "src/save.ts": SAVE, "src/A.tsx": page(FORM) });
    const r = await p.form(p.at("<div"));
    expect(r.made).toBe(true);
    expect(r.fields.map((f) => [f.label, f.name, f.type])).toEqual([["Work email", "workEmail", "text"], ["Age", "age", "number"], ["Agree", "agree", "checkbox"], ["Plan", "plan", "select"]]);
    expect(r.runs.find((x) => x.name === "saveContact")!.asks).toEqual([{ name: "email", kind: "text" }, { name: "age", kind: "number", optional: true }, { name: "agree", kind: "boolean" }, { name: "plan", kind: "choice" }]);
  });
  const names = ["email", "age", "agree", "plan"];
  const fields = names.map((name, index) => ({ index, name, rules: {} }));
  it("sends the fields as what the function asks for, once at a time", async () => {
    const p = app({ "src/save.ts": SAVE, "src/A.tsx": page(FORM) });
    const change: FormChange = { fields: fields.map((f) => (f.index ? f : { ...f, rules: { required: true, email: true, maxLength: 80, message: "Use your work email" } })), submit: { run: "src/save.ts#saveContact", done: "Thanks!", failed: "", after: { clear: true } } };
    expect(await p.send(p.at("<div"), change)).not.toHaveProperty("error");
    const code = flat(p.read());
    expect(code).toContain('<form className="box"');
    expect(code).toContain("</form>");
    expect(code).toContain('if (status === "sending") return;');
    expect(code).toContain('await saveContact({ email: String(data.get("email") ?? ""), age: data.get("age") ? Number(data.get("age")) : undefined, agree: data.has("agree"), plan: String(data.get("plan")) as "free" | "pro" });');
    expect(code).toContain('if (!answer.ok) throw new Error("saveContact said no");');
    expect(code).toContain('setStatus("sent"); form.reset(); } catch { setStatus("failed"); }');
    expect(code).toContain('type="submit" disabled={status === "sending"}');
    expect(code).toContain('{status === "failed" && <p role="alert">That didn\'t work. Try again.</p>}'.replace("'", "'"));
    expect(code).toContain('type="email"');
    expect(code).toContain('onInvalid={(event) => event.currentTarget.setCustomValidity("Use your work email")}');
    const now = await p.form(p.at("<form"));
    expect(now.fields[0].rules).toEqual({ required: true, email: true, maxLength: 80, message: "Use your work email" });
    expect(now.sends).toBeTruthy();
    // Rules can be changed and taken away again later.
    expect(await p.send(p.at("<form"), { fields: [{ index: 0, name: "email", rules: { email: true } }] })).not.toHaveProperty("error");
    expect((await p.form(p.at("<form"))).fields[0].rules).toEqual({ email: true });
    expect(await p.send(p.at("<form"), { fields: [], submit: { run: "src/save.ts#saveContact", done: "", failed: "" } })).toHaveProperty("error", expect.stringContaining("already"));
  });
  it("refuses names and rules that don't fit, with nothing written", async () => {
    const p = app({ "src/save.ts": SAVE, "src/A.tsx": page(FORM) });
    const before = p.read();
    const submit = { run: "src/save.ts#saveContact", done: "", failed: "" };
    const tried = async (change: FormChange) => ((await p.send(p.at("<div"), change)) as { error: string }).error;
    expect(await tried({ fields: fields.slice(0, 2), submit })).toContain("also needs agree, plan");
    expect(await tried({ fields: [...fields.slice(1), { index: 0, name: "mail", rules: {} }], submit })).toContain("doesn't take mail");
    expect(await tried({ fields: [fields[0], { ...fields[1], name: "email" }] })).toContain("Two fields");
    expect(await tried({ fields: [{ ...fields[0], rules: { minLength: 9, maxLength: 2 } }] })).toContain("longer than");
    expect(await tried({ fields: [{ ...fields[0], name: "a b" }] })).toContain("letters and numbers");
    expect(await tried({ fields, submit: { ...submit, run: "src/save.ts#join" } })).toContain("takes one thing");
    expect(await tried({ fields, submit: { ...submit, after: { go: "javascript:alert(1)" } } })).toContain("page of your app");
    expect(p.read()).toBe(before);
  });
  it("sends one value, and goes to a page", async () => {
    const p = app({ "src/save.ts": SAVE, "src/A.tsx": page('<form>\n        <input aria-label="Email" />\n      </form>') });
    expect(await p.send(p.at("<form"), { fields: [{ index: 0, name: "email", rules: {} }], submit: { run: "src/save.ts#join", done: "", failed: "No {luck}", after: { go: "/thanks" } } })).not.toHaveProperty("error");
    const code = flat(p.read());
    expect(code).toContain('await join(String(data.get("email") ?? "")); setStatus("idle"); window.location.assign("/thanks");');
    expect(code).toContain('<button type="submit" disabled={status === "sending"}> Send </button>');
    expect(code).toContain('<p role="alert">{"No {luck}"}</p>');
  });
  it("offers the function that can be waited for, also when what it takes is spread out", async () => {
    const lib = "type Run<A extends unknown[], R> = (...args: A) => R;\ntype Opts = { onDone?: (again: Opts) => void };\n";
    const p = app({
      "src/useSave.ts": `${lib}export function useSave(): { save: Run<[book: { title: string }, options?: Opts], void>; saveAsync: Run<[book: { title: string }, options?: Opts], Promise<void>>; reset: () => void } {\n  return { save: () => {}, saveAsync: async () => {}, reset: () => {} };\n}\n`,
      "src/api.ts": "export async function ping(): Promise<void> {\n  await fetch('/ping');\n}\n",
      "src/A.tsx": page('<form>\n        <input aria-label="Title" />\n        <button>Save</button>\n      </form>'),
    });
    expect((await p.form(p.at("<form"))).runs).toEqual([{ id: "src/useSave.ts#useSave.saveAsync", name: "saveAsync", file: "src/useSave.ts", asks: [{ name: "title", kind: "text" }] }]);
    expect(await p.send(p.at("<form"), { fields: [{ index: 0, name: "title", rules: {} }], submit: { run: "src/useSave.ts#useSave.saveAsync", done: "", failed: "" } })).not.toHaveProperty("error");
    expect(p.read("src/A.tsx")).toContain('await saveAsync({ title: String(data.get("title") ?? "") });');
  });
  it("leaves forms that code or a library runs alone", async () => {
    const p = app({ "src/A.tsx": page('<form>\n        <input {...reg("a")} />\n      </form>', 'const reg = (name: string) => ({ name });\n') });
    expect((await p.form(p.at("<form"))).fields[0].why).toContain("form library");
    expect(await p.send(p.at("<form"), { fields: [{ index: 0, name: "a", rules: { required: true } }] })).toHaveProperty("error");
    await expect(p.form(p.at("<main"))).rejects.toThrow();
  });
  it("says its own message for a field that sits in a component's box", async () => {
    const p = app({ "src/Text.tsx": 'import type { ComponentProps } from "react";\nexport function TextField({ name, required, ...box }: { name?: string; required?: boolean } & ComponentProps<"div">) {\n  return <div {...box}><input name={name} required={required} /></div>;\n}\n', "src/A.tsx": page('<form>\n        <TextField aria-label="Email" />\n      </form>', 'import { TextField } from "./Text";\n') });
    expect(await p.send(p.at("<form"), { fields: [{ index: 0, name: "email", rules: { required: true, message: "Your email" } }] })).not.toHaveProperty("error");
    expect(flat(p.read())).toContain('onInvalid={(event) => (event.target as HTMLInputElement).setCustomValidity("Your email")}');
    expect((await p.form(p.at("<form"))).fields[0].rules).toEqual({ required: true, message: "Your email" });
  });
  it("makes a library's button send it, the way its own type says", async () => {
    const p = app({ "src/save.ts": SAVE, "src/Button.tsx": 'export function Button({ children, kind = "button", disabled }: { children: string; kind?: "button" | "submit"; disabled?: boolean }) {\n  return <button type={kind} disabled={disabled}>{children}</button>;\n}\n', "src/A.tsx": page('<form>\n        <input aria-label="Email" />\n        <Button>Join</Button>\n      </form>', 'import { Button } from "./Button";\n') });
    expect(await p.send(p.at("<form"), { fields: [{ index: 0, name: "email", rules: {} }], submit: { run: "src/save.ts#join", done: "", failed: "" } })).not.toHaveProperty("error");
    expect(p.read()).toContain('<Button kind="submit" disabled={status === "sending"}>Join</Button>');
  });
});
