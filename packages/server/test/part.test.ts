import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PartEdit } from "@point-edit/core";
import { createApplyService, createComposeService, createEditor } from "../src/index";
import { editPart } from "../src/compose/part";

/** Runs an edit on the first element whose tag starts at `at`. */
function run(code: string, at: string, edit: PartEdit) {
  const i = code.indexOf(at);
  const before = code.slice(0, i).split("\n");
  return editPart({ code, file: "src/A.tsx", at: { line: before.length, column: before[before.length - 1].length + 1 } }, edit);
}
const wrap = (jsx: string, top = "") =>
  `${top}export default function A({ open, items, title }) {\n  return (\n${jsx}\n  );\n}\n`;
const codeOf = (r: ReturnType<typeof run>) => ("code" in r ? r.code : `ERROR ${r.error}`);

describe("deleting", () => {
  const del = { do: "delete" } as const;
  it("takes the element and its line, and imports only it used", () => {
    const top = 'import { Star, Moon } from "lucide-react";\n';
    const code = wrap("    <div>\n      <Moon />\n      <p>\n        <Star /> hi\n      </p>\n    </div>", top);
    expect(codeOf(run(code, "<p>", del))).toBe(
      wrap("    <div>\n      <Moon />\n    </div>", 'import { Moon } from "lucide-react";\n'),
    );
  });
  it("takes its condition along, but not the other side of a choice", () => {
    expect(codeOf(run(wrap("    <div>\n      {open && <p>hi</p>}\n      <b>x</b>\n    </div>"), "<p>", del))).toBe(
      wrap("    <div>\n      <b>x</b>\n    </div>"),
    );
    expect(codeOf(run(wrap("    <div>{open ? <p>hi</p> : <b>x</b>}</div>"), "<p>", del))).toBe(
      wrap("    <div>{open ? null : <b>x</b>}</div>"),
    );
  });
  it("refuses what can't go on its own", () => {
    expect(run(wrap("    <div>x</div>"), "<div>", del)).toMatchObject({ error: expect.stringContaining("outer element") });
    expect(run(wrap("    <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>"), "<li", del)).toMatchObject({
      error: expect.stringContaining("list"),
    });
  });
});

describe("duplicating", () => {
  it("puts a copy right after", () => {
    expect(codeOf(run(wrap("    <div>\n      <p>hi</p>\n    </div>"), "<p>", { do: "duplicate" }))).toBe(
      wrap("    <div>\n      <p>hi</p>\n      <p>hi</p>\n    </div>"),
    );
  });
  it("moves a copy of a freely placed part off the original", () => {
    const out = codeOf(
      run(wrap('    <div>\n      <p className="text-sm absolute bottom-8 left-6">hi</p>\n    </div>'), "<p", { do: "duplicate" }),
    );
    expect(out).toContain('className="text-sm absolute bottom-8 left-6"');
    expect(out).toContain('className="text-sm absolute bottom-4 left-10"');
  });
});

describe("retyping", () => {
  const text = (from: string, to: string) => ({ do: "text", from, to }) as const;
  it("changes just those words", () => {
    const code = wrap("    <p>\n      Hello there,\n      friend <b>now</b> bye\n    </p>");
    expect(codeOf(run(code, "<p>", text("Hello there, friend", "Hi")))).toBe(wrap("    <p>\n      Hi <b>now</b> bye\n    </p>"));
    expect(codeOf(run(code, "<p>", text("bye", "a {b} <c>")))).toContain('<b>now</b> {"a {b} <c>"}');
  });
  it("finds text passed as a prop, and refuses what comes from data", () => {
    expect(codeOf(run(wrap('    <Card label="Total" n={1} />'), "<Card", text("Total", 'All "in"')))).toContain(
      'label={"All \\"in\\""}',
    );
    expect(run(wrap("    <p>{title}</p>"), "<p>", text("Hey", "Yo"))).toMatchObject({ error: expect.stringContaining("data") });
    expect(run(wrap("    <p>Hey</p>"), "<p>", text("Hey", "  "))).toMatchObject({ error: expect.stringContaining("empty") });
  });
});

