import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { STANDARD, sizesOf, type Size } from "../src/overlay/compose/sizes";
import { lookAt, looksDiffer, pasteStyle, sameLook, setFill, setLook, SLOTS, styleOf, type Kind } from "../src/overlay/compose/look";

const names = ["xs", "sm", "base", "lg", "xl", "2xl", "4xl"];
const none = (list: string) => list.split(" ").map((n) => [n, null] as [string, null]);
const css = (list: string) => list.split(" ").map((n) => [n, n] as [string, string]);
const screens = {
  ...STANDARD,
  text: names.map((n) => [n, null] as [string, null]),
  radius: none("none sm md lg xl full"),
  weights: none("normal medium bold"),
  shadows: css("sm md lg none"),
  colors: css("white transparent inherit red-500 red-700 blue-500 slate-200"),
};
const [phone, tablet, desktop] = sizesOf(screens);
const all = (r: ReturnType<typeof setLook>) => ("why" in r ? r.why : r.classes.join(" "));
const set = (classes: string, kind: Kind, slots: string, value: string | null, size: Size | null) => all(setLook(classes.split(" ").filter(Boolean), kind, slots.split(" "), value, size, screens));

describe("sides that overlap", () => {
  it("changes the ones asked for and keeps the others", () => {
    expect(set("p-4", "padding", "pt", "2", null)).toBe("p-4 pt-2");
    expect(set("p-4 px-6", "padding", "pl", "8", null)).toBe("py-4 pr-6 pl-8");
    expect(set("px-6 py-2", "padding", "pt pb", "6", null)).toBe("p-6");
    expect(set("p-4 bg-white", "padding", "pl pr", "6", phone)).toBe("p-4 bg-white max-md:px-6");
    expect(set("p-4 md:px-8", "padding", "pl pr", "2", phone)).toBe("md:px-8 px-2 py-4");
    expect(set("mt-4 mx-auto", "margin", "mt", "-2", null)).toBe("mx-auto -mt-2");
    expect(set("gap-4", "gap", "gx", "2", desktop)).toBe("gap-4 lg:gap-x-2");
  });
  it("leaves a class it didn't have to touch just as it was written", () => {
    expect(set("pt-2 px-4 pb-2 md:p-6 hover:p-9", "padding", "pt pr pb pl", "8", desktop)).toBe("pt-2 px-4 pb-2 md:p-6 hover:p-9 lg:p-8");
    expect(set("p-4", "padding", "pt", "4", phone)).toBe("p-4");
  });
  it("takes it away", () => {
    expect(set("p-4 text-lg", "padding", "pt pr pb pl", null, null)).toBe("text-lg");
    expect(set("p-4 max-md:p-2", "padding", "pt pr pb pl", null, phone)).toBe("p-4 max-md:p-0");
    expect(set("p-4", "padding", "pt pr pb pl", null, phone)).toBe("p-4 max-md:p-0");
  });
  it("says why when it can't be sure", () => {
    expect(set("ps-4", "padding", "pl", "2", null)).toMatch(/reading direction/);
    expect(set("ps-4", "padding", "pt", "2", null)).toBe("ps-4 pt-2");
    expect(set("p-4!", "padding", "pt", "2", phone)).toMatch(/!important/);
    expect(set("pl-4! py-3", "padding", "pt", "12", null)).toBe("pb-3 pl-4! pt-12");
  });
});

