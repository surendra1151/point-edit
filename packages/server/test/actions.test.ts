import { describe, expect, it } from "vitest";
import type { Action, ComposeEnd, PartActions, PartEdit } from "@point-edit/core";
import { createEditor } from "../src/editor.js";
import { page, project } from "./project.js";

/** What parts do, when they show, and the state behind both, the way the canvas asks for them. */

function app(files: Record<string, string> | string) {
  const p = project(typeof files === "string" ? { "src/A.tsx": page(files) } : files);
  const editor = createEditor({ root: p.root, apply: p.apply, compose: p.compose });
  const edit = async (target: ComposeEnd, what: PartEdit) => {
    const r = await editor.handle({ action: "part", target, edit: what });
    return r.ok ? (r as { applyId?: string; note?: string }) : { error: r.error };
  };
  const act = (target: ComposeEnd, action: Action, event = "onClick") => edit(target, { do: "act", event, action });
  const look = async (target: ComposeEnd): Promise<PartActions> => {
    const r = await editor.handle({ action: "actions", target });
    if (!r.ok || r.action !== "actions") throw new Error(r.ok ? r.action : r.error);
    return r;
  };
  const show = async (target: ComposeEnd, at: ComposeEnd, how: "open" | "close" | "toggle" = "toggle", more: { dialog?: boolean; owner?: ComposeEnd } = {}) => {
    const { owner, ...rest } = more;
    const r = await p.compose.handle({ action: "show", target, owner, event: "onClick", show: { kind: "show", how, at, ...rest } });
    if (!r.ok) return { error: r.error };
    if (r.action !== "plan") throw new Error(r.action);
    const done = p.apply.write(r.planId);
    if ("error" in done) throw new Error(done.error);
    return { applyId: done.applyId, files: r.files.length, note: r.note };
  };
  return { ...p, handle: editor.handle, edit, act, look, show, undo: (applyId: string) => editor.handle({ action: "undo", applyId }) };
}
const STATE = 'import { useState } from "react";\n';
/** A page with state of its own. */
const kept = (body: string, state: string, head = "") => `${STATE}${head}export default function A() {\n  ${state}\n  return (\n    <main>\n      ${body}\n    </main>\n  );\n}\n`;
const OPEN = "const [open, setOpen] = useState(false);";
const flat = (s: string) => s.replace(/\s+/g, " ");

describe("reading", () => {
  it("says what a part does, and what it could use", async () => {
    const p = app({
      "src/A.tsx": `${STATE}type Props = { name?: string; onSave: (id: string) => void; tone: "a" | "b" };
export default function A({ name, onSave, tone }: Props) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(2);
  const reset = () => setCount(0);
  return (
    <main>
      <button onClick={() => { setOpen(true); setCount((n) => n + 1); reset(); console.log(name); }}>Go</button>
      <a href="/about">About</a>
      {open && <p>Hello there</p>}
      {tone === "a" && <i>{count}</i>}
    </main>
  );
}
`,
    });
    const r = await p.look(p.at("<button"));
    expect(r.component).toBe("A");
    expect(r.events).toEqual(["onClick"]);
    expect(r.does.map((d) => d.text)).toEqual(["Turns open on", "Adds 1 to count", "Runs reset", "Runs console.log with name"]);
    expect(r.values).toEqual([
      expect.objectContaining({ name: "name", kind: "text" }),
      expect.objectContaining({ name: "tone", kind: "choice", choices: ["a", "b"] }),
      expect.objectContaining({ name: "open", kind: "boolean", state: { start: false, uses: 2 } }),
      expect.objectContaining({ name: "count", kind: "number", state: { start: 2, uses: 3 } }),
    ]);
    expect(r.runs).toEqual([{ id: "onSave", name: "onSave", needs: "id: string" }, { id: "reset", name: "reset" }]);
    expect(r.parts.map((s) => [s.name, s.depth, s.when, s.holds])).toEqual([["main “Go”", 0, undefined, true], ["a “About”", 1, undefined, undefined], ["p “Hello there”", 1, "open", undefined], ["i", 1, 'tone === "a"', undefined]]);
    expect((await p.look(p.at("<a "))).does[0]).toEqual({ event: "onClick", text: "Goes to /about", code: 'href="/about"' });
    expect((await p.look(p.at("<p>"))).shown).toEqual({ code: "open", when: { name: "open", is: "on" } });
    expect((await p.look(p.at("<i>"))).shown?.when).toEqual({ name: "tone", is: "equal", value: "a" });
    expect((await p.look(p.at("<p>"))).events).toEqual([]);
  });
  it("finds what a component calls", async () => {
    const p = app({ "src/Box.tsx": 'export function Box({ onPick, label }: { onPick?: (id: string) => void; label: string }) {\n  return <button onClick={() => onPick?.("a")}>{label}</button>;\n}\n', "src/A.tsx": page('<Box label="x" />', 'import { Box } from "./Box";\n') });
    expect((await p.look(p.at("<Box"))).events).toEqual(["onPick"]);
  });
});

