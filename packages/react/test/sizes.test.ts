import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { STANDARD, sameAs, setFor, showAt, sizeAt, sizesOf, switchTo, valueAt, type Prop } from "../src/overlay/compose/sizes";

const sizes = sizesOf(STANDARD);
const [phone, tablet, desktop] = sizes;
const set = (classes: string, prop: Prop, value: string | null, size: (typeof sizes)[number] | null) => {
  const r = setFor(classes.split(" ").filter(Boolean), prop, value, size, STANDARD);
  return "why" in r ? r.why : r.classes.join(" ");
};

describe("one size", () => {
  it("adds a class for it, and changes the one that's there for it already", () => {
    expect(set("p-2 w-40", "w", "w-72", phone)).toBe("p-2 w-40 max-md:w-72");
    expect(set("p-2 w-40 max-md:w-72", "w", "w-20", phone)).toBe("p-2 w-40 max-md:w-20");
    expect(set("w-40", "w", "w-72", tablet)).toBe("w-40 md:max-lg:w-72");
    expect(set("w-40", "w", "w-72", desktop)).toBe("w-40 lg:w-72");
    // Only the phone goes by the plain class here.
    expect(set("w-40 md:w-64", "w", "w-72", phone)).toBe("md:w-64 w-72");
    expect(set("w-40 md:w-64", "w", "w-72", desktop)).toBe("w-40 md:w-64 lg:w-72");
  });

  it("makes room when a class from another size reaches in", () => {
    expect(set("w-40 sm:w-64", "w", "w-72", phone)).toBe("md:w-64 max-md:w-72");
    expect(set("xl:w-64", "w", "w-72", desktop)).toBe("lg:w-72");
  });

  it("goes back to one class when all sizes agree again", () => {
    expect(set("w-40 max-md:w-72", "w", "w-40", phone)).toBe("w-40");
    expect(set("w-40 md:w-64 lg:w-80", "w", "w-20", null)).toBe("w-20");
  });

  it("keeps the height of a size-*, and what waits for a hover", () => {
    expect(set("size-8", "w", "w-72", phone)).toBe("size-8 max-md:w-72");
    expect(set("size-8 md:size-10", "w", "w-72", phone)).toBe("md:size-10 h-8 w-72");
    expect(set("w-40 hover:w-64 data-[a:b]:w-8 @md:w-9", "w", "w-72", null)).toBe("hover:w-64 data-[a:b]:w-8 @md:w-9 w-72");
  });

  it("says why when it can't be sure", () => {
    expect(set("w-40 min-[900px]:w-64", "w", "w-72", tablet)).toMatch(/min-\[900px\]/);
    expect(set("w-40!", "w", "w-72", phone)).toMatch(/!important/);
    expect(sizesOf({ names: { big: 5000 } })).toEqual([]);
  });

  it("goes by the app's own names", () => {
    const names = { names: { tab: 700, desk: 1100 } };
    expect(sizesOf(names).map((s) => s.from)).toEqual([0, 700, 1100]);
    expect(setFor(["w-4"], "w", "w-6", sizesOf(names)[0], names)).toEqual({ classes: ["w-4", "max-tab:w-6"] });
    expect(sizeAt(sizesOf(names), 1099)?.name).toBe("Tablet");
  });
});

it("takes away all that resizing one size added", () => {
  const same = (classes: string, size: (typeof sizes)[number]) => {
    const r = sameAs(classes.split(" "), size, desktop, STANDARD);
    return "why" in r ? r.why : r.classes.join(" ");
  };
  expect(same("flex-1 max-md:flex-none max-md:w-36", phone)).toBe("flex-1");
  expect(same("max-w-24 md:max-lg:max-w-none md:max-lg:w-32", tablet)).toBe("max-w-24");
  expect(same("size-20 md:size-28", phone)).toBe("w-28 h-28");
  expect(same("w-40 md:w-64", phone)).toBe("w-64");
  // The tablet still has the plain one.
  expect(same("w-40 lg:w-auto", phone)).toBe("w-40 lg:w-auto max-md:w-auto");
  expect(same("h-4 w-40 max-lg:h-8", phone)).toBe("h-4 w-40 max-lg:h-8 max-md:h-4");
});