describe("color, border and corners", () => {
  it("tells them from what's written alike", () => {
    const own = "text-lg text-red-500 text-center border border-red-500 border-dashed rounded-lg shadow-md shadow-red-500 bg-white bg-cover font-bold font-sans";
    expect(set(own, "color", "color", "blue-500", null)).toBe(own.replace(" text-red-500", "") + " text-blue-500");
    expect(set(own, "line", "line", "slate-200", null)).toBe(own.replace(" border-red-500", "") + " border-slate-200");
    expect(set(own, "border", "bt br bb bl", "2", null)).toBe(own.replace("border ", "") + " border-2");
    expect(set(own, "shadow", "shadow", "lg", null)).toBe(own.replace(" shadow-md", "") + " shadow-lg");
    expect(set(own, "weight", "weight", "medium", null)).toBe(own.replace(" font-bold", "") + " font-medium");
    expect(set(own, "background", "fill", "[#ff0000]", phone)).toBe(`${own} max-md:bg-[#ff0000]`);
    expect(lookAt(["bg-red-500/50", "hover:bg-white"], "background", 390, screens)).toEqual(["red-500/50"]);
  });
  it("changes one side or corner, and all of them", () => {
    expect(set("rounded-lg", "radius", "tl tr", "none", null)).toBe("rounded-lg rounded-t-none".replace("rounded-lg rounded-t-none", "rounded-t-none rounded-b-lg"));
    expect(set("rounded-t-lg", "radius", "tl tr br bl", "xl", null)).toBe("rounded-xl");
    expect(set("rounded", "radius", "tl", "full", null)).toBe("rounded rounded-tl-full");
    expect(set("border-b", "border", "bt br bb bl", "default", null)).toBe("border");
    expect(set("border", "border", "bb", "2", null)).toBe("border border-b-2");
    expect(set("border", "border", "bt br bb bl", null, phone)).toBe("border max-md:border-0");
    expect(set("border-s-2", "border", "bl", "4", null)).toMatch(/reading direction/);
  });
  it("puts a color in the place of a gradient", () => {
    const own = "bg-gradient-to-r from-red-500 to-blue-500 hover:from-red-700 text-white".split(" ");
    expect(all(setFill(own, "red-500", null, screens))).toBe("text-white bg-red-500");
    expect(all(setFill(own, "red-500", phone, screens))).toMatch(/All sizes/);
    expect(all(setFill([...own, "bg-clip-text"], "red-500", null, screens))).toMatch(/colors its text/);
  });
  it("copies how something looks, not where it is or how big", () => {
    const from = "flex h-10 w-full rounded-lg border-b bg-red-500 px-4 text-sm font-bold text-white hover:bg-red-700 group-hover:text-white md:text-lg mt-4 truncate".split(" ");
    const style = styleOf(from, screens);
    expect(style.join(" ")).toBe("rounded-lg border-b bg-red-500 px-4 text-sm font-bold text-white hover:bg-red-700 md:text-lg");
    expect(all(pasteStyle("ml-2 grid bg-white p-2 text-center text-blue-500 hover:bg-slate-200 shadow".split(" "), style, screens))).toBe(`ml-2 grid text-center ${style.join(" ")}`);
  });
});

describe("text", () => {
  it("tells a size from a color and an alignment", () => {
    const own = "text-lg text-red-500 text-center text-[var(--c)] text-shadow-lg";
    expect(set(own, "text", "text", "xl", null)).toBe("text-red-500 text-center text-[var(--c)] text-shadow-lg text-xl");
    expect(set(own, "align", "align", "right", phone)).toBe(`${own} max-md:text-right`);
    expect(lookAt(["text-[13px]", "md:text-lg/7"], "text", 390, screens)).toEqual(["[13px]"]);
    expect(lookAt(["text-[13px]", "md:text-lg/7"], "text", 800, screens)).toEqual(["lg/7"]);
    expect(lookAt(["text-mine"], "text", 390, screens)).toEqual([undefined]);
  });
  it("doesn't bring its line height to a size that has none, such as text-[13px]", () => {
    expect(set("text-[12px] md:text-[13px]", "text", "text", "4xl", phone)).toBe("text-[12px] md:text-[13px] max-md:text-4xl");
    expect(set("text-2xl md:text-4xl", "text", "text", "lg", phone)).toBe("md:text-4xl text-lg");
  });
  it("keeps a line height of its own in Tailwind 3", () => {
    const old = (c: string, size: Size | null) => all(setLook(c.split(" "), "text", ["text"], "lg", size, { ...screens, old: true }));
    expect(old("text-2xl leading-6", phone)).toBe("text-2xl leading-6 max-md:text-lg max-md:leading-6");
    expect(old("text-2xl leading-6", null)).toBe("leading-6 text-lg");
    expect(old("text-2xl", phone)).toBe("text-2xl max-md:text-lg");
  });
});

