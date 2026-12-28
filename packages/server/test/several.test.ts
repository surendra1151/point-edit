import { describe, expect, it } from "vitest";
import type { ComposeEnd, GroupLayout, PartEdit } from "@point-edit/core";
import { createEditor } from "../src/editor.js";
import { page, project } from "./project.js";

/** Several parts changed at once: through the editor, checked and written like any other edit. */

const column: GroupLayout = { flow: "column", gap: 16 };
function app(files: Record<string, string> | string) {
  const p = project(typeof files === "string" ? { "src/A.tsx": page(files) } : files);
  const editor = createEditor({ root: p.root, apply: p.apply, compose: p.compose });
  const edit = async (ends: ComposeEnd[], what: PartEdit) => {
    const r = await editor.handle({ action: "part", target: ends[0], also: ends.slice(1), edit: what });
    return r.ok ? (r as { applyId?: string }) : { error: r.error };
  };
  const undo = (applyId: string) => editor.handle({ action: "undo", applyId });
  return { ...p, edit, undo };
}
/** The code without its layout, to compare what's in what. */
const flat = (code: string) => code.replace(/\s+/g, " ");
const ABC = "<p>A</p>\n      <p>B</p>\n      <p>C</p>";

describe("moving to a side", () => {
  it("puts them all in the new row, in their order, and undoes in one step", async () => {
    const p = app(ABC);
    const was = p.read();
    const aside: GroupLayout = { flow: "row", gap: 16, align: "center", wrap: true };
    const r = await p.edit([p.at("<p>B"), p.at("<p>C")], { do: "move", to: p.at("<p>A"), position: "after", spacing: "", aside });
    expect(flat(p.read())).toContain('<main> <div className="flex flex-wrap items-center gap-4"> <p>A</p> <p>B</p> <p>C</p> </div> </main>');
    await p.undo((r as { applyId: string }).applyId);
    expect(p.read()).toBe(was);
  });
});

describe("grouping", () => {
  it("puts neighbours in a container that follows how they were laid out, and undoes in one step", async () => {
    const p = app(ABC);
    const was = p.read();
    const r = await p.edit([p.at("<p>B"), p.at("<p>A")], { do: "group", layout: { flow: "row", gap: 10, align: "center", wrap: true } });
    expect(p.read()).toContain(
      '      <div className="flex flex-wrap items-center gap-[10px]">\n        <p>A</p>\n        <p>B</p>\n      </div>\n      <p>C</p>',
    );
    expect(p.read()).not.toContain("data-point-edit-part");
    await p.undo((r as { applyId: string }).applyId);
    expect(p.read()).toBe(was);
  });
  it("brings parts together at the first one, with their conditions and comments", async () => {
    const p = app("<p>A</p>\n      {/* about b */}\n      <hr />\n      {open && <p>C</p>}");
    await p.edit([p.at("<p>A"), p.at("<p>C")], { do: "group", layout: column });
    expect(flat(p.read())).toContain('<div className="flex flex-col gap-4"> <p>A</p> {open && <p>C</p>} </div> {/* about b */} <hr />');
  });
  it("keeps a reversed order", async () => {
    const p = app(ABC);
    await p.edit([p.at("<p>A"), p.at("<p>B")], { do: "group", layout: { flow: "column", gap: 8, reverse: true } });
    expect(p.read()).toContain('<div className="flex flex-col-reverse gap-2">');
  });
  it("groups one part, and a component where it's used", async () => {
    const p = app({
      "src/B.tsx": "export default function B() {\n  return <b>b</b>;\n}\n",
      "src/A.tsx": page("<p>A</p>\n      <B />", 'import B from "./B";\n'),
    });
    const b = p.at("<b>b", { component: "B", usage: [{ file: "src/A.tsx", nth: 0 }] }, "src/B.tsx");
    await p.edit([b, p.at("<p>A")], { do: "group", layout: { flow: "plain" } });
    expect(flat(p.read())).toContain("<div> <p>A</p> <B /> </div>");
  });
  it("leaves the lines of a template string as they are", async () => {
    const p = app("<pre>{`x\n  y`}</pre>\n      <p>B</p>");
    await p.edit([p.at("<pre"), p.at("<p>B")], { do: "group", layout: { flow: "plain" } });
    expect(p.read()).toContain("{`x\n  y`}");
  });
  it("uses a style where there's no Tailwind", async () => {
    const p = app({ "package.json": JSON.stringify({ name: "x", dependencies: { react: "19" } }), "src/A.tsx": page(ABC) });
    await p.edit([p.at("<p>A"), p.at("<p>B")], { do: "group", layout: column });
    expect(p.read()).toContain('<div style={{ display: "flex", flexDirection: "column", gap: 16 }}>');
  });
  it("says why it can't, and changes nothing", async () => {
    const cases: [string, string[], RegExp][] = [
      ["<section><p>A</p></section>\n      <p>B</p>", ["<p>A", "<p>B"], /side by side/],
      ["<p>\n        <b>A</b> and <i>B</i>\n      </p>", ["<b>A", "<i>B"], /text between/],
      ["<ul>\n        <li>A</li>\n        <li>B</li>\n      </ul>", ["<li>A", "<li>B"], /list items/],
      ["<ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>", ["<li", "<li"], /same code/],
      ["<ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>", ["<li"], /from a list/],
      ["<p>A</p>", ["<main"], /outer element/],
    ];
    for (const [body, parts, why] of cases) {
      const p = app(body);
      const was = p.read();
      expect(await p.edit(parts.map((f) => p.at(f)), { do: "group", layout: column }), body).toEqual({ error: expect.stringMatching(why) });
      expect(p.read()).toBe(was);
    }
  });
});

