import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cantGo, type ComposeEnd, type ElementKind, type PlacePosition } from "@point-edit/core";
import { createApplyService } from "../src/apply.js";
import { createComposeService } from "../src/compose/service.js";
import { createEditor } from "../src/editor.js";

/** Every drop here goes the way a real one does: planned, checked, written to a file, then undone and redone. */

const REPO = path.resolve(import.meta.dirname, "../../..");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

function project(files: Record<string, string>) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-drops-")));
  roots.push(root);
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(root, "node_modules"));
  const all = {
    "package.json": JSON.stringify({ name: "x", dependencies: { react: "19", tailwindcss: "4" } }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", strict: true, skipLibCheck: true, module: "esnext", moduleResolution: "bundler", target: "es2022" },
      include: ["src"],
    }),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const apply = createApplyService(root);
  const compose = createComposeService(root, {} as never, apply);
  const read = (file = "src/A.tsx") => fs.readFileSync(path.join(root, file), "utf8");
  const at = (find: string, more: Partial<Extract<ComposeEnd, { file: string }>> = {}, file = "src/A.tsx"): ComposeEnd => {
    const lines = read(file).slice(0, read(file).indexOf(find)).split(/\r?\n/);
    return { file, line: lines.length, column: lines.at(-1)!.length + 1, ...more };
  };
  const drop = (kind: ElementKind, target: ComposeEnd, position: PlacePosition = "after") =>
    compose.handle({ action: "element", element: { kind }, target, position });
  const write = (r: Awaited<ReturnType<typeof drop>>) => {
    if (!r.ok || r.action !== "plan") throw new Error(r.ok ? r.action : r.error);
    const done = apply.write(r.planId);
    if ("error" in done) throw new Error(done.error);
    return done.applyId;
  };
  return { root, apply, compose, read, at, drop, write };
}
const page = (body: string, head = "") =>
  `${head}export default function A({ open = true, items = ["a"] }: { open?: boolean; items?: string[] }) {\n  return (\n    <main>\n      ${body}\n    </main>\n  );\n}\n`;

describe("what HTML allows", () => {
  it("says why something can't go there", () => {
    expect(cantGo(["ul"], "p")).toContain("list items");
    expect(cantGo(["tbody", "table"], "button")).toContain("rows");
    expect(cantGo(["span", "p"], "div")).toContain("paragraph");
    expect(cantGo(["div", "button"], "button")).toContain("button");
    expect(cantGo(["a"], "div", ["button"])).toContain("link");
    expect(cantGo(["div"], "li")).toContain("in a list");
    expect(cantGo(["img"], "span")).toContain("can't hold");
  });
  it("leaves everything else alone", () => {
    for (const [around, top] of [["div", "p"], ["li", "div"], ["td", "table"], ["label", "input"], ["button", "span"], ["", "li"], ["section", "ul"], ["dl", "div"]])
      expect(cantGo([around], top)).toBeNull();
  });
});