it("tells what differs, and gives one size what another has", () => {
  const own = "p-4 md:px-8 flex-col lg:flex-row".split(" ");
  expect(looksDiffer(own, "padding", screens)).toBe(true);
  expect(looksDiffer(own, "gap", screens)).toBe(false);
  expect(lookAt(own, "padding", 390, screens)).toEqual(["4", "4", "4", "4"]);
  expect(lookAt(own, "padding", 1440, screens)).toEqual(["4", "8", "4", "8"]);
  const same = sameLook(own, "padding", phone, desktop, screens);
  expect("classes" in same && looksDiffer(same.classes, "padding", screens)).toBe(false);
  const row = sameLook(own, "direction", tablet, desktop, screens);
  expect("classes" in row && lookAt(row.classes, "direction", 800, screens)).toEqual(["row"]);
});

/** The CSS Tailwind itself makes of the classes. */
async function cssOf(classes: string[]): Promise<string> {
  const root = path.dirname(createRequire(import.meta.url).resolve("tailwindcss/package.json"));
  const read = (id: string) => ({ path: id, base: root, content: fs.readFileSync(path.join(root, id.replace("tailwindcss/", "")), "utf8") });
  const tw = await compile('@import "tailwindcss/theme.css"; @import "tailwindcss/utilities.css";', { loadStylesheet: async (id) => read(id) });
  return tw.build(classes);
}

const LONG: Record<string, string[]> = {
  ...Object.fromEntries(["padding", "margin"].flatMap((p) => [[p, ["top", "right", "bottom", "left"].map((s) => `${p}-${s}`)], [`${p}-inline`, [`${p}-left`, `${p}-right`]], [`${p}-block`, [`${p}-top`, `${p}-bottom`]]])),
  gap: ["column-gap", "row-gap"],
  "border-width": ["top", "right", "bottom", "left"].map((s) => `border-${s}-width`),
  "border-inline-width": ["border-left-width", "border-right-width"],
  "border-block-width": ["border-top-width", "border-bottom-width"],
  "border-radius": ["top-left", "top-right", "bottom-right", "bottom-left"].map((c) => `border-${c}-radius`),
};