describe("resizing", () => {
  it("swaps the size classes and takes nothing else", () => {
    const size = { do: "size", add: ["w-60"], remove: ["w-full"] } as const;
    expect(
      codeOf(run(wrap('    <p className="w-full p-2">x</p>'), "<p", { ...size, add: [...size.add], remove: [...size.remove] })),
    ).toBe(wrap('    <p className="p-2 w-60">x</p>'));
    expect(run(wrap('    <p className="p-2">x</p>'), "<p", { do: "size", add: ["w-60", "fixed"], remove: [] })).toMatchObject({ error: expect.stringContaining("`fixed`") });
    for (const add of [["!hidden"], ["max-md:w-60"], ["md:max-lg:hidden"], ["max-md:max-w-none", "max-md:flex-none"], ["md:w-[calc(100%-2rem)]", "2xl:basis-1/2"]])
      expect(codeOf(run(wrap('    <p className="p-2">x</p>'), "<p", { do: "size", add, remove: [] }))).toBe(wrap(`    <p className="p-2 ${add.join(" ")}">x</p>`));
    // How it looks: colors, type, borders, corners and shadows, also on hover.
    const looks = ["bg-indigo-600", "hover:bg-indigo-700", "text-white", "font-semibold", "border-2", "border-[#12ab34]", "rounded-tl-none", "shadow-md"];
    expect(codeOf(run(wrap('    <p className="p-2">x</p>'), "<p", { do: "size", add: looks, remove: [] }))).toBe(wrap(`    <p className="p-2 ${looks.join(" ")}">x</p>`));
    expect(run(wrap('    <p className="p-2">x</p>'), "<p", { do: "size", add: ["bg-[url(https://a.b/c.png)]"], remove: [] })).toHaveProperty("error");
    for (const odd of ['w-1" onClick="', "w-${x}", "max-md:w-1 p-9", "a:b:c:w-1", "w-{1}"]) expect(run(wrap('    <p className="p-2">x</p>'), "<p", { do: "size", add: [odd], remove: [] })).toHaveProperty("error");
    expect(run(wrap("    <p className={title}>x</p>"), "<p", { do: "size", add: ["w-60"], remove: [] })).toMatchObject({
      error: expect.stringContaining("computed"),
    });
  });
});

