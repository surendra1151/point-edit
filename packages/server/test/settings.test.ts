import { describe, expect, it, vi } from "vitest";
import type { ComposeEnd, ListItem, PartEdit, Setting } from "@point-edit/core";
import { createEditor } from "../src/editor.js";
import { page, project } from "./project.js";

/** Settings of components, items of lists, repeating a part, and making components, the way the canvas asks for them. */

function app(files: Record<string, string> | string) {
  const p = project(typeof files === "string" ? { "src/A.tsx": page(files) } : files);
  const editor = createEditor({ root: p.root, apply: p.apply, compose: p.compose });
  const edit = async (target: ComposeEnd, what: PartEdit, more: { item?: ListItem; also?: ComposeEnd[]; owner?: ComposeEnd } = {}) => {
    const r = await editor.handle({ action: "part", target, edit: what, ...more });
    return r.ok ? (r as { applyId?: string; note?: string }) : { error: r.error };
  };
  const settings = async (target: ComposeEnd, item?: ListItem) => {
    const r = await editor.handle({ action: "settings", target, item });
    if (!r.ok || r.action !== "settings") throw new Error(r.ok ? r.action : r.error);
    return r;
  };
  const undo = (applyId: string) => editor.handle({ action: "undo", applyId });
  return { ...p, edit, settings, undo };
}
const flat = (code: string) => code.replace(/\s+/g, " ");
const by = (settings: Setting[], name: string) => settings.find((s) => s.name === name);

const BADGE = `type Props = { label: string; tone?: "good" | "bad" | "plain"; count?: number; loud?: boolean; onPick?: () => void; className?: string };
export default function Badge({ label, tone = "plain", count, loud = false }: Props) {
  return (
    <span data-loud={loud}>
      {label} {tone} {count}
      <b>Fixed words</b>
    </span>
  );
}
`;
const used = (nth = 0): Partial<Extract<ComposeEnd, { file: string }>> => ({ component: "Badge", usage: [{ file: "src/A.tsx", nth }] });
const badges = (body: string, head = "") => ({ "src/Badge.tsx": BADGE, "src/A.tsx": page(body, `import Badge from "./Badge";\n${head}`) });

