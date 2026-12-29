import { describe, expect, it } from "vitest";
import { moveJsx } from "../src/index";
import { keptOut } from "../src/compose/move";

const CARD = `import { Star } from "lucide-react";
import Badge from "./ui/Badge";

const NAV = ["a"];

export default function Card({ plan }: { plan: string }) {
  return (
    <section>
      <h2>Title</h2>
      <p>Body</p>
      <div className="row">
        <Star />
        <Badge />
      </div>
      {plan && <em>{plan}</em>}
      <ul>
        {NAV.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </section>
  );
}
`;
const OTHER = `export default function Other() {
  return (
    <main>
      <h1>Other</h1>
    </main>
  );
}
`;
/** Line and column (1-based) of the first match. */
const at = (code: string, text: string) => {
  const i = code.indexOf(text);
  const before = code.slice(0, i).split("\n");
  return { line: before.length, column: before[before.length - 1].length + 1 };
};
const card = (text: string) => ({ code: CARD, file: "src/Card.tsx", at: at(CARD, text) });
const other = (text: string, file = "src/pages/Other.tsx") => ({ code: OTHER, file, at: at(OTHER, text) });
const ok = (r: ReturnType<typeof moveJsx>) => {
  if ("error" in r) throw new Error(r.error);
  return r;
};

describe("keptOut", () => {
  it("says what keeps a part out of a container, before it's dropped", () => {
    expect(keptOut(card("<p>"), card("<div"))).toBeNull();
    expect(keptOut(card("<p>"), card("<section"))).toBeNull();
    // Already the last one there: that's no reason it can't be there.
    expect(keptOut(card("<Badge"), card("<div"))).toBeNull();
    expect(keptOut(card("{plan && <em"), other("<main"))).toBeNull();
    expect(keptOut(card("<em>"), other("<main"))).toBe("It uses plan, which doesn't exist there.");
    expect(keptOut(card("<li"), card("<div"))).toContain("made from a list");
    // Nothing to say about what isn't there anymore.
    expect(keptOut({ ...card("<p>"), at: { line: 999, column: 1 } }, card("<div"))).toBeNull();
    expect(keptOut(card("<p>"), { ...other("<main"), code: "const" })).toBeNull();
  });
});

describe("moveJsx", () => {
  it("reorders within a file, up and down, leaving no gaps", () => {
    const up = ok(moveJsx(card("<p>"), card("<h2>"), "before", false)).to;
    expect(up).toContain("    <section>\n      <p>Body</p>\n      <h2>Title</h2>\n      <div");
    const down = ok(moveJsx(card("<h2>"), card("<p>"), "after", false)).to;
    expect(down).toBe(up);
  });

  it("re-indents multi-line code and keeps its children", () => {
    const r = ok(moveJsx(card('<div className="row">'), card("<h2>"), "before", false)).to;
    expect(r).toContain('<section>\n      <div className="row">\n        <Star />\n        <Badge />\n      </div>\n      <h2>');
    const nested = ok(moveJsx(card("<p>"), card('<div className="row">'), "inside-end", false)).to;
    expect(nested).toContain("        <Badge />\n        <p>Body</p>\n      </div>");
    expect(nested).not.toContain("</h2>\n\n");
  });

  it("moves a condition with its element, and refuses no-ops, itself, and outer elements", () => {
    const r = ok(moveJsx(card("<em>"), card("<h2>"), "before", false)).to;
    expect(r).toContain("<section>\n      {plan && <em>{plan}</em>}\n      <h2>");
    expect(moveJsx(card("<p>"), card("<h2>"), "after", false)).toEqual({ error: "It's already there." });
    expect(moveJsx(card('<div className="row">'), card("<Star />"), "after", false)).toMatchObject({
      error: expect.stringContaining("inside itself"),
    });
    expect(moveJsx(card("<section>"), card("<p>"), "after", false)).toMatchObject({
      error: expect.stringContaining("outer element"),
    });
    expect(moveJsx(card("<li "), card("<h2>"), "after", false)).toMatchObject({
      error: expect.stringContaining("made from a list"),
    });
  });

  it("takes imports to another file, with the path fixed, and drops them where they're unused", () => {
    const r = ok(moveJsx(card('<div className="row">'), other("<h1>"), "after", false));
    expect(r.to).toContain('import { Star } from "lucide-react";');
    expect(r.to).toContain('import Badge from "../ui/Badge";');
    expect(r.to).toContain('<h1>Other</h1>\n      <div className="row">\n        <Star />');
    expect(r.from).not.toContain("Star");
    expect(r.from).not.toContain("Badge");
    const copy = ok(moveJsx(card("<Star />"), other("<h1>"), "before", true));
    expect(copy.from).toBeUndefined();
  });

  it("refuses when a variable wouldn't exist there, but keeps a list's own item", () => {
    expect(moveJsx(card("<em>"), other("<h1>"), "after", false)).toMatchObject({ locals: ["plan"] });
    expect(moveJsx(card("<ul>"), other("<h1>"), "after", true)).toMatchObject({ locals: ["NAV"] });
    expect(moveJsx(card("<li "), card("<p>"), "after", true)).toMatchObject({ locals: ["n"] });
    expect(ok(moveJsx(card("<ul>"), card("<p>"), "before", false)).to).toContain("NAV.map");
  });
});
