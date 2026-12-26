import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dataText, draftDataText, pagesText, requestHint, usedText, wayFindings, waysFor } from "../src/compose/data";
import { leadsTo, projectPages, sharedWays, typeText } from "../src/graph/ways";
import { createApplyService, suggestCodeChange } from "../src/index";

const APP: Record<string, string> = {
  "package.json": JSON.stringify({ dependencies: { react: "19", "acme-state": "1", "acme-http": "1", "acme-router": "1" } }),
  "src/state/notes.ts": `import { create } from "acme-state";
export type Note = { id: string; unread: boolean };
interface NotesState { notes: Note[]; addNote: (note: Note) => void; draft: string }
export const useNotesStore = create<NotesState>()((set) => ({ notes: [], addNote: () => set({}), draft: "" }));`,
  "src/state/session.tsx": `import { createContext, useContext } from "react";
type Session = { user: string; signOut(): void };
const Ctx = createContext<Session | null>(null);
export function useSession() { return useContext(Ctx)!; }`,
  "src/api/http.ts": `import http from "acme-http";\nexport const get = (url: string) => http.get(url);`,
  "src/api/orders.ts": `import { get } from "./http";\nexport async function loadOrders(shop: string) { return fetch("/orders/" + shop); }\nexport const other = get;`,
  "src/api/users.ts": `import { get } from "./http";\nexport const users = () => get("/u");`,
  "src/api/tags.ts": `import { get } from "./http";\nexport const tags = () => get("/t");`,
  "src/Home.tsx": `import { Link } from "acme-router";
import { useNotesStore } from "./state/notes";
import { useSession } from "./state/session";
import { loadOrders } from "./api/orders";
export function Home() {
  const notes = useNotesStore((s) => s.notes);
  const { user } = useSession();
  return <main onClick={() => loadOrders("a")}>{user}{notes.length}<Link to="/notes">Notes</Link><Link to="/notes/7">One</Link></main>;
}`,
  "src/Side.tsx": `import { Link } from "acme-router";
import { useNotesStore } from "./state/notes";
import { useSession } from "./state/session";
export function Side() {
  const { notes, addNote } = useNotesStore();
  const session = useSession();
  return <nav onClick={() => { addNote(notes[0]); session.signOut(); }}><Link to="/settings/look?tab=1">Look</Link></nav>;
}`,
  "src/App.tsx": `import { Route, Routes } from "acme-router";
import { Home } from "./Home";
export default function App() {
  return <Routes><Route path="/" element={<Home />} /><Route path="/notes" element={<Home />} /><Route path="/notes/:id" element={<Home />} />
    <Route path="settings" element={<Home />}><Route path="look" element={<Home />} /></Route><Route path="*" element={<Home />} /></Routes>;
}`,
};
let root: string;
const write = (file: string, code: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), code);
};
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-ways-")));
  for (const [file, code] of Object.entries(APP)) write(file, code);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("what a project's files share", () => {
  it("is read with what it gives, most used first, whatever library it's made with", () => {
    const [notes, session] = ["useNotesStore", "useSession"].map((n) => sharedWays(root).find((w) => w.name === n)!);
    expect(notes).toMatchObject({ files: 2, alone: true, file: "src/state/notes.ts" });
    expect(notes.fields.map((f) => f.text)).toEqual(["notes: Note[]", "addNote: (note: Note) => void", "draft: string"]);
    // It needs its provider.
    expect(session).toMatchObject({ files: 2, alone: false });
    expect(session.fields.map((f) => f.name).sort()).toEqual(["signOut", "user"]);
  });
  it("keeps up with a file that changes", () => {
    sharedWays(root);
    write("src/state/notes.ts", APP["src/state/notes.ts"].replace("draft: string", "pinned: Note[]"));
    expect(sharedWays(root).find((w) => w.name === "useNotesStore")!.fields.map((f) => f.name)).toContain("pinned");
  });
  it("is offered when the request is about it, by its name or by what it gives", () => {
    expect(waysFor(root, "show the number of unread notes").map((w) => w.name)).toEqual(["useNotesStore"]);
    expect(waysFor(root, "greet the user").map((w) => w.name)).toEqual(["useSession"]);
    expect(waysFor(root, "make the title bigger")).toEqual([]);
    const text = dataText(root, "src/pages/New.tsx", "show the number of unread notes");
    expect(text).toContain('import { useNotesStore } from "../state/notes";');
    expect(text).toContain("used in this project as: const { notes, addNote } = useNotesStore();");
  });
  it("is left out where there's nothing", () => {
    for (const f of ["src/Home.tsx", "src/Side.tsx"]) fs.rmSync(path.join(root, f));
    expect(dataText(root, "src/App.tsx", "show the notes")).toBe("");
  });
});