// Each reads the types with the real compiler, several times: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe("settings of a component", () => {
  it("reads them from the types, with choices, defaults and what's set", async () => {
    const p = app(badges('<Badge label="Hi" count={open ? 1 : 2} />\n      <Badge label="Two" />'));
    const r = await p.settings(p.at("<span", used(), "src/Badge.tsx"));
    expect(r.of).toBe("Badge");
    expect(r.places).toBe(2);
    expect(by(r.settings, "label")).toMatchObject({ kind: "text", required: true, value: "Hi" });
    expect(by(r.settings, "tone")).toMatchObject({ kind: "choice", choices: ["good", "bad", "plain"], default: "plain" });
    expect(by(r.settings, "count")).toMatchObject({ kind: "code", code: "open ? 1 : 2" });
    expect(by(r.settings, "loud")).toMatchObject({ kind: "boolean", default: false });
    expect(by(r.settings, "onPick")).toBeUndefined();
    expect(by(r.settings, "className")).toBeUndefined();
  });
  it("sets, changes and takes away one, only where it's used, and undoes it", async () => {
    const p = app(badges('<Badge label="Hi" />\n      <Badge label="Two" />'));
    const was = p.read();
    const at = () => p.at("<span", used(1), "src/Badge.tsx");
    const first = await p.edit(at(), { do: "setting", name: "tone", value: "bad" });
    expect(p.read()).toContain('<Badge label="Hi" />\n      <Badge label="Two" tone="bad" />');
    await p.edit(at(), { do: "setting", name: "loud", value: true });
    await p.edit(at(), { do: "setting", name: "count", value: 3 });
    expect(p.read()).toContain('<Badge label="Two" tone="bad" loud count={3} />');
    await p.edit(at(), { do: "setting", name: "label", value: 'Say "hi"' });
    expect(p.read()).toContain('label={"Say \\"hi\\""}');
    for (const name of ["loud", "count"]) await p.edit(at(), { do: "setting", name, value: null });
    expect(p.read()).toContain('<Badge label={"Say \\"hi\\""} tone="bad" />');
    const p2 = app(badges('<Badge label="Hi" />\n      <Badge label="Two" />'));
    const r = await p2.edit(p2.at("<span", used(1), "src/Badge.tsx"), { do: "setting", name: "tone", value: "bad" });
    await p2.undo((r as { applyId: string }).applyId);
    expect(p2.read()).toBe(was);
    expect(first).toHaveProperty("applyId");
  });
  it("puts a new one on its own line when the others are", async () => {
    const p = app(badges('<Badge\n        label="Hi"\n        count={2}\n      />'));
    await p.edit(p.at("<Badge"), { do: "setting", name: "tone", value: "good" });
    expect(p.read()).toContain('count={2}\n        tone="good"\n      />');
  });
  it("refuses what the component doesn't take, and what code works out", async () => {
    const p = app(badges('<Badge label="Hi" count={open ? 1 : 2} />'));
    const was = p.read();
    const target = p.at("<Badge");
    const tell = async (name: string, value: string | number | null) => ((await p.edit(target, { do: "setting", name, value })) as { error: string }).error;
    expect(await tell("tone", "purple")).toMatch(/can only be "good", "bad", "plain"/);
    expect(await tell("count", 5)).toMatch(/worked out in code/);
    expect(await tell("label", null)).toMatch(/is needed/);
    expect(await tell("nope", "x")).toMatch(/no setting called nope/);
    expect(await tell("onPick", "x")).toMatch(/no setting called onPick/);
    expect(p.read()).toBe(was);
  });
  it("offers what a plain element is for, and not the rest of HTML", async () => {
    const p = app('<a href="/x">Go</a>');
    const r = await p.settings(p.at("<a"));
    expect(r.settings.map((s) => s.name)).toEqual(["href", "target", "title"]);
    expect(r.of).toBe("a");
  });
  it("reads a component without types from its own code", async () => {
    const p = app({ "src/Tag.jsx": 'export function Tag({ text, big = false }) {\n  return <i data-big={big}>{text}</i>;\n}\n', "src/A.jsx": 'import { Tag } from "./Tag";\nexport default function A() {\n  return (\n    <p>\n      <Tag text="a" />\n    </p>\n  );\n}\n' });
    const r = await p.settings(p.at("<Tag", {}, "src/A.jsx"));
    expect(by(r.settings, "text")).toMatchObject({ kind: "text", value: "a" });
    expect(by(r.settings, "big")).toMatchObject({ default: false });
  });
  it("sets one in every place, and leaves those worked out in code", async () => {
    const p = app({ ...badges('<Badge label="Hi" tone="bad" />\n      <Badge label="x" tone={open ? "good" : "bad"} />'), "src/B.tsx": 'import Badge from "./Badge";\nexport default function B() {\n  return <Badge label="B" />;\n}\n' });
    const r = await p.compose.handle({ action: "setting-everywhere", target: p.at("<Badge"), name: "tone", value: "good" });
    if (!r.ok || r.action !== "plan") throw new Error(JSON.stringify(r));
    expect(r.files).toHaveLength(2);
    expect(r.note).toMatch(/1 more place works it out in code/);
    p.write(r);
    expect(p.read()).toContain('<Badge label="Hi" tone="good" />');
    expect(p.read()).toContain('tone={open ? "good" : "bad"}');
    expect(p.read("src/B.tsx")).toContain('<Badge label="B" tone="good" />');
  });
});