describe("drops", () => {
  it.each([
    ["text in a list", "<ul><li>One</li></ul>", "<li>", "after", "text"],
    ["a button between table rows", "<table><tbody><tr><td>1</td></tr></tbody></table>", "<tr>", "after", "button"],
    ["a box in a paragraph", "<p>Words</p>", "<p>", "inside-end", "box"],
    ["a button in a button", '<button type="button">Save</button>', "<button", "inside-end", "button"],
    ["something in an image", '<img src="a.png" alt="" />', "<img", "inside-end", "button"],
  ] as const)("refuses %s, and says why", async (_, body, find, position, kind) => {
    const p = project({ "src/A.tsx": page(body) });
    const r = await p.drop(kind, p.at(find), position);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/holds only|can't hold/) });
  });

  it("doesn't mind what was wrong already", async () => {
    const p = project({ "src/A.tsx": page("<p>\n        <ul><p>odd</p></ul>\n      </p>\n      <h1>Hi</h1>") });
    p.write(await p.drop("button", p.at("<h1>")));
    expect(p.read()).toContain("New button");
  });

  it("goes beside a condition, so it always shows", async () => {
    const p = project({ "src/A.tsx": page("{open && <p>Hi</p>}\n      {open ? <b>Yes</b> : <i>No</i>}") });
    p.write(await p.drop("button", p.at("<p>")));
    p.write(await p.drop("divider", p.at("<i>"), "before"));
    expect(p.read()).toMatch(/\{open && <p>Hi<\/p>\}\n\s+<button/);
    expect(p.read()).toMatch(/<hr [^>]*\/>\n\s+\{open \? <b>Yes<\/b> : <i>No<\/i>\}/);
  });

  it("in a list it repeats, says so, and keeps the key where React needs it", async () => {
    const p = project({
      "src/A.tsx": page("<section>{items.map((i) => <p key={i} title={i}>{i}</p>)}</section>", 'import { useState } from "react";\nvoid useState;\n'),
    });
    const r = await p.drop("button", p.at("<p "));
    expect(r).toMatchObject({ ok: true, note: expect.stringContaining("every item") });
    p.write(r);
    expect(p.read()).toContain('import { useState, Fragment } from "react";');
    expect(p.read()).toMatch(/<Fragment key=\{i\}>\s+<p title=\{i\}>/);
    // The next one joins the same fragment.
    p.write(await p.drop("text", p.at("<p "), "before"));
    expect(p.read().match(/<Fragment /g)).toHaveLength(1);
  });

  it("before the first or after the last item, it goes beside the whole list", async () => {
    const p = project({ "src/A.tsx": page("<section>{items.map((i) => <p key={i}>{i}</p>)}</section>") });
    const r = await p.drop("button", p.at("<p ", { outside: true }));
    expect(r).toMatchObject({ ok: true, note: undefined });
    p.write(r);
    expect(p.read()).toMatch(/<\/p>\)\}\n\s+<button/);
  });

  it("beside a component a list makes, only outside the list", async () => {
    const files = {
      "src/Row.tsx": "export default function Row() {\n  return <p>row</p>;\n}\n",
      "src/A.tsx": page("<section>{items.map((i) => <Row key={i} />)}</section>", 'import Row from "./Row";\n'),
    };
    const p = project(files);
    const target = (outside: boolean) => p.at("<p>", { component: "Row", usage: [{ file: "src/A.tsx", nth: 0 }], outside }, "src/Row.tsx");
    expect(await p.drop("button", target(false))).toMatchObject({ ok: false, error: expect.stringContaining("list") });
    p.write(await p.drop("button", target(true)));
    expect(p.read()).toMatch(/<Row key=\{i\} \/>\)\}\n\s+<button/);
  });

  it("notices that the file changed since the page showed it", async () => {
    const p = project({ "src/A.tsx": page("<h1>Hi</h1>\n      <p>Words</p>") });
    const target = p.at("<h1>", { tag: "h1" });
    expect((await p.drop("button", target)).ok).toBe(true);
    fs.writeFileSync(path.join(p.root, "src/A.tsx"), p.read().replace("      <h1>Hi</h1>\n", ""));
    expect(await p.drop("button", target)).toMatchObject({ ok: false, error: expect.stringContaining("changed since") });
  });

  it("goes into a component's outer element, which other files use", async () => {
    const p = project({ "src/A.tsx": page("<h1>Hi</h1>") });
    const target = p.at("<main>", { component: "A", tag: "main", usage: [{ file: "src/B.tsx", nth: 0 }] });
    p.write(await p.drop("button", target, "inside-end"));
    expect(p.read()).toMatch(/New button<\/button>\n\s+<\/main>/);
  });

  it("keeps Windows line endings, and undoes and redoes to the byte", async () => {
    const p = project({ "src/A.tsx": page("<h1>Hi</h1>").replace(/\n/g, "\r\n") });
    const before = p.read();
    const id = p.write(await p.drop("button", p.at("<h1>")));
    const after = p.read();
    expect(after).not.toMatch(/[^\r]\n/);
    for (let i = 0; i < 2; i++) {
      expect(p.apply.undo(id)).not.toHaveProperty("error");
      expect(p.read()).toBe(before);
      expect(p.apply.undo(id)).toHaveProperty("error");
      expect(p.apply.redo(id)).not.toHaveProperty("error");
      expect(p.read()).toBe(after);
    }
    p.apply.undo(id);
    fs.appendFileSync(path.join(p.root, "src/A.tsx"), "// mine\r\n");
    expect(p.apply.redo(id)).toMatchObject({ error: expect.stringContaining("edited since") });
    expect(p.read()).toContain("// mine");
  });

  it("many in a row all land, in order, and all come back out", async () => {
    const p = project({ "src/A.tsx": page("<h1>Hi</h1>") });
    const before = p.read();
    const ids: string[] = [];
    for (const kind of ["button", "text", "divider", "link", "badge"] as const) ids.push(p.write(await p.drop(kind, p.at("<main>"), "inside-end")));
    const order = ["New button", "New text", "<hr", "New link", ">New<"].map((s) => p.read().indexOf(s));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i > 0)).toBe(true);
    for (const id of ids.reverse()) p.apply.undo(id);
    expect(p.read()).toBe(before);
  }, 30_000);
});