describe("state", () => {
  it("is added after the hooks, changed, and taken away once unused", async () => {
    const p = app({ "src/A.tsx": kept("{open && <b>x</b>}\n      <button onClick={() => setOpen(true)}>Go</button>", OPEN) });
    const was = p.read();
    expect(await p.edit(p.at("<button"), { do: "state", name: "count", add: true, value: 3 })).toHaveProperty("applyId");
    expect(p.read()).toContain(`${OPEN}\n  const [count, setCount] = useState(3);\n  return`);
    await p.edit(p.at("<button"), { do: "state", name: "count", value: 5 });
    expect(p.read()).toContain("useState(5)");
    expect(await p.edit(p.at("<button"), { do: "state", name: "open", value: null })).toMatchObject({ error: expect.stringContaining("used in 2 places") });
    await p.edit(p.at("<button"), { do: "state", name: "count", value: null });
    expect(p.read()).toBe(was);
  });
  it("starts in a component with no hooks, or with no body", async () => {
    const p = app("<b>x</b>");
    await p.edit(p.at("<b>"), { do: "state", name: "open", add: true, value: false });
    expect(await p.edit(p.at("<b>"), { do: "state", name: "note", add: true, value: "" })).toHaveProperty("applyId");
    expect(p.read()).toMatch(/^import \{ useState \} from "react";\n\nexport/);
    expect(p.read()).toContain('{\n  const [note, setNote] = useState("");\n  return');
    const q = app({ "src/A.tsx": "export const A = () => (\n  <main>\n    <b>x</b>\n  </main>\n);\n" });
    await q.edit(q.at("<b>"), { do: "state", name: "note", add: true, value: "" });
    expect(q.read()).toBe('import { useState } from "react";\n\nexport const A = () => {\n  const [note, setNote] = useState("");\n  return (\n  <main>\n    <b>x</b>\n  </main>\n);\n};\n');
  });
  it("refuses names that are taken or that code can't use", async () => {
    const p = app("<b>{items}</b>");
    for (const name of ["open", "class", "2x", "Menu", "a b"]) expect(await p.edit(p.at("<b>"), { do: "state", name, add: true, value: 1 })).toHaveProperty("error");
  });
});