describe("ungrouping", () => {
  it("is grouping taken back", async () => {
    const p = app(ABC);
    const was = p.read();
    await p.edit([p.at("<p>A"), p.at("<p>B")], { do: "group", layout: column });
    await p.edit([p.at("<div")], { do: "ungroup" });
    expect(p.read()).toBe(was);
  });
  it("keeps things together with a fragment where only one can stand", async () => {
    const p = app("{open && (\n        <div>\n          <p>A</p>\n          <p>B</p>\n        </div>\n      )}");
    await p.edit([p.at("<div")], { do: "ungroup" });
    expect(flat(p.read())).toContain("{open && ( <> <p>A</p> <p>B</p> </> )}");
    const one = app("{open && <div><p>A</p></div>}");
    await one.edit([one.at("<div")], { do: "ungroup" });
    expect(one.read()).toContain("{open && <p>A</p>}");
  });
  it("refuses when something would be lost, or end up where it can't be", async () => {
    const cases: [string, RegExp][] = [
      ['<div onClick={() => {}}><p>A</p></div>', /onClick/],
      ['<div id="top"><p>A</p></div>', /its own id/],
      ['<div className={open ? "a" : "b"}><p>A</p></div>', /worked out in code/],
      ['<div className="relative"><p className="absolute top-2">A</p></div>', /exact position/],
      ["<div></div>", /nothing in it/],
      ["<div>{items.map((i) => <div key={i}><p>{i}</p></div>)}</div>", /its own key/],
    ];
    for (const [body, why] of cases) {
      const p = app(body);
      const was = p.read();
      const at = body.includes("key=") ? "<div key" : "<div";
      expect(await p.edit([p.at(at)], { do: "ungroup" }), body).toEqual({ error: expect.stringMatching(why) });
      expect(p.read()).toBe(was);
    }
  });
});

describe("deleting and duplicating several", () => {
  it("deletes them all, with imports only they used, in one undo", async () => {
    const p = app({
      "src/B.tsx": "export default function B() {\n  return <b>b</b>;\n}\n",
      "src/A.tsx": page("<B />\n      <p>A</p>\n      <section>\n        <i>x</i>\n      </section>", 'import B from "./B";\n'),
    });
    const was = p.read();
    const b = p.at("<b>b", { component: "B", usage: [{ file: "src/A.tsx", nth: 0 }] }, "src/B.tsx");
    // The <i> goes with the section around it.
    const r = await p.edit([p.at("<i>"), b, p.at("<section")], { do: "delete" });
    expect(p.read()).toContain("<main>\n      <p>A</p>\n    </main>");
    expect(p.read()).not.toContain("import B");
    await p.undo((r as { applyId: string }).applyId);
    expect(p.read()).toBe(was);
  });
  it("copies neighbours together after the last one, with ids of their own", async () => {
    const p = app('<p id="a">A</p>\n      <p>B</p>\n      <hr />');
    await p.edit([p.at("<p id"), p.at("<p>B")], { do: "duplicate" });
    expect(flat(p.read())).toContain('<p id="a">A</p> <p>B</p> <p id="a-2">A</p> <p>B</p> <hr />');
  });
  it("stops at one that can't be, and changes nothing", async () => {
    const p = app("<p>A</p>\n      <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>");
    const was = p.read();
    for (const what of ["delete", "duplicate"] as const)
      expect(await p.edit([p.at("<p>A"), p.at("<li")], { do: what })).toEqual({ error: expect.stringContaining("list") });
    expect(p.read()).toBe(was);
  });
});