describe("the project's own components", () => {
  const BUTTON = 'import type { ReactNode } from "react";\nexport function Button({ children, tone }: { children: ReactNode; tone: "a" | "b" }) {\n  return <button type="button" data-tone={tone}>{children}</button>;\n}\n';

  it("come first: a new button is the project's Button, with what it can't do without", async () => {
    const p = project({
      "src/ui/Button.tsx": BUTTON,
      "src/B.tsx": 'import { Button } from "./ui/Button";\nexport const B = () => <Button tone="a">Save</Button>;\n',
      "src/A.tsx": page("<h1>Hi</h1>"),
    });
    const r = await p.drop("button", p.at("<h1>"));
    expect(r).toMatchObject({ ok: true, used: "Button" });
    p.write(r);
    expect(p.read()).toContain('import { Button } from "./ui/Button";');
    expect(p.read()).toContain('<Button tone="a">New button</Button>');
  });

  it("aren't used in themselves, nor when they don't fit", async () => {
    const p = project({ "src/ui/Button.tsx": BUTTON, "src/A.tsx": page("<h1>Hi</h1>") });
    // `tone` is required, and nothing shows what it should be.
    const r = await p.drop("button", p.at("<h1>"));
    expect(r).toMatchObject({ ok: true });
    expect(r).not.toHaveProperty("used");
    const inside = await p.drop("button", p.at("<button", {}, "src/ui/Button.tsx"));
    expect(inside).not.toHaveProperty("used");
  });

  it("aren't mistaken for icons of the same name", async () => {
    const p = project({
      "src/icons.tsx": "export const Link = ({ size }: { size: number }) => <svg width={size} />;\n",
      "src/B.tsx": 'import { Link } from "./icons";\nexport const B = () => <Link size={12} />;\n',
      "src/A.tsx": page("<h1>Hi</h1>"),
    });
    const r = await p.drop("link", p.at("<h1>"));
    expect(r).toMatchObject({ ok: true });
    expect(r).not.toHaveProperty("used");
  });

  it("start plain, not as a copy of the one field that's there", async () => {
    const p = project({
      "src/Field.tsx": 'export const Input = (p: { type?: string; required?: boolean; size?: "sm"; placeholder?: string; "aria-label"?: string }) => <input aria-label="x" {...p} size={3} />;\n',
      "src/B.tsx": 'import { Input } from "./Field";\nexport const B = () => <Input type="email" required size="sm" aria-label="Email" placeholder="you@work.com" />;\n',
      "src/A.tsx": page("<h1>Hi</h1>"),
    });
    const r = await p.drop("input", p.at("<h1>"));
    expect(r).toMatchObject({ ok: true, used: "Input" });
    p.write(r);
    expect(p.read()).toContain('<Input aria-label="New field" placeholder="Type here" />');
  });

  it("placed from the list, start with the props they have everywhere", async () => {
    const p = project({
      "src/Card.tsx": 'export default function Card({ size }: { size: "s" | "m" }) {\n  return <div data-size={size}>card</div>;\n}\n',
      "src/B.tsx": 'import Card from "./Card";\nexport const B = () => <Card size="m" />;\n',
      "src/A.tsx": page("<h1>Hi</h1>"),
    });
    p.write(
      await p.compose.handle({
        action: "place",
        source: { file: "src/Card.tsx", line: 2, column: 10, component: "Card" },
        target: p.at("<h1>"),
        position: "after",
      }),
    );
    expect(p.read()).toContain('<Card size="m" />');
  });
});