describe("adding a step", () => {
  const at = (attrs: string, state = OPEN, head = "") => app({ "src/A.tsx": kept(`<button${attrs}>Go</button>\n      {open && <b>x</b>}`, state, head) });
  const flip: Action = { kind: "flip", state: "open" };
  it("writes a handler, and adds to the one that's there", async () => {
    const p = at(' type="button"');
    await p.act(p.at("<button"), flip);
    expect(p.read()).toContain('<button type="button" onClick={() => setOpen((now) => !now)}>');
    await p.act(p.at("<button"), { kind: "set", state: "open", value: true });
    expect(p.read()).toContain("onClick={() => {\n        setOpen((now) => !now);\n        setOpen(true);\n      }}");
    await p.act(p.at("<button"), { kind: "set", state: "open", value: false });
    expect(p.read()).toContain("        setOpen(true);\n        setOpen(false);\n      }}");
    expect(await p.act(p.at("<button"), { kind: "set", state: "open", value: false })).toEqual({ error: "It does that already." });
  });
  it("keeps a function that's handed over, and waits for one that takes time", async () => {
    const p = at(" onClick={save}", `${OPEN}\n  const save = async () => { await fetch("/x"); };`);
    await p.act(p.at("<button"), flip);
    expect(flat(p.read())).toContain("onClick={async (event) => { await save(event); setOpen((now) => !now); }}".replace("(event) => { await save(event)", "() => { await save()"));
    const q = at(" onClick={() => save()}", `${OPEN}\n  const save = async () => { await fetch("/x"); };`);
    await q.act(q.at("<button"), flip);
    expect(flat(q.read())).toContain("onClick={async () => { await save(); setOpen((now) => !now); }}");
  });
  it("goes before an empty return, after an early one, and not where it can't know", async () => {
    const p = at(" onClick={() => {\n        if (open) return;\n        console.log(1);\n      }}");
    await p.act(p.at("<button"), flip);
    expect(p.read()).toContain("console.log(1);\n        setOpen((now) => !now);\n      }}");
    for (const bad of [" onClick={() => { return open; }}", " onClick={open ? undefined : () => setOpen(true)}"]) {
      const q = at(bad);
      const was = q.read();
      expect(await q.act(q.at("<button"), flip)).toHaveProperty("error");
      expect(q.read()).toBe(was);
    }
  });
  it("only where it can be used from the keyboard too", async () => {
    const p = app({ "src/A.tsx": kept("<p>{String(open)}</p>\n      <button onClick={() => setOpen(true)}>x</button>", OPEN) });
    expect(await p.act(p.at("<p>"), flip)).toMatchObject({ error: expect.stringContaining("Put a button or a link there") });
  });
  it("minds the form and the link around a button", async () => {
    const p = app({ "src/A.tsx": kept('<form>\n        <button>Show</button>\n        <button type="submit">Send</button>\n      </form>\n      {open && <b>x</b>}', OPEN) });
    await p.act(p.at("<button>Show"), flip);
    expect(p.read()).toContain('<button type="button" onClick={() => setOpen((now) => !now)}>Show');
    const only = app({ "src/A.tsx": kept("<form>\n        <button>Send</button>\n      </form>\n      {open && <b>x</b>}", OPEN) });
    expect(await only.act(only.at("<button"), flip)).toMatchObject({ note: expect.stringContaining("also sends the form") });
    const link = app({ "src/A.tsx": kept('<a href="/x"><button>In</button></a>\n      {open && <b>x</b>}', OPEN) });
    expect(await link.act(link.at("<button"), flip)).toMatchObject({ error: expect.stringContaining("inside a link") });
    const form = app({ "src/A.tsx": kept("<form>\n        <button>Send</button>\n      </form>\n      {open && <b>x</b>}", OPEN) });
    await form.act(form.at("<form"), flip, "onSubmit");
    expect(form.read()).toContain("<form onSubmit={(event) => {\n        event.preventDefault();\n        setOpen((now) => !now);\n      }}>");
    expect((await form.look(form.at("<form"))).does).toEqual([{ event: "onSubmit", index: 1, text: "Switches open on or off", code: "setOpen((now) => !now);" }]);
  });
  it("counts, and checks what fits", async () => {
    const p = app({ "src/A.tsx": kept("<button>Go</button>{count}{open && 1}", `${OPEN}\n  const [count, setCount] = useState(0);`) });
    await p.act(p.at("<button"), { kind: "add", state: "count", by: -2 });
    expect(p.read()).toContain("setCount((now) => now - 2)");
    expect((await p.look(p.at("<button"))).does[0].text).toBe("Takes 2 from count");
    for (const action of [{ kind: "add", state: "open", by: 1 }, { kind: "flip", state: "count" }, { kind: "set", state: "count", value: "x" }, { kind: "set", state: "gone", value: 1 }] as Action[]) expect(await p.act(p.at("<button"), action)).toHaveProperty("error");
  });
  it("keeps what's typed, checked or picked, and shows it", async () => {
    const states = 'const [name, setName] = useState("");\n  const [age, setAge] = useState(0);\n  const [ok, setOk] = useState(false);';
    const p = app({ "src/A.tsx": kept('<input aria-label="n" />\n      <input aria-label="a" type="number" />\n      <input aria-label="c" type="checkbox" />\n      <b>{name}{age}{String(ok)}</b>', states) });
    await p.act(p.at('<input aria-label="n"'), { kind: "typed", state: "name" }, "onChange");
    await p.act(p.at('<input aria-label="a"'), { kind: "typed", state: "age" }, "onChange");
    await p.act(p.at('<input aria-label="c"'), { kind: "typed", state: "ok" }, "onChange");
    expect(p.read()).toContain('<input aria-label="n" value={name} onChange={(event) => setName(event.target.value)} />');
    expect(p.read()).toContain('type="number" value={age} onChange={(event) => setAge(Number(event.target.value))} />');
    expect(p.read()).toContain('type="checkbox" checked={ok} onChange={(event) => setOk(event.target.checked)} />');
    expect(await p.act(p.at('<input aria-label="c"'), { kind: "typed", state: "name" }, "onChange")).toHaveProperty("error");
  });
  it("fits a library's field, whatever it hands over", async () => {
    const field = 'export function Field({ value, onChange }: { value?: string; onChange?: (value: string) => void }) {\n  return <input aria-label="f" value={value} onChange={(e) => onChange?.(e.target.value)} />;\n}\n';
    const p = app({ "src/Field.tsx": field, "src/A.tsx": kept("<Field />\n      {name}", 'const [name, setName] = useState("");', 'import { Field } from "./Field";\n') });
    await p.act(p.at("<Field"), { kind: "typed", state: "name" }, "onChange");
    expect(p.read()).toContain("<Field value={name} onChange={(value) => setName(value)} />");
    const toggle = 'export function Toggle({ checked, onCheckedChange }: { checked?: boolean; onCheckedChange?: (to: { checked: boolean }) => void }) {\n  return <button onClick={() => onCheckedChange?.({ checked: !checked })}>x</button>;\n}\n';
    const q = app({ "src/Toggle.tsx": toggle, "src/A.tsx": kept("<Toggle />\n      {open && 1}", OPEN, 'import { Toggle } from "./Toggle";\n') });
    await q.act(q.at("<Toggle"), { kind: "typed", state: "open" }, "onCheckedChange");
    expect(q.read()).toContain("<Toggle checked={open} onCheckedChange={(to) => setOpen(to.checked)} />");
  });
});