describe("moving several", () => {
  const body = `${ABC}\n      <section>\n        <i>x</i>\n      </section>`;
  const order = (code: string) => [...code.matchAll(/<(?:p>(\w)|i>(\w)|(\/?section))/g)].map((m) => m[1] ?? m[2] ?? m[3]).join(" ");
  it("keeps their order, into a container and beside something", async () => {
    const p = app(body);
    await p.edit([p.at("<p>C"), p.at("<p>A")], { do: "move", to: p.at("<section"), position: "inside-end" });
    expect(order(p.read())).toBe("B section x A C /section");
    const q = app(body);
    await q.edit([q.at("<p>B"), q.at("<i>")], { do: "move", to: q.at("<p>A"), position: "before" });
    expect(order(q.read())).toBe("B x A C section /section");
  });
  it("gathers them beside one of themselves", async () => {
    const p = app(ABC);
    await p.edit([p.at("<p>A"), p.at("<p>C")], { do: "move", to: p.at("<p>C"), position: "after" });
    expect(order(p.read())).toBe("B A C");
  });
  it("refuses going inside themselves, staying put, another file, and names that don't exist there", async () => {
    const p = app({
      "src/B.tsx": "export default function B() {\n  return (\n    <div>\n      <b>b</b>\n    </div>\n  );\n}\n",
      "src/A.tsx": page(`${body}\n      <ul>{items.map((i) => <li key={i}><b>{i}</b><s>{i}</s></li>)}</ul>`),
    });
    const was = p.read();
    const to = (find: string, position: "after" | "inside-end", file?: string) => ({ do: "move" as const, to: p.at(find, {}, file), position });
    expect(await p.edit([p.at("<p>A"), p.at("<section")], to("<i>", "after"))).toEqual({ error: expect.stringContaining("inside themselves") });
    expect(await p.edit([p.at("<p>A"), p.at("<p>B")], to("<p>B", "after"))).toEqual({ error: expect.stringContaining("already there") });
    expect(await p.edit([p.at("<p>A"), p.at("<p>B")], to("<div", "inside-end", "src/B.tsx"))).toEqual({ error: expect.stringContaining("Group them first") });
    expect(await p.edit([p.at("<p>A"), p.at("<b>b", {}, "src/B.tsx")], { do: "delete" })).toEqual({ error: expect.stringContaining("different files") });
    expect(await p.edit([p.at("<b>{"), p.at("<s>")], to("<section", "inside-end"))).toEqual({ error: expect.stringContaining("It uses i") });
    expect(p.read()).toBe(was);
  });
});

describe("naming a layer", () => {
  it("writes, changes and takes away the name, and cleans it", async () => {
    const p = app('<p className="a">A</p>');
    const was = p.read();
    await p.edit([p.at("<p")], { do: "name", name: ' Intro "text" {x} ' });
    expect(p.read()).toContain('<p data-layer="Intro text x" className="a">');
    await p.edit([p.at("<p")], { do: "name", name: "Intro" });
    expect(p.read()).toContain('<p data-layer="Intro" className="a">');
    await p.edit([p.at("<p")], { do: "name", name: "" });
    expect(p.read()).toBe(was);
  });
});

describe("layout blocks", () => {
  it.each([
    ["row", "flex min-h-16 flex-wrap items-center gap-4"],
    ["column", "flex min-h-16 flex-col gap-4"],
    ["grid", "grid min-h-16 gap-4 sm:grid-cols-2"],
    ["section", "flex min-h-32 flex-col gap-4 px-4 py-8"],
  ] as const)("a %s starts empty, whatever other containers look like, and takes what's dropped in", async (kind, classes) => {
    const p = app('<div className="rounded bg-red-500 p-4">\n        <p>A</p>\n      </div>');
    p.write(await p.drop(kind, p.at("<div")));
    const tag = kind === "section" ? "section" : "div";
    expect(p.read()).toContain(`<${tag} className="${classes}"></${tag}>`);
    p.write(await p.drop("text", p.at(`<${tag} className="${classes}"`), "inside-end"));
    p.write(await p.drop("divider", p.at(`<${tag} className="${classes}"`), "inside-end"));
    expect(flat(p.read())).toMatch(new RegExp(`${classes}">\\s*<p[^>]*>New text[^<]*</p>\\s*<hr[^>]*/>\\s*</${tag}>`));
  });
  it("is a plain style without Tailwind, and can't go in a paragraph", async () => {
    const p = app({ "package.json": JSON.stringify({ name: "x", dependencies: { react: "19" } }), "src/A.tsx": page("<p>A</p>") });
    p.write(await p.drop("grid", p.at("<p>A")));
    expect(p.read()).toContain('style={{ display: "grid"');
    expect(await p.drop("row", p.at("<p>A"), "inside-end")).toMatchObject({ ok: false, error: expect.stringContaining("paragraph") });
  });
});