describe("copies", () => {
  it("get an id, a name and no ref of their own, and their label still points to them", async () => {
    const p = project({
      "src/A.tsx": page(
        '<div>\n        <label htmlFor="email">Email</label>\n        <input id="email" name="email" ref={box} />\n        <input type="radio" name="plan" aria-label="Plan" />\n      </div>',
      ).replace("  return (", "  const box = useRef<HTMLInputElement>(null);\n  return (").replace("export", 'import { useRef } from "react";\nexport'),
    });
    p.write(await p.compose.handle({ action: "move", copy: true, source: p.at("<div>"), target: p.at("<div>"), position: "after" }));
    const code = p.read();
    expect(code).toContain('<label htmlFor="email-2">');
    expect(code).toContain('<input id="email-2" name="email-2" />');
    expect(code.match(/ref=\{box\}/g)).toHaveLength(1);
    expect(code.match(/name="plan"/g)).toHaveLength(2);
  });

  it("of something in a list, dropped outside it, don't take the item along", async () => {
    const p = project({ "src/A.tsx": page("<section>{items.map((i) => <p key={i}>same</p>)}</section>") });
    p.write(await p.compose.handle({ action: "move", copy: true, source: p.at("<p "), target: p.at("<section>"), position: "after" }));
    expect(p.read()).toMatch(/<\/section>\n\s+<p>same<\/p>/);
    const q = project({ "src/A.tsx": page("<section>{items.map((i) => <p key={i}>{i}</p>)}</section>") });
    const r = await q.compose.handle({ action: "move", copy: true, source: q.at("<p "), target: q.at("<p ", { outside: true }), position: "after" });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("uses i") });
  });

  it("say why something passed to another component can't move out", async () => {
    const p = project({
      "src/Card.tsx": 'import type { ReactNode } from "react";\nexport default function Card({ header }: { header: ReactNode }) {\n  return <div>{header}</div>;\n}\n',
      "src/A.tsx": page("<Card header={<h2>T</h2>} />\n      <footer>F</footer>", 'import Card from "./Card";\n'),
    });
    const r = await p.compose.handle({ action: "move", source: p.at("<h2>"), target: p.at("<footer>"), position: "before" });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("as its header") });
  });
});

describe("drafts", () => {
  it("take drops back and put them back", async () => {
    const p = project({ "src/A.tsx": page("<h1>Hi</h1>") });
    const made = await p.compose.handle({ action: "blank", name: "Plan" });
    if (!made.ok || made.action !== "blank") throw new Error("no draft");
    const { id, code } = made.draft;
    const r = await p.drop("button", { draftId: id }, "inside-end");
    if (!r.ok || r.action !== "draft-updated" || !r.applyId) throw new Error("not added");
    expect(r.draft.code).toContain("New button");
    const undone = await p.compose.handle({ action: "undo", applyId: r.applyId });
    expect(undone).toMatchObject({ ok: true, updated: { code } });
    expect(await p.compose.handle({ action: "redo", applyId: r.applyId })).toMatchObject({ ok: true, updated: { code: expect.stringContaining("New button") } });
  });

  it("a part's edit can be redone too", async () => {
    const p = project({ "src/A.tsx": page("<h1>Hi</h1>") });
    const editor = createEditor({ root: p.root, apply: p.apply, compose: p.compose });
    const r = await editor.handle({ action: "part", target: p.at("<h1>"), edit: { do: "text", from: "Hi", to: "Hello" } });
    if (!r.ok || r.action !== "save" || !r.applyId) throw new Error("not saved");
    expect(await editor.handle({ action: "undo", applyId: r.applyId })).toMatchObject({ ok: true, action: "undo" });
    expect(p.read()).toContain("<h1>Hi</h1>");
    expect(await editor.handle({ action: "redo", applyId: r.applyId })).toMatchObject({ ok: true, action: "redo" });
    expect(p.read()).toContain("<h1>Hello</h1>");
  });
});