describe("running what the app has", () => {
  const CART = `import { createContext, useContext } from "react";
type Cart = { count: number; addToCart: (id: string) => void; clear: () => void };
const Context = createContext<Cart>({ count: 0, addToCart: () => {}, clear: () => {} });
export function useCart(): Cart { return useContext(Context); }
`;
  const other = (n: string) => `import { useCart } from "./cart";\nexport function ${n}() {\n  const { count } = useCart();\n  return <b>{count}</b>;\n}\n`;
  const shop = (body: string, head = "") => app({ "src/cart.ts": CART, "src/B.tsx": other("B"), "src/C.tsx": other("C"), "src/A.tsx": `${head}export default function A({ plans = [{ id: "a", n: 1 }] }) {\n  return (\n    <main>\n      ${body}\n    </main>\n  );\n}\n` });
  it("brings a shared function in, with its hook at the top", async () => {
    const p = shop("<button>Go</button>");
    const r = await p.look(p.at("<button"));
    expect(r.runs.map((x) => [x.name, x.from, x.needs])).toEqual([["addToCart", "useCart", "id: string"], ["clear", "useCart", undefined]].sort());
    const run = r.runs.find((x) => x.name === "clear")!.id;
    await p.act(p.at("<button"), { kind: "run", run });
    expect(p.read()).toContain('import { useCart } from "./cart";');
    expect(p.read()).toContain("{\n  const { clear } = useCart();\n  return");
    expect(p.read()).toContain("onClick={() => clear()}");
    // Another from the same hook joins it, and taking them away leaves nothing behind.
    const add = r.runs.find((x) => x.name === "addToCart")!.id;
    expect(await p.act(p.at("<button"), { kind: "run", run: add })).toMatchObject({ error: expect.stringContaining("has to be given") });
    await p.act(p.at("<button"), { kind: "run", run: add, give: { value: "a" } });
    expect(p.read()).toContain("const { clear, addToCart } = useCart();");
    expect(p.read()).toContain('addToCart("a");');
  });
  it("uses the item of a list, and keeps the hook out of the loop", async () => {
    const p = shop("{plans.map((plan) => (\n        <button key={plan.id}>Go</button>\n      ))}");
    const r = await p.look(p.at("<button"));
    expect(r.values.filter((v) => v.item).map((v) => v.name)).toEqual(["plan", "plan.id", "plan.n"]);
    const run = r.runs.find((x) => x.name === "addToCart")!.id;
    await p.act(p.at("<button"), { kind: "run", run, give: { name: "plan.id" } });
    expect(p.read()).toContain("{\n  const { addToCart } = useCart();\n  return");
    expect(p.read()).toContain("<button key={plan.id} onClick={() => addToCart(plan.id)}>");
    // What doesn't fit is refused by the types, and nothing is written.
    const was = p.read();
    const now = (await p.look(p.at("<button"))).runs.find((x) => x.name === "addToCart")!.id;
    expect(await p.act(p.at("<button"), { kind: "run", run: now, give: { name: "plan.n" } })).toMatchObject({ error: expect.stringMatching(/number/) });
    expect(p.read()).toBe(was);
    await p.edit(p.at("<button"), { do: "unact", event: "onClick", index: 0 });
    expect(p.read()).not.toContain("useCart");
    expect(p.read()).toContain("<button key={plan.id}>Go");
  });
});

