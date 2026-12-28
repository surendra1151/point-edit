import { describe, expect, it } from "vitest";
import type { AppScreens, GroupLayout } from "@point-edit/core";
import { giveRow } from "../src/compose/aside.js";
import { moveJsx, type Spot } from "../src/compose/move.js";
import { placeJsx } from "../src/compose/place.js";
import { groupTag } from "../src/compose/several.js";
import { page, project } from "./project.js";

/** Dropped to the side of a part: it gets a row of its own, and the new part goes in there. */

const file = "src/A.tsx";
const screens: AppScreens = { names: { sm: 640, md: 768, lg: 1024, xl: 1280 } };
const ROW: GroupLayout = { flow: "row", gap: 16, align: "center", wrap: true };
const spot = (code: string, text: string): Spot => {
  const before = code.slice(0, code.indexOf(text));
  return { file, code, at: { line: before.split("\n").length, column: before.length - before.lastIndexOf("\n") } };
};
const row = (body: string, text: string, layout = ROW, also?: string, tailwind = true) => {
  const code = page(body);
  const done = giveRow(spot(code, text), layout, { tailwind, screens }, also ? spot(code, also) : undefined);
  if ("error" in done) throw new Error(done.error);
  return done;
};
const put = (body: string, text: string, layout = ROW, position: "before" | "after" = "after") => {
  const r = row(body, text, layout);
  const done = placeJsx(r.code, file, r.at, position, "<New />");
  if ("error" in done) throw new Error(done.error);
  return done.code;
};
const flat = (code: string) => code.replace(/\s+/g, " ");

describe("a row for the part and what goes to its side", () => {
  it("is written like a person would", () => {
    expect(put("<h2>A</h2>\n      <p>B</p>", "<h2>")).toContain(
      '      <div className="flex flex-wrap items-center gap-4">\n        <h2>A</h2>\n        <New />\n      </div>\n      <p>B</p>',
    );
    expect(flat(put("<h2>A</h2>", "<h2>", ROW, "before"))).toContain("gap-4\"> <New /> <h2>A</h2> </div>");
  });
  it("keeps what's inside in order, one step further in", () => {
    expect(put("<section>\n        <p>\n          x\n        </p>\n      </section>", "<section>")).toContain(
      "        <section>\n          <p>\n            x\n          </p>\n        </section>\n        <New />",
    );
  });
  it("takes over how the part sat in what's around it", () => {
    expect(flat(put('<p className="mt-4 text-lg first:mt-0 mx-2 hover:mt-1">B</p>', "<p"))).toContain(
      '<div className="mt-4 first:mt-0 flex flex-wrap items-center gap-4"> <p className="text-lg mx-2 hover:mt-1">B</p>',
    );
    expect(flat(put('<p className="flex-1">B</p>', "<p"))).toContain('<div className="flex-1 flex flex-wrap items-center gap-4"> <p>B</p>');
    // A component's own classes, and those worked out in code, stay.
    expect(flat(put('<Card className="mt-4" />', "<Card"))).toContain('<Card className="mt-4" />');
    expect(flat(put("<p className={a}>B</p>", "<p"))).toContain("<p className={a}>B</p>");
  });
  it("holds the whole condition, so the new part always shows", () => {
    expect(flat(put("{open && <p>B</p>}", "<p>"))).toContain('gap-4"> {open && <p>B</p>} <New /> </div>');
    expect(flat(put("{a ? <p>B</p> : <b>c</b>}", "<p>"))).toContain('gap-4"> {a ? <p>B</p> : <b>c</b>} <New /> </div>');
  });
  it("goes in every item of a list, and takes the key", () => {
    const code = put('{items.map((i) => (\n        <p key={i} className="a">{i}</p>\n      ))}', "<p");
    expect(flat(code)).toContain('<div key={i} className="flex flex-wrap items-center gap-4"> <p className="a">{i}</p> <New /> </div>');
  });
  it("leaves the lines of a text in backticks alone", () => {
    expect(put("<pre>{`a\n  b`}</pre>", "<pre>")).toContain("<pre>{`a\n  b`}</pre>");
  });
  it("follows a part that moves within the file, before or after", () => {
    for (const [body, moving] of [["<h2>A</h2>\n      <p>B</p>", "<p>"], ["<p>B</p>\n      <h2>A</h2>", "<p>"], ["<p>B</p><h2>A</h2>", "<p>"]]) {
      const r = row(body, "<h2>", ROW, moving);
      const done = moveJsx({ file, code: r.code, at: r.also! }, { file, code: r.code, at: r.at }, "after", false, "");
      if ("error" in done) throw new Error(done.error);
      expect(flat(done.to)).toContain('gap-4"> <h2>A</h2> <p>B</p> </div>');
      expect(done.to.match(/<p>/g)).toHaveLength(1);
    }
  });
});

describe("how it's laid out", () => {
  const tag = (layout: GroupLayout, s: AppScreens | undefined = screens, tailwind = true) => groupTag(layout, tailwind, s);
  it("goes under each other where there's no room, by the app's own names", () => {
    expect(tag({ flow: "row", gap: 16, align: "start", stack: 1280 })).toBe('<div className="flex flex-col md:flex-row md:items-start gap-4">');
    expect(tag({ flow: "grid", gap: 16, stack: 1280 })).toBe('<div className="grid md:grid-cols-2 gap-4">');
    expect(tag({ flow: "grid", gap: 16, stack: 1280 }, { names: { tab: 832, desk: 1200 } })).toContain("tab:grid-cols-2");
    // Seen at a size below that name, it has to be side by side there.
    expect(tag({ flow: "grid", gap: 16, stack: 700 })).toContain("sm:grid-cols-2");
  });
  it("is side by side on a phone when that's where it was put", () => {
    expect(tag({ flow: "row", gap: 16, align: "start", stack: 390 })).toBe('<div className="flex items-start gap-4">');
    expect(tag({ flow: "grid", gap: 16, stack: 390 })).toBe('<div className="grid grid-cols-2 gap-4">');
  });
  it("does without names, and without Tailwind", () => {
    expect(tag({ flow: "row", gap: 16, stack: 1280 }, { names: {}, why: "?" })).toBe(
      '<div className="grid grid-cols-[repeat(auto-fit,minmax(min(16rem,100%),1fr))] gap-4">',
    );
    expect(tag({ flow: "grid", gap: 16, stack: 1280 }, undefined, false)).toBe(
      '<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(16rem, 100%), 1fr))", gap: 16 }}>',
    );
  });
});

describe("through the service", () => {
  it("adds and moves to the side, in one change", async () => {
    const p = project({ [file]: page("<h2>A</h2>\n      <p>B</p>") });
    p.write(await p.compose.handle({ action: "element", element: { kind: "button" }, target: p.at("<h2>A"), position: "after", aside: ROW }));
    expect(flat(p.read())).toMatch(/items-center gap-4"> <h2>A<\/h2> <button[^]*<\/button> <\/div> <p>B/);
    p.write(await p.compose.handle({ action: "move", source: p.at("<p>B"), target: p.at("<h2>A"), position: "before", aside: { ...ROW, flow: "column", gap: 8, align: "start" }, spacing: "" }));
    expect(flat(p.read())).toContain('<div className="flex flex-col items-start gap-2"> <p>B</p> <h2>A</h2> </div> <button');
  });
});