describe("through the dev server", () => {
  let root: string;
  const at = (f: string) => path.join(root, f);
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-part-")));
    fs.mkdirSync(at("src"), { recursive: true });
    fs.writeFileSync(at("package.json"), "{}");
    fs.writeFileSync(
      at("src/Card.tsx"),
      'export function Card({ label }: { label: string }) {\n  return <p className="p-1">{label}</p>;\n}\n',
    );
    fs.writeFileSync(at("src/App.tsx"), PAGE);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  const PAGE =
    'import { Card } from "./Card";\n\nexport default function App() {\n  return (\n    <main>\n      <Card label="One" />\n      <h1>Hi</h1>\n    </main>\n  );\n}\n';
  const card = {
    file: "src/Card.tsx",
    line: 2,
    column: 10,
    component: "Card",
    usage: [{ file: "src/App.tsx", nth: 0, within: { line: 5, column: 5 } }],
  };
  const setUp = () => {
    const apply = createApplyService(root);
    const compose = createComposeService(root, { apiKey: "" }, apply);
    return { compose, editor: createEditor({ root, apply, compose }) };
  };

  it("deletes a component's use in its parent, and undoes", async () => {
    const { editor } = setUp();
    const r = await editor.handle({ action: "part", target: card, tag: "p", edit: { do: "delete" } });
    expect(r).toMatchObject({ ok: true, file: "src/App.tsx" });
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).not.toContain("Card");
    if (!r.ok || r.action !== "save") return;
    expect(await editor.handle({ action: "undo", applyId: r.applyId! })).toMatchObject({ ok: true });
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).toBe(PAGE);
  });

  it("deletes a component with its file, and undoes both", async () => {
    const { editor } = setUp();
    const own = fs.readFileSync(at("src/Card.tsx"), "utf8");
    const component = { file: "src/Card.tsx", name: "Card" };
    const look = await editor.handle({ action: "part", target: card, edit: { do: "delete", component, look: true } });
    expect(look).toEqual({ ok: true, action: "look", keep: undefined });
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).toBe(PAGE);
    const r = await editor.handle({ action: "part", target: card, edit: { do: "delete", component } });
    expect(r).toMatchObject({ ok: true, file: "src/App.tsx" });
    expect(fs.existsSync(at("src/Card.tsx"))).toBe(false);
    if (!r.ok || r.action !== "save") return;
    expect(await editor.handle({ action: "undo", applyId: r.applyId! })).toMatchObject({ ok: true });
    expect(fs.readFileSync(at("src/Card.tsx"), "utf8")).toBe(own);
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).toBe(PAGE);
  });

  it.each([
    ["another file", "src/Other.test.ts", 'import { Card } from "@/Card";\n', "Other.test.ts"],
    ["a re-export", "src/index.ts", 'export * from "./Card";\n', "index.ts"],
    ["a lazy import", "src/Lazy.jsx", 'const C = lazy(() => import("./Card"));\n', "Lazy.jsx"],
    ["another export", "src/Card.tsx", "\nexport const format = (n: number) => n;\n", "format"],
  ])("keeps the file when there's %s", async (_, file, code, why) => {
    fs.appendFileSync(at(file), code);
    const { editor } = setUp();
    const component = { file: "src/Card.tsx", name: "Card" };
    const target = card;
    expect(await editor.handle({ action: "part", target, edit: { do: "delete", component, look: true } })).toMatchObject({
      ok: true,
      keep: expect.stringContaining(why),
    });
    expect(await editor.handle({ action: "part", target, edit: { do: "delete", component } })).toMatchObject({ ok: false });
    expect(fs.existsSync(at("src/Card.tsx"))).toBe(true);
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).toBe(PAGE);
  });

  it("looking at a part's delete changes nothing", async () => {
    const { editor } = setUp();
    const at7 = { file: "src/App.tsx", line: 7, column: 7 };
    const edit = { do: "delete", look: true } as const;
    expect(await editor.handle({ action: "part", target: at7, tag: "h1", edit })).toEqual({ ok: true, action: "look" });
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).toBe(PAGE);
  });

  it("never deletes the root", async () => {
    const { editor } = setUp();
    const target = { file: "src/App.tsx", line: 5, column: 5, component: "App" };
    const component = { file: "src/App.tsx", name: "App" };
    for (const edit of [{ do: "delete" }, { do: "delete", component }] as const)
      expect(await editor.handle({ action: "part", target, edit })).toMatchObject({ ok: false });
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).toBe(PAGE);
  });

  it("deletes a whole draft and brings it back, but not one another draft uses", async () => {
    const { compose, editor } = setUp();
    const made = [];
    for (const name of ["Inner", "Outer"]) {
      const r = await compose.handle({ action: "blank", name });
      if (!r.ok || r.action !== "blank") throw new Error("no draft");
      made.push(r.draft.id);
    }
    const [inner, outer] = made;
    const del = (draftId: string, look?: boolean) =>
      editor.handle({ action: "part", target: { draftId }, edit: { do: "delete", look } });
    await compose.handle({ action: "place", source: { draftId: inner }, target: { draftId: outer }, position: "inside-end" });
    expect(await del(inner)).toMatchObject({ ok: false, error: expect.stringContaining("Outer") });
    expect(await del(inner, true)).toMatchObject({ ok: false });
    const before = compose.drafts().map((d) => [d.id, d.code]);
    expect(await del(outer, true)).toEqual({ ok: true, action: "look" });
    expect(compose.drafts()).toHaveLength(2);
    const r = await del(outer);
    if (!r.ok || r.action !== "draft-deleted") throw new Error(JSON.stringify(r));
    expect(compose.drafts().map((d) => d.id)).toEqual([inner]);
    expect(await editor.handle({ action: "undo", applyId: r.applyId })).toMatchObject({ ok: true, updated: { id: outer } });
    expect(compose.drafts().map((d) => [d.id, d.code])).toEqual(before);
  });

  it("retypes text where it was passed in", async () => {
    const { editor } = setUp();
    const r = await editor.handle({
      action: "part",
      target: card,
      owner: card,
      tag: "p",
      edit: { do: "text", from: "One", to: "Two" },
    });
    expect(r).toMatchObject({ ok: true, file: "src/App.tsx" });
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).toContain('<Card label="Two" />');
  });

  it("stops when the file moved on since the page showed it", async () => {
    const { editor } = setUp();
    const r = await editor.handle({
      action: "part",
      target: { file: "src/App.tsx", line: 7, column: 7 },
      tag: "p",
      edit: { do: "delete" },
    });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("changed") });
    expect(fs.readFileSync(at("src/App.tsx"), "utf8")).toBe(PAGE);
  });

  it("edits drafts, and returns them", async () => {
    const { compose, editor } = setUp();
    const made = await compose.handle({ action: "blank", name: "Plan" });
    if (!made.ok || made.action !== "blank") throw new Error("no draft");
    const id = made.draft.id;
    const added = await compose.handle({
      action: "element",
      element: { kind: "button", className: "p-2" },
      target: { draftId: id },
      position: "inside-end",
    });
    if (!added.ok || added.action !== "draft-updated") throw new Error(JSON.stringify(added));
    const lines = added.draft.code.split("\n");
    const line = lines.findIndex((l) => l.includes("<button"));
    const target = { draftId: id, line: line + 1, column: lines[line].indexOf("<button") + 1 };
    const r = await editor.handle({ action: "part", target, tag: "button", edit: { do: "delete" } });
    expect(r).toMatchObject({ ok: true, updated: { id } });
    if (r.ok && r.action === "save") {
      expect(r.updated!.code).not.toContain("<button");
      expect(await editor.handle({ action: "undo", applyId: r.applyId! })).toMatchObject({ ok: true, updated: { id } });
    }
  });
});