describe("going to a page", () => {
  it("sets a link, and opens other sites in a new tab", async () => {
    const p = app('<a href="/x">Go</a>');
    await p.act(p.at("<a"), { kind: "go", to: "/pricing" });
    expect(p.read()).toContain('<a href="/pricing">');
    await p.act(p.at("<a"), { kind: "go", to: "https://example.com", newTab: true });
    expect(p.read()).toContain('<a href="https://example.com" target="_blank" rel="noreferrer">');
    for (const to of ["javascript:alert(1)", " data:text/html,x", "//evil.com", "pricing"]) expect(await p.act(p.at("<a"), { kind: "go", to })).toHaveProperty("error");
  });
  it("goes the way the app does, or loads the page", async () => {
    const p = app("<button>Go</button>");
    await p.act(p.at("<button"), { kind: "go", to: "/pricing" });
    expect(p.read()).toContain('onClick={() => window.location.assign("/pricing")}');
    const router = "export function useGo(): (to: string) => void { return () => {}; }\n";
    const q = app({
      "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", strict: true, skipLibCheck: true, module: "esnext", moduleResolution: "bundler", target: "es2022", paths: { "my-router": ["./src/router.ts"] } }, include: ["src"] }),
      "src/router.ts": router,
      "src/B.tsx": 'import { useGo } from "my-router";\nexport function B() {\n  const go = useGo();\n  return <button onClick={() => go("/home")}>x</button>;\n}\n',
      "src/A.tsx": page("<button>Go</button>"),
    });
    const r = await q.act(q.at("<button"), { kind: "go", to: "/pricing" });
    expect(r).toHaveProperty("applyId");
    expect(q.read()).toContain('import { useGo } from "my-router";');
    expect(q.read()).toContain("const go = useGo();");
    expect(q.read()).toContain('onClick={() => go("/pricing")}');
    expect((await q.look(q.at("<button"))).does[0].text).toMatch(/pricing/);
    await q.edit(q.at("<button"), { do: "unact", event: "onClick", index: 0 });
    expect(q.read()).toBe(page("<button>Go</button>"));
  });
});