describe("what the data looks like", () => {
  it("is said for the types of the project, also those written elsewhere or on a state", () => {
    const text = dataText(root, "src/New.tsx", "show the number of unread notes");
    expect(text).toContain("types: Note = { id: string; unread: boolean }");
    write("src/types.ts", "export interface Order {\n  id: string; // the number\n  cents: number;\n}");
    write("src/state/orders.ts", `import { useState } from "react";\nimport type { Order } from "../types";\nexport function useOrders() { const [orders] = useState<Order[]>([]); return { orders }; }`);
    for (const n of ["A", "B"]) write(`src/${n}.tsx`, `import { useOrders } from "./state/orders";\nexport function ${n}() { const { orders } = useOrders(); return <p>{orders.length}</p>; }`);
    const orders = dataText(root, "src/New.tsx", "list the orders");
    expect(orders).toContain("gives: orders: Order[]");
    expect(orders).toContain("Order = { id: string; cents: number; }");
  });
  it("is left out when two types have the name", () => {
    write("src/x.ts", "export type Other = { a: string };");
    write("src/y.ts", "export type Other = { b: string };");
    expect(typeText(root, "Other", "src/z.ts")).toBeUndefined();
    expect(typeText(root, "Other", "src/y.ts")).toBe("{ b: string }");
  });
  it("comes back in full with a type error", () => {
    expect(usedText(root, "src/New.tsx", 'const s = useSession(); s.name', "greet")).toMatch(/useSession\(\)[\s\S]*user: string/);
    expect(usedText(root, "src/New.tsx", "const a = 1", "greet")).toBe("");
  });
});

describe("a new component", () => {
  it("stays on its own unless the request asks for the app's data", () => {
    expect(draftDataText(root, "src/New.tsx", "a list of notes with a search field")).toBe("");
    expect(draftDataText(root, "src/New.tsx", "a list of my app's notes")).toContain("Read and change it here");
  });
  it("takes what needs a provider as props", () => {
    const text = draftDataText(root, "src/New.tsx", "a greeting for the current user from the app's session");
    expect(text).toContain("optional props");
    expect(text).toContain("useSession");
  });
});

describe("pages", () => {
  it("are read with the ones inside others", () => {
    expect(projectPages(root)).toMatchObject({ paths: ["/", "/notes", "/notes/:id", "/settings", "/settings/look"], sure: true, link: { tag: "Link", prop: "to", from: "acme-router" } });
    expect(pagesText(root, "add a link to the settings page")).toContain("Pages of this app: /settings");
    expect(pagesText(root, "make it blue")).toBe("");
  });
  it.each([["/notes/12", true], ["/notes/", true], ["/notes?x=1", true], ["/note", false], ["/notes/1/2", false]])("%s leads somewhere: %s", (to, is) =>
    expect(leadsTo(["/notes", "/notes/:id"], to)).toBe(is));
  it("a part that's free to be anything or left out counts", () => {
    expect(leadsTo(["/docs/*"], "/docs/a/b")).toBe(true);
    expect(leadsTo(["/shop/:kind?"], "/shop")).toBe(true);
  });
});

describe("what a change got wrong", () => {
  const side = APP["src/Side.tsx"];
  const find = (after: string, more = {}) => wayFindings(root, { file: "src/Side.tsx", before: side, after, request: "add a link", ...more });
  const link = (to: string) => side.replace("</nav>", `<Link to="${to}">X</Link></nav>`);
  it("a link to no page, with the pages close to it", () => {
    expect(find(link("/settings/looks"))).toEqual(['Line 7 links to "/settings/looks", and this app has no such page. Close to it: /settings, /settings/look.']);
    for (const fine of ["/notes/3", "/manual.pdf", "https://a.b/c"]) expect(find(link(fine))).toEqual([]);
    expect(find(link("/help"), { request: "link to /help" })).toEqual([]);
    expect(find(link("/help"), { links: false })).toEqual([]);
  });
  it("nothing about links while a page's address isn't written out", () => {
    write("src/More.tsx", `import { Route } from "acme-router";\nexport const More = () => <Route path={HELP} element={<p />} />;`);
    expect(find(link("/help"))).toEqual([]);
  });
  it("a package the project keeps behind its own file", () => {
    const [found] = find(`import http from "acme-http";\n${side}`);
    expect(found).toContain('only inside src/api/http.ts, and 3 files go through it (it offers get). Use that file instead (from "./api/http")');
    expect(find(`import { other } from "acme-http";\n${side}`)).toEqual([]);
  });
  it("a blocked request is told what loads the data here", () => {
    expect(requestHint(root, "src/Side.tsx", "load the orders")).toContain('loadOrders(shop: string) — import { loadOrders } from "./api/orders";');
  });
});

it("a change hears once about a wrong link, and in the same words about a blocked request", async () => {
  const side = APP["src/Side.tsx"];
  const edit = (replace: string) => ({ summary: "s", edits: [{ search: "</nav>", replace: `${replace}</nav>` }] });
  const answers: unknown[] = [
    edit(`<button type="button" onClick={() => fetch("/orders")}>Orders</button>`),
    edit(`<Link to="/setings">S</Link>`), { verdict: "approve", issues: [] },
    edit(`<Link to="/settings">S</Link>`), { verdict: "approve", issues: [] },
  ];
  const mock = vi.fn(async (_: string, _init: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answers.shift()) } }] })));
  vi.stubGlobal("fetch", mock);
  const result = await suggestCodeChange(root, { request: "add a link to the orders of the settings", file: "src/Side.tsx", line: 7, column: 10 }, { apiKey: "k", model: "m" }, createApplyService(root));
  const sent = (call: number) => JSON.parse(String(mock.mock.calls[call][1].body)).messages.at(-1).content as string;
  expect(sent(0)).toContain("Pages of this app:");
  expect(sent(1)).toContain("loadOrders");
  expect(sent(3)).toContain('links to "/setings"');
  // The reviewer gets the pages too.
  expect(JSON.parse(String(mock.mock.calls[2][1].body)).messages[1].content).toContain("Pages of this app:");
  expect(result).toMatchObject({ ok: true, attempts: 3 });
  expect(side).not.toContain("setings");
});