describe("a text of its own in one place", () => {
  const change = async (p: ReturnType<typeof app>, find: string, from: string, nth = 1) => {
    const r = await p.compose.handle({ action: "text-here", target: p.at(find, { component: "Badge" }, "src/Badge.tsx"), owner: p.at("<span", used(nth), "src/Badge.tsx"), from, to: "Only here" });
    if (r.ok && r.action === "plan") p.write(r);
    return r;
  };
  it("becomes a setting that keeps its old words for the others", async () => {
    const p = app(badges('<Badge label="Hi" />\n      <Badge label="Two" />'));
    expect((await change(p, "<b>", "Fixed words")).ok).toBe(true);
    expect(p.read("src/Badge.tsx")).toContain('loud = false, text = "Fixed words" }: Props');
    expect(p.read("src/Badge.tsx")).toContain("className?: string; text?: string }");
    expect(p.read("src/Badge.tsx")).toContain("<b>{text}</b>");
    expect(p.read()).toContain('<Badge label="Hi" />\n      <Badge label="Two" text="Only here" />');
  });
  it.each([
    ["no props", "export default function Badge() {\n  return <span><b>Fixed words</b></span>;\n}\n", 'Badge({ text = "Fixed words" }: { text?: string })', "<b>{text}</b>"],
    ["props as one", "export default function Badge(props: { a?: string }) {\n  return <span title={props.a}><b>Fixed words</b></span>;\n}\n", "props: { a?: string; text?: string }", '<b>{props.text ?? "Fixed words"}</b>'],
    ["the rest passed on", 'export default function Badge({ ...rest }: React.ComponentProps<"i">) {\n  return <span><i {...rest} /><b>Fixed words</b></span>;\n}\n', '{ text = "Fixed words", ...rest }: React.ComponentProps<"i"> & { text?: string }', "<b>{text}</b>"],
    ["an interface", "interface P {\n  a?: string;\n}\nexport default function Badge({ a }: P) {\n  return <span title={a}><b>Fixed words</b></span>;\n}\n", "  a?: string;\n  text?: string;\n}", '{ a, text = "Fixed words" }: P'],
  ])("works with %s", async (_, badge, ...wanted) => {
    const p = app({ ...badges("<Badge />\n      <Badge />"), "src/Badge.tsx": badge });
    const r = await change(p, "<b>", "Fixed words");
    expect(r.ok ? "" : r.error).toBe("");
    for (const w of wanted) expect(p.read("src/Badge.tsx")).toContain(w);
    expect(p.read()).toContain('<Badge />\n      <Badge text="Only here" />');
  });
  it("says why when a list makes them all", async () => {
    const p = app(badges("{items.map((i) => <Badge key={i} label={i} />)}"));
    const r = await change(p, "<b>", "Fixed words", 0);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/list/) });
  });
});

const PLANS = `const plans = [
  // The small one
  { id: "free", name: "Free", price: 0, tone: "good" },
  { id: "team", name: "Team", price: 20, tone: "bad" }, // popular
  { id: "org", name: "Org", price: 50, tone: "bad" },
];
`;
const LIST = "<ul>\n        {plans.map((plan) => (\n          <li key={plan.id}>\n            <b>{plan.name}</b> {plan.price}\n          </li>\n        ))}\n      </ul>";
const listed = (body = LIST, data = PLANS) => app({ "src/A.tsx": page(body, data) });
type P = ReturnType<typeof app>;
const li = (p: P, index: number, key?: string, find = "<li"): ListItem => ({ at: p.at(find), index, key });
const order = (code: string) => [...code.matchAll(/id: "(\S+?)"/g)].map((m) => m[1]);