/** What a browser would come to: every property, at a width, by Tailwind's CSS and its order. */
function browser(css: string) {
  const rules = new Map<string, { order: number; from: number; to: number; sets: [string, string][] }>();
  const open: string[] = [];
  const clsOf = () => open.map((l) => /^\.((?:\\3\d ?|\\.|[^\s\\])+)$/.exec(l)?.[1]).find(Boolean);
  let order = 0;
  for (const line of css.replace(/([{;])\s*/g, "$1\n").split("\n").map((l) => l.trim()).filter(Boolean)) {
    if (line === "}") open.pop();
    else if (line.endsWith("{")) open.push(line.slice(0, -1).trim());
    else {
      const cls = clsOf();
      const m = /^([\w-]+)\s*:\s*(.+?);?$/.exec(line);
      if (!cls || !m) continue;
      const name = cls.replace(/\\3(\d) ?/g, "$1").replace(/\\/g, "");
      let [from, to] = [0, Infinity];
      const px = (n: string, unit: string) => Number(n) * (unit === "px" ? 1 : 16);
      for (const at of open) {
        for (const [, op, n, u] of at.matchAll(/\(width (>=|<) ([\d.]+)(rem|px)\)/g)) op === "<" ? (to = Math.min(to, px(n, u))) : (from = Math.max(from, px(n, u)));
        const old = /\(min-width: ([\d.]+)(px|rem)\)/g;
        for (const part of at.replace("@media", "").split(/\s+and\s+(?=\(|not)/)) for (const [, n, u] of part.matchAll(old)) (/not all/.test(at.split(part)[0] + part) ? (to = Math.min(to, px(n, u))) : (from = Math.max(from, px(n, u))));
      }
      const rule = rules.get(name) ?? { order: order++, from, to, sets: [] };
      rules.set(name, rule);
      for (const p of LONG[m[1]] ?? [m[1]]) rule.sets.push([p, m[2]]);
    }
  }
  return (classes: string[], at: number) => {
    const out: Record<string, string> = {};
    const on = classes.map((c) => {
      const r = rules.get(c);
      if (!r) throw new Error(`No CSS read for ${c}`);
      return r;
    });
    for (const r of on.filter((r) => r.from <= at && at < r.to).sort((a, b) => a.order - b.order)) for (const [p, v] of r.sets) out[p] = v;
    const line = out["line-height"];
    if (line?.startsWith("var(--tw-leading") && out["--tw-leading"]) out["line-height"] = out["--tw-leading"];
    delete out["--tw-leading"];
    return out;
  };
}

const PROPS: Record<string, string> = { pt: "padding-top", pr: "padding-right", pb: "padding-bottom", pl: "padding-left", mt: "margin-top", mr: "margin-right", mb: "margin-bottom", ml: "margin-left", gx: "column-gap", gy: "row-gap", text: "font-size", align: "text-align", dir: "flex-direction", cols: "grid-template-columns", items: "align-items", color: "color", weight: "font-weight", fill: "background-color", bt: "border-top-width", br: "border-right-width", bb: "border-bottom-width", bl: "border-left-width", line: "border-color", tl: "border-top-left-radius", tr: "border-top-right-radius", shadow: "--tw-shadow" };
const CORNER: Record<string, string> = { br: "border-bottom-right-radius", bl: "border-bottom-left-radius" };
const propOf = (kind: Kind, slot: string) => (kind === "radius" && CORNER[slot]) || PROPS[slot];
const WORDS: Record<Kind, string[]> = {
  padding: ["p-4", "p-2", "px-6", "px-2", "py-8", "pt-2", "pr-10", "pb-6", "pl-4"],
  margin: ["m-4", "mx-auto", "mx-6", "my-8", "-mt-2", "mt-4", "mr-10", "-mb-6", "ml-4"],
  gap: ["gap-4", "gap-2", "gap-x-6", "gap-y-8", "gap-x-2"],
  text: ["text-lg", "text-2xl", "text-sm", "text-[13px]", "text-xl/8", "leading-6", "leading-9", "text-red-500"],
  align: ["text-left", "text-center", "text-right", "text-red-500", "text-lg"],
  direction: ["flex-row", "flex-col", "flex-col-reverse"],
  columns: ["grid-cols-1", "grid-cols-2", "grid-cols-4"],
  items: ["items-start", "items-center", "items-end"],
  color: ["text-red-500", "text-white", "text-blue-500/50", "text-lg", "text-center"],
  weight: ["font-bold", "font-medium", "font-sans"],
  background: ["bg-red-500", "bg-white", "bg-[#123456]", "bg-cover"],
  border: ["border", "border-2", "border-x-4", "border-y", "border-t-2", "border-b", "border-l-4", "border-red-500"],
  line: ["border-red-500", "border-slate-200", "border-2"],
  radius: ["rounded", "rounded-lg", "rounded-t-xl", "rounded-r-sm", "rounded-b-md", "rounded-l-none", "rounded-tl-full", "rounded-br-lg", "rounded-tr-sm"],
  shadow: ["shadow-md", "shadow-lg", "shadow-none", "shadow-red-500"],
};
const VALUES: Record<Kind, string[]> = { padding: ["4", "12"], margin: ["4", "-3", "auto"], gap: ["4", "12"], text: ["lg", "4xl"], align: ["center", "right"], direction: ["row", "col"], columns: ["2", "3"], items: ["center", "stretch"], color: ["blue-500", "[#abcdef]"], weight: ["normal"], background: ["transparent", "blue-500"], border: ["default", "2"], line: ["white"], radius: ["none", "xl"], shadow: ["sm", "none"] };

const sampleOf = (kind: Kind, slot: string, value: string) => {
  const prefix = kind === "radius" ? `rounded-${slot}` : ({ gx: "gap-x", gy: "gap-y", align: "text", dir: "flex", cols: "grid-cols", color: "text", weight: "font", fill: "bg", bt: "border-t", br: "border-r", bb: "border-b", bl: "border-l", line: "border" }[slot] ?? slot);
  return value === "default" ? prefix : `${prefix}-${value}`.replace(/^(.*)--(\d)/, "-$1-$2");
};

it("sets just what was asked, at just those widths, going by Tailwind's own CSS", async () => {
  const w = Object.keys(STANDARD.names);
  const variants = ["", "", "", ...w, ...w.map((n) => `max-${n}`), ...w.flatMap((a, i) => w.slice(i + 1).map((b) => `${a}:max-${b}`))];
  let seed = 11;
  const pick = <T,>(from: readonly T[]) => from[(seed = (seed * 48271) % 2147483647) % from.length];
  const kinds = Object.keys(WORDS) as Kind[];
  const old = !(await cssOf(["max-md:p-4"])).includes("width <");
  const cases = Array.from({ length: 8000 }, () => {
    const kind = pick(kinds);
    const classes = [...new Set(Array.from({ length: pick([0, 1, 2, 3, 4, 5]) }, () => [pick(variants), pick(WORDS[kind])].filter(Boolean).join(":")))];
    const slots = SLOTS[kind].length === 1 ? SLOTS[kind] : pick([SLOTS[kind], [pick(SLOTS[kind])], kind === "gap" ? ["gy"] : [SLOTS[kind][0], SLOTS[kind][2]]]);
    const size = pick([phone, tablet, desktop, null]);
    const value = pick(VALUES[kind]);
    return { kind, classes, slots, size, value, done: setLook(classes, kind, slots, value, size, { ...screens, old }) };
  });
  const seen = browser(await cssOf([...new Set(cases.flatMap((c) => [...c.classes, ...c.classes.map((x) => x.replace(/^.*:/, "")), ...("classes" in c.done ? c.done.classes : []), sampleOf(c.kind, c.slots[0], c.value)]))]));
  const widths = [320, 390, ...Object.values(STANDARD.names).flatMap((x) => [x - 1, x]), 2000];
  let written = 0;
  let refused = 0;
  for (const { kind, classes, slots, size, value, done } of cases) {
    if ("why" in done) {
      refused++;
      continue;
    }
    // Two of the same kind for the same widths, such as `pt-2 pt-4`, have no winner to go by.
    const keys = (c: string) => c.replace(/[^:]*$/, "") + Object.keys(seen([c.replace(/^.*:/, "")], 390));
    const clash = new Set(classes.map(keys)).size < classes.length;
    if (clash) continue;
    written++;
    const sample = sampleOf(kind, slots[0], value);
    const want = seen([sample], 390)[propOf(kind, slots[0])];
    expect(want).toBeTruthy();
    for (const at of widths) {
      const [was, now] = [seen(classes, at), seen(done.classes, at)];
      const label = `${kind} ${slots} = ${value} for ${size?.name ?? "all"}: ${classes.join(" ")} → ${done.classes.join(" ")} at ${at}`;
      const inside = !size || (at >= size.from && at < size.to);
      const changed = new Set(inside ? slots.map((s) => propOf(kind, s)) : []);
      // A text size brings its line height, unless the part has one of its own.
      if (inside && kind === "text" && !(classes.some((c) => c.includes("leading-")) && size)) changed.add("line-height");
      // These two come with the class.
      if (inside && kind === "weight") changed.add("--tw-font-weight");
      if (inside && kind === "shadow") changed.add("box-shadow");
      for (const p of changed) if (!["line-height", "--tw-font-weight", "box-shadow"].includes(p)) expect(now[p], label).toBe(want);
      for (const p of new Set([...Object.keys(was), ...Object.keys(now)])) if (!changed.has(p) && !/^border(?:-\w+)*-style$/.test(p) && !(p === "line-height" && kind === "text" && inside)) expect(now[p], label).toBe(was[p]);
    }
  }
  expect(written).toBeGreaterThan(4000);
  expect(refused).toBeLessThan(old ? 80 : 10);
});