describe("showing", () => {
  const show = (classes: string, size: (typeof sizes)[number], on: boolean) => {
    const r = showAt(classes.split(" "), size, on, STANDARD);
    return "why" in r ? r.why : r.classes.join(" ");
  };
  it("hides at one size and brings back exactly what it was", () => {
    for (const was of ["p-2", "p-2 flex", "flex md:grid", "block sm:flex lg:grid", "inline xl:hidden"])
      for (const size of sizes) {
        const hidden = show(was, size, false);
        const at = size.from || 390;
        expect(valueAt(hidden.split(" "), "display", at, STANDARD)).toBe("hidden");
        if (!was.includes("sm:") && !was.includes("xl:")) expect(show(hidden, size, true)).toBe(was);
      }
    expect(show("flex", phone, false)).toBe("flex max-md:hidden");
  });
  it("keeps how it's laid out when it's hidden everywhere", () => {
    const none = sizes.reduce((c, s) => show(c, s, false), "flex gap-2");
    expect(none).toContain("flex gap-2");
    expect(sizes.reduce((c, s) => show(c, s, true), none)).toBe("flex gap-2");
  });
  it("is switched off everywhere and on again as it was, whatever sizes it had", () => {
    const flip = (classes: string, on: boolean, size = desktop) => {
      const r = switchTo(classes.split(" "), on, size, STANDARD);
      return "why" in r ? r.why : r.classes.join(" ");
    };
    for (const was of ["p-2", "p-2 flex", "hidden md:flex", "block sm:flex lg:grid", "inline xl:hidden"]) {
      const off = flip(was, false);
      for (const at of [390, 700, 820, 1100, 1440]) expect(valueAt(off.split(" "), "display", at, STANDARD), was).toBe("hidden");
      if (was !== "inline xl:hidden") expect(flip(off, true)).toBe(was);
    }
    // The app hides it on a phone: on there shows it there too.
    expect(flip("hidden md:flex !hidden", true, phone)).toBe("flex");
    // Hidden size by size: on means on all of them.
    expect(flip(sizes.reduce((c, s) => show(c, s, false), "flex gap-2"), true)).toBe("flex gap-2");
    // One size on again, of something switched off.
    const one = show("flex !hidden", tablet, true).split(" ");
    expect([390, 820, 1440].map((at) => valueAt(one, "display", at, STANDARD))).toEqual(["hidden", "flex", "hidden"]);
    expect(flip("!flex", false)).toContain("!important");
  });
  it("shows what the app itself hid the way it looks elsewhere", () => {
    expect(show("hidden md:flex", phone, true)).toBe("flex");
    expect(show("hidden md:block", phone, true)).toBe("block");
    expect(show("md:hidden", desktop, true)).toBe("md:hidden lg:block");
  });
});

/** What Tailwind itself makes of the classes: which of them wins at a width. */
async function judge(all: string[]) {
  const root = path.dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json"));
  const read = (id: string) => ({ path: id, base: root, content: fs.readFileSync(path.join(root, id.replace("tailwindcss/", "")), "utf8") });
  const tw = await compile('@import "tailwindcss/theme.css"; @import "tailwindcss/utilities.css";', { loadStylesheet: async (id) => read(id) });
  const css = tw.build(all);
  const rule = new Map<string, { order: number; from: number; to: number }>();
  const open: string[] = [];
  for (const line of css.split("\n").map((l) => l.trim())) {
    if (line === "}") open.pop();
    if (!line.endsWith("{")) continue;
    open.push(line);
    const cls = /^\.(.+) \{$/.exec(line)?.[1];
    if (!cls) continue;
    let [from, to] = [0, Infinity];
    for (const [, op, n] of open.join(" ").matchAll(/\(width (>=|<) ([\d.]+)rem\)/g)) op === "<" ? (to = Math.min(to, Number(n) * 16)) : (from = Math.max(from, Number(n) * 16));
    rule.set(cls.replace(/\\3(\d) ?/g, "$1").replace(/\\/g, ""), { order: rule.size, from, to });
  }
  const lost = all.filter((c) => !rule.has(c));
  if (lost.length) throw new Error(`No CSS read for ${lost.slice(0, 5).join(" ")}`);
  return (classes: string[], prop: Prop, at: number) =>
    classes
      .filter((c) => (prop === "display" ? /(?:^|:)(?:hidden|flex|block)$/ : /(?:^|:)(?:w|size)-/).test(c))
      .map((c) => ({ c, ...rule.get(c)! }))
      .filter((c) => c.from <= at && at < c.to)
      .sort((a, b) => a.order - b.order)
      .at(-1)
      ?.c.replace(/^.*:/, "")
      .replace("size-", "w-");
}

it("changes nothing at any other width, going by Tailwind's own CSS", async () => {
  const names = Object.keys(STANDARD.names);
  const variants = ["", ...names, ...names.map((n) => `max-${n}`), ...names.flatMap((a, i) => names.slice(i + 1).map((b) => `${a}:max-${b}`))];
  const words = { w: ["w-4", "w-10", "size-8", "w-64"], display: ["hidden", "flex", "block"] };
  const wins = await judge([...variants.flatMap((v) => [...words.w, "w-72", ...words.display].map((b) => (v ? `${v}:${b}` : b)))]);
  // Both sides of every edge.
  const widths = [320, 390, ...Object.values(STANDARD.names).flatMap((w) => [w - 1, w]), 2000];
  let seed = 7;
  const pick = <T,>(from: T[]) => from[(seed = (seed * 48271) % 2147483647) % from.length];
  let written = 0;
  const refused: string[] = [];
  for (let i = 0; i < 6000; i++) {
    const prop = pick(["w", "display"] as const);
    const classes = [...new Set(Array.from({ length: pick([0, 1, 2, 3, 4]) }, () => [pick(variants), pick(words[prop])].filter(Boolean).join(":")))];
    // Two for the same widths have no winner of their own.
    if (new Set(classes.map((c) => c.replace(/[^:]*$/, ""))).size < classes.length) continue;
    const size = pick(sizes);
    const value = pick(prop === "w" ? ["w-72", "w-4"] : ["hidden", "flex"]);
    const r = prop === "display" ? showAt(classes, size, value !== "hidden", STANDARD) : setFor(classes, prop, value, size, STANDARD);
    if ("why" in r) {
      refused.push(classes.join(" "));
      continue;
    }
    written++;
    for (const at of widths) {
      const now = wins(r.classes, prop, at);
      const label = `${classes.join(" ")} → ${r.classes.join(" ")} (${size.name}, ${value}) at ${at}`;
      if (at < size.from || at >= size.to) expect(now, label).toBe(wins(classes, prop, at));
      else if (prop === "w" || value === "hidden") expect(now, label).toBe(value);
      else expect(now, label).not.toBe("hidden");
    }
  }
  expect(refused).toEqual([]);
  expect(written).toBeGreaterThan(4000);
});