describe("showing only when", () => {
  it("wraps, changes and unwraps", async () => {
    const p = app("<section>\n        <b>x</b>\n        <i>y</i>\n      </section>");
    const was = p.read();
    await p.edit(p.at("<section"), { do: "when", when: { name: "open", is: "on" } });
    expect(p.read()).toContain("{open && (\n        <section>\n          <b>x</b>\n          <i>y</i>\n        </section>\n      )}");
    await p.edit(p.at("<section"), { do: "when", when: { name: "items", is: "filled" } });
    expect(p.read()).toContain("{items.length > 0 && (");
    expect((await p.look(p.at("<section"))).shown?.when).toEqual({ name: "items", is: "filled" });
    await p.edit(p.at("<section"), { do: "when", when: null });
    expect(p.read()).toBe(was);
  });
  it("writes each kind of test so it reads back the same", async () => {
    const values = 'const [n, setN] = useState(0);\n  const [t, setT] = useState("");\n  const all = { l: [1] as number[] | undefined, u: undefined as { id: string } | undefined };\n  const { l, u } = all;';
    const p = app({ "src/A.tsx": kept("<b>x</b><i>{n}{t}{String(l)}{String(u)}</i><button onClick={() => { setN(1); setT(\"\"); }}>x</button>", values) });
    for (const [when, code] of [
      [{ name: "n", is: "equal", value: 3 }, "n === 3"],
      [{ name: "t", is: "not", value: "a" }, 't !== "a"'],
      [{ name: "t", is: "filled" }, "!!t"],
      [{ name: "t", is: "empty" }, "!t"],
      [{ name: "l", is: "filled" }, "!!l?.length"],
      [{ name: "l", is: "empty" }, "!l?.length"],
      [{ name: "u", is: "filled" }, "u != null"],
      [{ name: "u", is: "empty" }, "u == null"],
    ] as const) {
      expect(await p.edit(p.at("<b>"), { do: "when", when })).toHaveProperty("applyId");
      expect(p.read()).toContain(`{${code} && <b>x</b>}`);
      expect((await p.look(p.at("<b>"))).shown?.when).toEqual(when);
    }
    expect(await p.edit(p.at("<b>"), { do: "when", when: { name: "n", is: "on" } })).toHaveProperty("error");
  });
  it("refuses the outer element, a choice in code, and a condition it can't read", async () => {
    const p = app("{open ? <b>x</b> : <i>y</i>}\n      {items.some((i) => i) && <u>z</u>}");
    const when = { name: "open", is: "on" } as const;
    expect(await p.edit(p.at("<main"), { do: "when", when })).toMatchObject({ error: expect.stringContaining("outer element") });
    expect(await p.edit(p.at("<b>"), { do: "when", when })).toMatchObject({ error: expect.stringContaining("one side of a choice") });
    expect(await p.edit(p.at("<u>"), { do: "when", when })).toMatchObject({ error: expect.stringContaining("written in code") });
  });
  it("shows a value as text or in a setting", async () => {
    const p = app({ "src/A.tsx": kept('<b>old</b>\n      <input placeholder="x" aria-label="x" />\n      <button disabled onClick={() => { setOpen(true); setT("a"); }}>x</button>', `${OPEN}\n  const [t, setT] = useState("hi");`) });
    await p.edit(p.at("<b>"), { do: "bind", name: "t", to: { text: true } });
    await p.edit(p.at("<input"), { do: "bind", name: "t", to: { setting: "placeholder" } });
    await p.edit(p.at("<button"), { do: "bind", name: "open", to: { setting: "disabled" } });
    expect(p.read()).toContain("<b>{t}</b>");
    expect(p.read()).toContain("<input placeholder={t}");
    expect(p.read()).toContain("<button disabled={open}");
    expect(await p.edit(p.at("<button"), { do: "bind", name: "t", to: { setting: "disabled" } })).toHaveProperty("error");
    expect(await p.edit(p.at("<main"), { do: "bind", name: "t", to: { text: true } })).toHaveProperty("error");
  });
});

