import { describe, expect, it } from "vitest";
import { atPosition, cleanPosition, joining, NO_SIDE, respace } from "@point-edit/core";
import { moveJsx } from "../src/index";

describe("a place in empty space", () => {
  it("keeps only the classes a drop can have", () => {
    expect(cleanPosition("mt-6 md:mt-40 mx-auto w-fit block hidden md:hidden bg-[url(x)] tablet:mt-[400px]")).toBe("mt-6 md:mt-40 mx-auto w-fit block tablet:mt-[400px]");
    expect(cleanPosition('mt-6" onClick={x}')).toBe("");
  });

  it("keeps a distance from a side, and gives it up next to other parts", () => {
    const own = "rounded mt-10 md:ml-[136px] w-fit block";
    expect(cleanPosition("ml-auto md:mr-14 ml-10 self-end -ml-4 ml-[2em] w-fit")).toBe("ml-auto md:mr-14 ml-10 self-end w-fit");
    expect(atPosition(own, "mt-32 ml-auto md:mr-14 w-fit block")).toBe("rounded mt-32 ml-auto md:mr-14 w-fit block");
    expect(respace(own, joining(own, "", true)!)).toBe("rounded w-fit block");
    // A small margin of someone's own stays.
    expect(joining("ml-2 rounded", undefined, true)).toBeUndefined();
  });

  it("takes the place of the one before", () => {
    const first = atPosition("inline-flex rounded mt-2 px-4", "mt-6 md:mt-40 mx-auto w-fit flex");
    expect(first).toBe("rounded px-4 mt-6 md:mt-40 mx-auto w-fit flex");
    expect(atPosition(first, "mt-32 ml-auto w-fit flex")).toBe("rounded px-4 mt-32 ml-auto w-fit flex");
    // Written once, also when it's asked for twice.
    expect(atPosition(first, "mt-6 md:mt-40 mx-auto w-fit flex")).toBe(first);
  });

  it("is given up next to other parts", () => {
    const own = "rounded mt-6 md:mt-40 mx-auto w-fit";
    expect(respace(own, joining(own, "", true)!)).toBe("rounded w-fit");
    expect(respace(own, joining(own, "mt-3", false)!)).toBe("rounded mx-auto w-fit mt-3");
    expect(respace(own, joining(own, undefined, false)!)).toBe("rounded mx-auto w-fit mt-6");
    // What someone wrote stays: a card that's centered, and spacing that's a little larger on large screens.
    expect(joining("mx-auto max-w-lg", undefined, true)).toBeUndefined();
    expect(joining("mt-4 md:mt-8", undefined, true)).toBeUndefined();
    expect(respace("mt-4 md:mt-8 p-2", "mt-3")).toBe("md:mt-8 p-2 mt-3");
    expect(joining(own, "", true)).toBe(NO_SIDE);
  });

  it("goes on a part's own classes, or around a component", () => {
    const code = `export default function A() {\n  return (\n    <main>\n      <p className="mt-2">One</p>\n      <Card />\n      <b>Two</b>\n    </main>\n  );\n}\n`;
    const at = (text: string) => {
      const before = code.slice(0, code.indexOf(text)).split("\n");
      return { code, file: "A.tsx", at: { line: before.length, column: before[before.length - 1].length + 1 } };
    };
    const move = (what: string) => (moveJsx(at(what), at("<b>"), "after", false, undefined, { classes: "mt-6 md:mt-40" }) as { to: string }).to;
    expect(move("<p")).toMatch(/<b>Two<\/b>\s*<p className="mt-6 md:mt-40">One/);
    expect(move("<Card")).toMatch(/<b>Two<\/b>\s*<div className="mt-6 md:mt-40">\s*<Card \/>\s*<\/div>/);
  });
});