describe("items of a list", () => {
  it("reads and changes one item's values", async () => {
    const p = listed();
    const r = await p.settings(p.at("<li"), li(p, 1, "team"));
    expect(r.item).toMatchObject({ list: "plans", index: 1, count: 3 });
    expect(by(r.item!.fields, "tone")).toMatchObject({ kind: "text", value: "bad", choices: ["good", "bad"] });
    expect(by(r.item!.fields, "price")).toMatchObject({ kind: "number", value: 20 });
    await p.edit(p.at("<li"), { do: "field", name: "price", value: 25 }, { item: li(p, 1, "team") });
    expect(p.read()).toContain('name: "Team", price: 25');
    expect(await p.edit(p.at("<li"), { do: "field", name: "id", value: "org" }, { item: li(p, 1, "team") })).toMatchObject({ error: expect.stringMatching(/Another item has/) });
  });
  it("types over a text the data holds", async () => {
    const p = listed();
    await p.edit(p.at("<b>"), { do: "text", from: "Team", to: "Crew" }, { item: li(p, 1, "team") });
    expect(p.read()).toContain('{ id: "team", name: "Crew", price: 20');
  });
  it("adds, reorders and deletes items, with their comments and commas", async () => {
    const p = listed();
    await p.edit(p.at("<li"), { do: "duplicate" }, { item: li(p, 1, "team") });
    expect(order(p.read())).toEqual(["free", "team", "team-2", "org"]);
    await p.edit(p.at("<li"), { do: "step", by: 1 }, { item: li(p, 0, "free") });
    expect(order(p.read())).toEqual(["team", "free", "team-2", "org"]);
    expect(p.read()).toMatch(/\/\/ The small one\n {2}\{ id: "free"/);
    await p.edit(p.at("<li"), { do: "delete" }, { item: li(p, 3, "org") });
    await p.edit(p.at("<li"), { do: "delete" }, { item: li(p, 0, "team") });
    expect(order(p.read())).toEqual(["free", "team-2"]);
    expect(await p.edit(p.at("<li"), { do: "step", by: -1 }, { item: li(p, 0, "free") })).toMatchObject({ error: "It's the first of plans already." });
  });
  it("moves one over several others", async () => {
    const p = listed();
    await p.edit(p.at("<li"), { do: "step", by: -2 }, { item: li(p, 2, "org") });
    expect(order(p.read())).toEqual(["org", "free", "team"]);
    expect(p.read()).toMatch(/id: "org".*\n {2}\/\/ The small one\n/);
    await p.edit(p.at("<li"), { do: "step", by: 2 }, { item: li(p, 0, "org") });
    expect(p.read()).toContain(PLANS);
  });
  it("undoes a deleted item exactly", async () => {
    const p = listed();
    const was = p.read();
    const r = await p.edit(p.at("<li"), { do: "delete" }, { item: li(p, 1, "team") });
    expect(order(p.read())).toEqual(["free", "org"]);
    await p.undo((r as { applyId: string }).applyId);
    expect(p.read()).toBe(was);
  });
  it("goes by the key when the page shows them in another order", async () => {
    const p = listed(LIST.replace("plans.map", 'plans.filter((x) => x.id !== "free").reverse().map'));
    await p.edit(p.at("<li"), { do: "delete" }, { item: li(p, 0, "org") });
    expect(order(p.read()).slice(0, 2)).toEqual(["free", "team"]);
    expect(await p.edit(p.at("<li"), { do: "step", by: 1 }, { item: li(p, 0, "team") })).toMatchObject({ error: expect.stringMatching(/sorted or filtered/) });
  });
  it("doesn't guess when it can't tell which item it is", async () => {
    const p = listed(LIST.replace("plans.map((plan)", "plans.filter((x) => x.price).map((plan, i)").replace("key={plan.id}", "key={i}"));
    const was = p.read();
    expect(await p.edit(p.at("<li"), { do: "delete" }, { item: li(p, 0, "0") })).toMatchObject({ error: expect.stringMatching(/can't be told which item/) });
    expect(p.read()).toBe(was);
  });
  it("works on a plain list of words, on one line", async () => {
    const p = listed("<ul>{names.map((name) => <li key={name}>{name}</li>)}</ul>", 'const names = ["a", "b", "c"];\n');
    await p.edit(p.at("<li"), { do: "delete" }, { item: li(p, 2, "c") });
    expect(p.read()).toContain('["a", "b"]');
    await p.edit(p.at("<li"), { do: "duplicate" }, { item: li(p, 1, "b") });
    expect(p.read()).toContain('["a", "b", "b-2"]');
    await p.edit(p.at("<li"), { do: "delete" }, { item: li(p, 0, "a") });
    expect(p.read()).toContain('["b", "b-2"]');
  });
  it("changes data in a file of its own", async () => {
    const p = app({ "src/plans.ts": `export ${PLANS}`, "src/A.tsx": page(LIST, 'import { plans } from "./plans";\n') });
    const r = await p.edit(p.at("<b>"), { do: "text", from: "Team", to: "Crew" }, { item: li(p, 1, "team") });
    expect(r).toHaveProperty("applyId");
    expect(p.read("src/plans.ts")).toContain('name: "Crew"');
    await p.undo((r as { applyId: string }).applyId);
    expect(p.read("src/plans.ts")).toBe(`export ${PLANS}`);
  });
  it("finds the item a component shows", async () => {
    const p = app(badges("{list.map((b) => <Badge key={b.label} {...b} />)}", 'const list = [{ label: "One" }, { label: "Two" }];\n'));
    const at = p.at("<span", used(), "src/Badge.tsx");
    const r = await p.settings(at, { at, index: 1, key: "Two" });
    expect(r.item).toMatchObject({ list: "list", index: 1 });
    await p.edit(at, { do: "delete" }, { item: { at, index: 1, key: "Two" } });
    expect(p.read()).toContain('[{ label: "One" }]');
  });
  it.each([
    ["passed in", "items", "", /comes in as items/],
    ["kept in state", "rows", 'import { useState } from "react";\n', /kept in state/],
    ["fetched", "load()", "declare function load(): string[];\n", /worked out in code/],
    ["partly another list", "[...items, \"x\"]", "", /Part of the list comes from another/],
  ])("says where data comes from when it's %s", async (_, list, head, why) => {
    const body = `{${list}.map((i) => <li key={i}>{i}</li>)}`;
    let code = page(body, head);
    if (list === "rows") code = code.replace("  return (", '  const [rows] = useState(["a"]);\n  return (');
    const p = app({ "src/A.tsx": code });
    const r = await p.settings(p.at("<li"), li(p, 0, "a"));
    expect(r.why).toMatch(why);
    expect(await p.edit(p.at("<li"), { do: "delete" }, { item: li(p, 0, "a") })).toMatchObject({ error: expect.stringMatching(why) });
    expect(p.read()).toBe(code);
  });
  it("asks first how many items a list has, and changes nothing", async () => {
    const p = listed();
    const was = p.read();
    expect(await p.edit(p.at("<li"), { do: "delete", look: true }, { item: li(p, 0, "free") })).toMatchObject({ action: "look", list: { name: "plans", count: 3 } });
    expect(p.read()).toBe(was);
  });
});

describe("repeating a part", () => {
  it("makes a list of one, with its texts as data", async () => {
    const p = app('<article className="card">\n        <h2>Fast</h2>\n        <p>Very fast</p>\n      </article>');
    expect(await p.edit(p.at("<article"), { do: "repeat", count: 2 })).toHaveProperty("applyId");
    expect(p.read()).toContain('const items2 = [\n  { id: 1, title: "Fast", text: "Very fast" },\n  { id: 2, title: "Fast", text: "Very fast" },\n];\n\nexport default function A');
    expect(p.read()).toContain('{items2.map((item) => (\n        <article key={item.id} className="card">\n          <h2>{item.title}</h2>\n          <p>{item.text}</p>\n        </article>\n      ))}');
  });
  it("makes several alike the items of one list, and only what differs is data", async () => {
    const p = app(badges('<Badge label="One" tone="good" />\n      <Badge label="Two" tone="good" />\n      <hr />'));
    await p.edit(p.at("<Badge"), { do: "repeat" }, { also: [p.at('<Badge label="Two"')] });
    expect(p.read()).toContain('const badges = [\n  { id: 1, label: "One" },\n  { id: 2, label: "Two" },\n];');
    expect(flat(p.read())).toContain('{badges.map((badge) => ( <Badge key={badge.id} label={badge.label} tone="good" /> ))} <hr />');
  });
  it("gives every copy ids of its own", async () => {
    const p = app('<div>\n        <label htmlFor="mail">Mail</label>\n        <input id="mail" />\n      </div>');
    await p.edit(p.at("<div"), { do: "repeat", count: 2 });
    expect(p.read()).toContain('{ id: 2, htmlFor: "mail-2", label: "Mail", id2: "mail-2" }');
  });
  it("keeps the condition around it", async () => {
    const p = app("{open && <p>Hi</p>}");
    await p.edit(p.at("<p"), { do: "repeat", count: 2 });
    expect(flat(p.read())).toContain("{open && items2.map((item) => ( <p key={item.id}>{item.text}</p> ))}");
  });
  it.each([
    ["one of a list", "{items.map((i) => <li key={i}>{i}</li>)}", "<li", /one of a list already/],
    ["the outer element", "<p>a</p>", "<main", /outer element/],
    ["something held by a ref", "<p ref={() => {}}>a</p>", "<p", /ref/],
  ])("refuses %s", async (_, body, find, why) => {
    const p = app(body);
    const was = p.read();
    expect(await p.edit(p.at(find), { do: "repeat" })).toMatchObject({ error: expect.stringMatching(why) });
    expect(p.read()).toBe(was);
  });
  it("refuses parts that are built differently, or apart", async () => {
    const p = app("<p>a</p>\n      <p><b>b</b></p>\n      <hr />\n      <p>c</p>");
    expect(await p.edit(p.at("<p>a"), { do: "repeat" }, { also: [p.at("<p><b>")] })).toMatchObject({ error: expect.stringMatching(/differ in more/) });
    expect(await p.edit(p.at("<p>a"), { do: "repeat" }, { also: [p.at("<p>c")] })).toMatchObject({ error: expect.stringMatching(/something else between/) });
  });
});

describe("making a component", () => {
  const extract = async (p: P, name: string, target: ComposeEnd, also?: ComposeEnd[]) => {
    const r = await p.compose.handle({ action: "extract", target, also, name });
    if (r.ok && r.action === "plan") p.write(r);
    return r.ok ? "" : r.error;
  };
  it("moves the part with its imports to a file, and uses it in its place", async () => {
    const p = app(badges('<section className="box">\n        <h2>Title</h2>\n        <Badge label="Hi" />\n      </section>'));
    expect(await extract(p, "Intro", p.at("<section"))).toBe("");
    expect(p.read("src/Intro.tsx")).toBe('import Badge from "./Badge";\n\nexport default function Intro() {\n  return (\n    <section className="box">\n      <h2>Title</h2>\n      <Badge label="Hi" />\n    </section>\n  );\n}\n');
    expect(p.read()).toContain("<main>\n      <Intro />\n    </main>");
    expect(p.read()).toContain('import Intro from "./Intro";');
    expect(p.read()).not.toContain("Badge");
  });
  it("passes in what it uses from around it, with types", async () => {
    const code = `import { useState } from "react";
type Person = { name: string; tags: string[] };
export default function A({ person }: { person: Person }) {
  const [open, setOpen] = useState(false);
  const size = "lg";
  return (
    <main>
      <div data-size={size}>
        <button type="button" onClick={() => setOpen(!open)}>{person.name}</button>
      </div>
    </main>
  );
}
`;
    const p = app({ "src/A.tsx": code });
    expect(await extract(p, "Toggle", p.at("<div"))).toBe("");
    const made = p.read("src/Toggle.tsx");
    expect(made).toContain('import type { Person } from "./A";');
    expect(made).toContain("size: string;");
    expect(made).toContain("open: boolean;");
    expect(made).toContain("person: Person;");
    expect(made).toMatch(/setOpen: Dispatch<SetStateAction<boolean>>;|setOpen: React\.Dispatch/);
    expect(p.read()).toContain("export type Person");
    expect(flat(p.read())).toMatch(/<Toggle size=\{size\} setOpen=\{setOpen\} open=\{open\} person=\{person\} \/>/);
  });
  it("makes one of a list's items, and leaves the key with the list", async () => {
    const p = listed();
    expect(await extract(p, "PlanRow", p.at("<li", { outside: true }))).toBe("");
    expect(p.read()).toContain("<PlanRow key={plan.id} plan={plan} />");
    expect(p.read("src/PlanRow.tsx")).toContain("plan: { id: string; name: string; price: number; tone: string; };");
    expect(p.read("src/PlanRow.tsx")).not.toContain("key=");
  });
  it("makes one of several alike, with what differs as settings", async () => {
    const p = app('<div>\n        <h3>One</h3>\n        <p>Same</p>\n      </div>\n      <div>\n        <h3>Two</h3>\n        <p>Same</p>\n      </div>');
    expect(await extract(p, "Point", p.at("<div"), [p.at("<div>\n        <h3>Two")])).toBe("");
    expect(p.read()).toContain('<Point title="One" />\n      <Point title="Two" />');
    expect(p.read("src/Point.tsx")).toContain("type PointProps = {\n  title: string;\n};");
    expect(p.read("src/Point.tsx")).toContain("<h3>{title}</h3>\n      <p>Same</p>");
  });
  it("puts it with the project's components, and doesn't touch lines inside a template string", async () => {
    const p = app({ "src/components/X.tsx": "export default function X() {\n  return <i />;\n}\n", "src/A.tsx": page("<pre>{`x\n  y`}</pre>") });
    expect(await extract(p, "Sample", p.at("<pre"))).toBe("");
    expect(p.read("src/components/Sample.tsx")).toContain("{`x\n  y`}");
    expect(p.read()).toContain('import Sample from "./components/Sample";');
  });
  it("writes plain JavaScript where the project does", async () => {
    const p = app({ "src/A.jsx": 'export default function A({ who }) {\n  return (\n    <main>\n      <p>Hi {who}</p>\n    </main>\n  );\n}\n' });
    expect(await extract(p, "Hello", p.at("<p", {}, "src/A.jsx"))).toBe("");
    expect(p.read("src/Hello.jsx")).toContain("export default function Hello({ who }) {");
  });
  it.each([
    ["a bad name", "card", "<p", /PascalCase/],
    ["a name that's there", "Badge", "<p", /There's a Badge already/],
    ["a component", "Two", "<Badge", /a component already/],
    ["the outer element", "Two", "<main", /outer element/],
  ])("refuses %s", async (_, name, find, why) => {
    const p = app(badges('<p>a</p>\n      <Badge label="x" />'));
    const was = p.read();
    expect(await extract(p, name, p.at(find))).toMatch(why);
    expect(p.read()).toBe(was);
  });
  it("refuses what would stop working on its own", async () => {
    const p = app({ "src/A.tsx": 'function Row() {\n  return <i />;\n}\nexport default function A() {\n  let n = 0;\n  return (\n    <main>\n      <p><Row /></p>\n      <button type="button" onClick={() => { n += 1; }}>x</button>\n    </main>\n  );\n}\n' });
    expect(await extract(p, "One", p.at("<p"))).toMatch(/Row, which only exists in A.tsx/);
    expect(await extract(p, "One", p.at("<button"))).toMatch(/changes n/);
  });
});