describe("opening another part", () => {
  it("adds the state, the condition and the handler in one go", async () => {
    const p = app('<button>More</button>\n      <section data-layer="Details">\n        <p>Words</p>\n      </section>');
    const was = p.read();
    const r = await p.show(p.at("<button"), p.at("<section"));
    expect(r).toMatchObject({ files: 1 });
    expect(p.read()).toContain("const [detailsOpen, setDetailsOpen] = useState(false);");
    expect(p.read()).toContain("<button onClick={() => setDetailsOpen((now) => !now)} aria-expanded={detailsOpen}>");
    expect(p.read()).toContain('{detailsOpen && (\n        <section data-layer="Details">\n          <p>Words</p>\n        </section>\n      )}');
    // Another button uses the same state.
    await p.show(p.at("<button"), p.at("<section"), "close");
    expect(p.read().match(/useState\(/g)).toHaveLength(1);
    expect(was).not.toBe(p.read());
  });
  it("starts shown, and closes from inside", async () => {
    const p = app("<section>\n        <button>Close</button>\n      </section>");
    expect(await p.show(p.at("<button"), p.at("<section"), "toggle")).toMatchObject({ error: expect.stringContaining("couldn't be opened again") });
    await p.show(p.at("<button"), p.at("<section"), "close");
    expect(p.read()).toContain("useState(true)");
    expect(p.read()).toContain("{open2 && (\n        <section>\n          <button onClick={() => setOpen2(false)} aria-expanded={open2}>Close");
  });
  it("opens only the item of a list that was clicked", async () => {
    const p = app({ "src/A.tsx": 'export default function A() {\n  const plans = [{ id: "a" }, { id: "b" }];\n  return (\n    <ul>\n      {plans.map((plan) => (\n        <li key={plan.id}>\n          <button>More</button>\n          <p>{plan.id}</p>\n        </li>\n      ))}\n    </ul>\n  );\n}\n' });
    expect(await p.show(p.at("<button"), p.at("<p>"))).toHaveProperty("applyId");
    expect(p.read()).toContain("useState<Key | null>(null)");
    expect(p.read()).toContain("setOpen((now) => (now === plan.id ? null : plan.id))");
    expect(p.read()).toContain("{open === plan.id && <p>{plan.id}</p>}");
    expect((await p.look(p.at("<button"))).does[0].text).toBe("Opens or closes open for this item");
  });
  it("uses the component's own way to open and close", async () => {
    const make = (props: string) => `export function Panel({ children }: { children?: string; ${props} }) {\n  return <div>{children}</div>;\n}\n`;
    for (const [props, wrote] of [
      ["open?: boolean; onOpenChange?: (open: boolean) => void", "<Panel open={panelOpen} onOpenChange={setPanelOpen}>"],
      ["isOpen: boolean; onClose: () => void", "<Panel isOpen={panelOpen} onClose={() => setPanelOpen(false)}>"],
      ["open?: boolean; onOpenChange?: (to: { open: boolean }) => void", "<Panel open={panelOpen} onOpenChange={(to) => setPanelOpen(to.open)}>"],
      ["open?: boolean; onCancel?: (e: unknown) => void", "<Panel open={panelOpen} onCancel={() => setPanelOpen(false)}>"],
      ["opened?: boolean", "<Panel opened={panelOpen}>"],
    ]) {
      const p = app({ "src/Panel.tsx": make(props), "src/A.tsx": page(props.startsWith("isOpen") ? "<button>Go</button>\n      <Panel isOpen={false} onClose={() => {}}>x</Panel>" : "<button>Go</button>\n      <Panel>x</Panel>", 'import { Panel } from "./Panel";\n') });
      expect(await p.show(p.at("<button"), p.at("<Panel"), "open")).toHaveProperty("applyId");
      expect(p.read()).toContain(props.startsWith("isOpen") ? "<Panel isOpen={panelOpen} onClose={() => setPanelOpen(false)}>" : wrote);
    }
  });
  it("puts it in a dialog that Escape closes", async () => {
    const p = app("<button>Go</button>\n      <section>\n        <p>Words</p>\n      </section>");
    expect(await p.show(p.at("<button"), p.at("<section"), "open", { dialog: true })).toHaveProperty("applyId");
    const code = flat(p.read());
    expect(code).toContain('{open2 && ( <dialog aria-label="Dialog" ref={(d) => { if (d && !d.open) d.showModal(); }} onClose={() => setOpen2(false)}');
    expect(code).toContain("Close </button> </dialog> )}");
  });
  it("reaches a part outside its component through the one that uses both", async () => {
    const bar = "export default function Bar() {\n  return (\n    <nav>\n      <button>Menu</button>\n    </nav>\n  );\n}\n";
    const p = app({ "src/Bar.tsx": bar, "src/A.tsx": page("<Bar />\n      <aside>Menu</aside>", 'import Bar from "./Bar";\n') });
    const owner = p.at("<nav", { component: "Bar", usage: [{ file: "src/A.tsx", nth: 0 }] }, "src/Bar.tsx");
    // Picked from what it says is there, the way the inspector does.
    const seen = await p.handle({ action: "actions", target: p.at("<button", {}, "src/Bar.tsx"), owner });
    const aside = seen.ok && seen.action === "actions" ? seen.parts.find((x) => x.outside && x.name.startsWith("aside")) : undefined;
    const r = await p.show(p.at("<button", {}, "src/Bar.tsx"), aside!.at, "toggle", { owner });
    expect(r).toMatchObject({ files: 2 });
    expect(p.read("src/Bar.tsx")).toContain("Bar({ onTogglePart }: { onTogglePart?: () => void })");
    expect(p.read("src/Bar.tsx")).toContain("<button onClick={() => onTogglePart?.()}>");
    expect(p.read()).toContain("<Bar onTogglePart={() => setOpen2((now) => !now)} />");
    expect(p.read()).toContain("{open2 && <aside>Menu</aside>}");
    const far = app({ "src/Bar.tsx": bar, "src/A.tsx": page("<aside>Menu</aside>") });
    expect(await far.show(far.at("<button", {}, "src/Bar.tsx"), far.at("<aside"))).toMatchObject({ error: expect.stringContaining("too far apart") });
  });
});

describe("where nothing can be clicked", () => {
  it("says so for a component of the server", async () => {
    const p = app({ "src/A.tsx": "export default async function A() {\n  return (\n    <main>\n      <button>Go</button>\n    </main>\n  );\n}\n" });
    expect((await p.look(p.at("<button"))).why).toContain("runs on the server");
    expect(await p.edit(p.at("<button"), { do: "state", name: "x", add: true, value: 1 })).toHaveProperty("error");
  });
});