describe("styled elements", () => {
  const top =
    "const Text = styled.span`color: red;`;\nconst Wide = styled.div.attrs({ role: 'note' })<{ w: number }>`width: 1px;`;\n" +
    "const Own = styled('em')({ color: 'red' });\nconst More = styled(Text)`top: 0;`;\nconst Slide = styled(motion.nav)`top: 0;`;\n";
  const code = wrap(
    "    <div>\n      <Text>a</Text>\n      <Wide w={1}>b</Wide>\n      <Own>c</Own>\n      <More>d</More>\n      <Slide>e</Slide>\n      <motion.p>f</motion.p>\n    </div>",
    top,
  );
  const del = (at: string, tag: string) => {
    const i = code.indexOf(at);
    const before = code.slice(0, i).split("\n");
    const spot = { code, file: "src/A.tsx", at: { line: before.length, column: before.at(-1)!.length + 1 } };
    return editPart(spot, { do: "delete" }, tag);
  };
  it("are known by the tag they render", () => {
    for (const [at, tag] of [["<Text>", "span"], ["<Wide", "div"], ["<Own>", "em"], ["<More>", "span"], ["<Slide>", "nav"], ["<motion.p>", "p"]]) {
      const r = del(at, tag);
      expect("code" in r && !r.code.includes(at), at).toBe(true);
    }
  });
  it("still stop when the page shows a different tag", () => {
    expect(del("<Text>", "div")).toMatchObject({ error: expect.stringContaining("changed") });
    expect(del("<motion.p>", "div")).toMatchObject({ error: expect.stringContaining("changed") });
  });
});
