import type { AppScreens } from "@point-edit/core";
import { cutsOf, later, read, setFor, sizesOf, typical, valueAt, variantsFor, winner, written, type Cls, type Range, type Size, type Slot } from "./sizes";

/**
 * Spacing, text, color, border and arrangement by class. One class can set several things
 * (`p-4` all four sides) and several can overlap (`p-4 px-6 pt-2`), so they
 * are taken apart into one per side, changed there, and put together again.
 * What wasn't changed stays as it was, at every width.
 */

export type Kind = "padding" | "margin" | "gap" | "text" | "align" | "direction" | "columns" | "items" | "color" | "weight" | "background" | "border" | "line" | "radius" | "shadow";
type Slots = readonly string[];
export const SLOTS: Record<Kind, Slots> = {
  padding: ["pt", "pr", "pb", "pl"],
  margin: ["mt", "mr", "mb", "ml"],
  gap: ["gx", "gy"],
  text: ["text"],
  align: ["align"],
  direction: ["dir"],
  columns: ["cols"],
  items: ["items"],
  color: ["color"],
  weight: ["weight"],
  background: ["fill"],
  border: ["bt", "br", "bb", "bl"],
  /** The border's color. */
  line: ["line"],
  radius: ["tl", "tr", "br", "bl"],
  shadow: ["shadow"],
};
type Result = { classes: string[] } | { why: string };

const SIDES: Record<string, string> = { "": "trbl", x: "rl", y: "tb", t: "t", r: "r", b: "b", l: "l" };
const LENGTH = /^\[(?:length:|percentage:|-?[\d.]+(?:px|r?em|%|[sld]?v(?:w|h|min|max)|ch)\]|(?:clamp|calc|min|max)\()/;

/** `rounded` and `shadow`, without a name after them. */
export const PLAIN = "default";
const CORNERS: Record<string, string> = { "": "tl tr br bl", t: "tl tr", r: "tr br", b: "br bl", l: "tl bl", tl: "tl", tr: "tr", br: "br", bl: "bl" };
const COLORED = /^(?:\[(?:color:|#|var\(--|--|(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color(?:-mix)?)a?\()|\((?:color:)?--)/;
/** `brand/90`: a name of the theme's, or a color written out. */
function colorIn(value: string | undefined, { colors }: AppScreens): string | null {
  const name = value?.replace(/\/(?:[\w.%-]+|\[[^\]]*\]|\([^)]*\))$/, "");
  return name && (COLORED.test(name) || colors?.some(([n]) => n === name)) ? value! : null;
}

/** What a class without its variants sets, and to what; null when it's about something else. */
function meaning(kind: Kind, base: string, screens: AppScreens): { slots: Slots; value: string; /** Of two for as many corners, the one that wins. */ rank?: number } | "logical" | null {
  const one = (re: RegExp, slot: string) => {
    const m = re.exec(base);
    return m && { slots: [slot], value: m[1] };
  };
  switch (kind) {
    case "padding":
    case "margin": {
      const m = /^(-?)([pm])([xytrblse]?)-(.+)$/.exec(base);
      if (!m || m[2] !== kind[0]) return null;
      if (m[3] === "s" || m[3] === "e") return "logical";
      return { slots: [...SIDES[m[3]]].map((s) => m[2] + s), value: m[1] + m[4] };
    }
    case "gap": {
      const m = /^gap-(?:([xy])-)?(.+)$/.exec(base);
      return m && { slots: m[1] ? [`g${m[1]}`] : SLOTS.gap, value: m[2] };
    }
    case "text": {
      const m = /^text-(.+)$/.exec(base);
      if (!m) return null;
      const size = m[1].replace(/\/(?:[^\]/]+|\[[^\]]*\])$/, "");
      return LENGTH.test(size) || screens.text?.some(([n]) => n === size) ? { slots: SLOTS.text, value: m[1] } : null;
    }
    case "align":
      return one(/^text-(left|center|right|justify|start|end)$/, "align");
    case "direction":
      return one(/^flex-((?:row|col)(?:-reverse)?)$/, "dir");
    case "columns":
      return one(/^grid-cols-(.+)$/, "cols");
    case "items":
      return one(/^items-(.+)$/, "items");
    case "color":
    case "background":
    case "line": {
      const prefix = PREFIX[SLOTS[kind][0]];
      const value = base.startsWith(`${prefix}-`) ? colorIn(base.slice(prefix.length + 1), screens) : null;
      return value ? { slots: SLOTS[kind], value } : null;
    }
    case "weight": {
      const m = /^font-(.+)$/.exec(base);
      return m && (/^\[(?:weight:)?\d+\]$/.test(m[1]) || screens.weights?.some(([n]) => n === m[1])) ? { slots: SLOTS.weight, value: m[1] } : null;
    }
    case "border": {
      const m = /^border(?:-([xytrblse]))?(?:-(\d+|\[(?:length:)?[\d.]+px\]))?$/.exec(base);
      if (!m) return null;
      if (m[1] === "s" || m[1] === "e") return "logical";
      return { slots: [...SIDES[m[1] ?? ""]].map((s) => `b${s}`), value: m[2] ?? PLAIN };
    }
    case "radius": {
      const m = /^rounded(?:-(tl|tr|bl|br|ss|se|es|ee|[trblse]))?(?:-(.+))?$/.exec(base);
      if (!m) return null;
      if (m[1] && !CORNERS[m[1]]) return "logical";
      return { slots: CORNERS[m[1] ?? ""].split(" "), value: m[2] ?? PLAIN, rank: "trbl".indexOf(m[1] ?? "") };
    }
    case "shadow": {
      const m = /^shadow(?:-(.+))?$/.exec(base);
      const value = m && (m[1] ?? PLAIN);
      return value && (value === PLAIN || screens.shadows?.some(([n]) => n === value) || /^\[(?:-?[\d.]|inset)/.test(value)) ? { slots: SLOTS.shadow, value } : null;
    }
  }
}

const slotOf = (slot: string): Slot => `~${slot}~`;
const PREFIX: Record<string, string> = { text: "text", align: "text", dir: "flex", cols: "grid-cols", items: "items", color: "text", weight: "font", fill: "bg", line: "border", shadow: "shadow" };
const word = (prefix: string, value: string) => (value === PLAIN ? prefix : value.startsWith("-") ? `-${prefix}-${value.slice(1)}` : `${prefix}-${value}`);

/** The fewest classes that set these: `px-4 py-2`, or `p-4 pt-2`. */
function together(kind: Kind, of: Map<string, string>): string[] {
  const slots = SLOTS[kind];
  const at = (s: string) => of.get(s);
  if (kind === "gap") {
    const [x, y] = slots.map(at);
    if (x && x === y) return [word("gap", x)];
    return [x && word("gap-x", x), y && word("gap-y", y)].filter((c) => c !== undefined);
  }
  if (kind === "radius" || kind === "border") return edges(kind, of);
  if (kind !== "padding" && kind !== "margin") return [...of].map(([s, v]) => word(PREFIX[s], v));
  const letter = kind[0];
  const [t, r, b, l] = slots.map(at);
  const all = [t, r, b, l];
  for (const v of all) {
    if (!v || !all.every(Boolean) || all.filter((o) => o === v).length < 3) continue;
    return [word(letter, v), ...slots.flatMap((s) => (at(s) === v ? [] : [word(s, at(s)!)]))];
  }
  const out: string[] = [];
  if (l && l === r) out.push(word(`${letter}x`, l));
  if (t && t === b) out.push(word(`${letter}y`, t));
  for (const s of slots) {
    const v = at(s);
    if (v && !(s.endsWith("r") || s.endsWith("l") ? l === r : t === b)) out.push(word(s, v));
  }
  return out;
}

/** `rounded-lg rounded-t-none`, or `border border-b-2`: one for all, one for two that go together, one each. */
function edges(kind: "radius" | "border", of: Map<string, string>): string[] {
  const prefix = kind === "radius" ? "rounded" : "border";
  const slots = SLOTS[kind];
  const values = slots.map((s) => of.get(s));
  const most = values.find((v) => v && values.filter((o) => o === v).length >= 3);
  const out = most && values.every(Boolean) ? [word(prefix, most)] : [];
  const left = new Set(slots.filter((s) => of.has(s) && (!out.length || of.get(s) !== most)));
  const pairs: [string, string[]][] = kind === "radius" ? ["t", "b", "l", "r"].map((s) => [s, CORNERS[s].split(" ")]) : [["x", ["bl", "br"]], ["y", ["bt", "bb"]]];
  for (const [side, both] of pairs) {
    if (!both.every((s) => left.has(s)) || of.get(both[0]) !== of.get(both[1])) continue;
    out.push(word(`${prefix}-${side}`, of.get(both[0])!));
    both.forEach((s) => left.delete(s));
  }
  for (const s of left) out.push(word(`${prefix}-${kind === "radius" ? s : s[1]}`, of.get(s)!));
  return out;
}

type Apart = { classes: string[]; groups: Map<string, { from: string[]; to: string[] }>; logical: boolean };

/** `md:px-4` as `md:~pr~4 md:~pl~4`, where of those for the same widths the one for fewer sides counts. */
function apart(classes: string[], kind: Kind, screens: AppScreens): Apart {
  const groups: Apart["groups"] = new Map();
  const found = new Map<string, { slots: Slots; value: string; rank?: number; bang: boolean }[]>();
  const others: string[] = [];
  let logical = false;
  for (const raw of classes) {
    const c = read(raw, screens.names);
    const m = c && meaning(kind, c.base, screens);
    if (m === "logical") logical = true;
    if (!c || !m || m === "logical") {
      others.push(raw);
      continue;
    }
    const group = groups.get(c.variants) ?? { from: [], to: [] };
    group.from.push(raw);
    groups.set(c.variants, group);
    found.set(c.variants, [...(found.get(c.variants) ?? []), { ...m, bang: c.important }]);
  }
  for (const [variants, list] of found) {
    const group = groups.get(variants)!;
    for (const slot of SLOTS[kind]) {
      const on = list.filter((m) => m.slots.includes(slot));
      const top = on.filter((m) => m.bang === on.some((o) => o.bang));
      const fewest = Math.min(...top.map((m) => m.slots.length));
      const last = Math.max(...top.filter((m) => m.slots.length === fewest).map((m) => m.rank ?? 0));
      for (const m of top) if (m.slots.length === fewest && (m.rank ?? 0) === last) group.to.push(written(variants, `${slotOf(slot)}${m.value}${m.bang ? "!" : ""}`));
    }
    group.to = [...new Set(group.to)];
  }
  return { classes: [...others, ...[...groups.values()].flatMap((g) => g.to)], groups, logical };
}

const SLOT = /~(\w+)~(.+)$/;
/** Back to real classes. A group nothing changed in keeps the ones it had, as they were written. */
function rejoin(before: string[], { groups }: Apart, after: string[], kind: Kind): string[] {
  const now = new Map<string, string[]>();
  const plain: string[] = [];
  for (const raw of after) {
    const m = SLOT.exec(raw);
    if (!m) {
      plain.push(raw);
      continue;
    }
    const variants = raw.slice(0, Math.max(0, m.index - 1));
    now.set(variants, [...(now.get(variants) ?? []), raw]);
  }
  const kept = new Set(plain);
  const added: string[] = [];
  for (const [variants, list] of now) {
    const was = groups.get(variants);
    if (was && was.to.length === list.length && list.every((c) => was.to.includes(c))) {
      was.from.forEach((c) => kept.add(c));
      continue;
    }
    const parts = list.map((c) => SLOT.exec(c)!);
    const bang = (v: string) => v.endsWith("!");
    // Set twice for the same widths, or some of it with !important: not to be put together.
    const loose = new Set(parts.map((p) => p[1])).size < parts.length || parts.some((p) => bang(p[2]));
    const words = loose
      ? parts.flatMap((p) => together(kind, new Map([[p[1], p[2].replace(/!$/, "")]])).map((w) => (!bang(p[2]) ? w : was?.from.some((c) => c.endsWith("!")) ? `${w}!` : `!${w}`)))
      : together(kind, new Map(parts.map((p) => [p[1], p[2]])));
    for (const w of words) added.push(written(variants, w));
  }
  return [...new Set([...before.filter((c) => kept.has(c)), ...added])];
}

/** What each side has at a width. */
export function lookAt(classes: string[], kind: Kind, at: number, screens: AppScreens): (string | undefined)[] {
  const parts = apart(classes, kind, screens).classes;
  return SLOTS[kind].map((s) => valueAt(parts, slotOf(s), at, screens)?.replace(SLOT, "$2"));
}

/** Whether it isn't the same on every screen size. */
export const looksDiffer = (classes: string[], kind: Kind, screens: AppScreens) =>
  new Set(sizesOf(screens).map((s) => lookAt(classes, kind, typical(s), screens).join())).size > 1;

const NOTHING: Partial<Record<Kind, string>> = { padding: "0", margin: "0", gap: "0", direction: "row", columns: "none", items: "stretch", align: "start", color: "inherit", background: "transparent", border: "0", radius: "none", shadow: "none" };

/**
 * The classes with something set for some widths (all, for a null range).
 * Without a value nothing is set there; for one size that can take a class
 * that says so, such as `max-md:p-0`.
 */
export function setLook(classes: string[], kind: Kind, slots: Slots, value: string | null, range: Range | null, screens: AppScreens): Result {
  const parts = apart(classes, kind, screens);
  if (parts.logical && slots.some((s) => /[rl]$/.test(s))) return { why: "Its sides are set by reading direction here, such as ps-4, so change it in the code" };
  const attempt = (keep: boolean): Result => {
    let now = parts.classes;
    for (const slot of slots) {
      const set = (v: string | null) => setFor(now, slotOf(slot), v === null ? null : `${slotOf(slot)}${v}`, range, screens, keep);
      let done = set(value);
      if ("why" in done && value === null && range && NOTHING[kind]) done = set(NOTHING[kind]);
      if ("why" in done) return done;
      now = done.classes;
    }
    return { classes: rejoin(classes, parts, now, kind) };
  };
  if (kind !== "text" || !range) return attempt(false);
  for (const keep of [false, true]) {
    const done = attempt(keep);
    if ("why" in done) return done;
    const now = screens.old ? withLeading(classes, done.classes, range, screens) : done.classes;
    if (now && sameLines(classes, now, range, screens)) return { classes: now };
  }
  return { why: "Its line height would change at other sizes too, so change it in the code" };
}

/** What sets the line height at a width: a `leading-*`, or a text size that comes with one. */
function lineAt(classes: string[], screens: AppScreens): { cuts: number[]; at: (width: number) => string | undefined } {
  const lines: Cls[] = [];
  const texts: Cls[] = [];
  for (const raw of classes) {
    const c = read(raw, screens.names);
    const size = c && meaning("text", c.base, screens);
    if (c?.base.startsWith("leading-")) lines.push(c);
    // `text-[13px]` leaves it as it is, and so may one of the app's own.
    else if (c && size && size !== "logical" && (size.value.includes("/") || !LENGTH.test(size.value))) texts.push(c);
  }
  return {
    cuts: cutsOf([...lines, ...texts]),
    at: (width) => {
      const [line, text] = [winner(lines, width), winner(texts, width)];
      if (!line || !text) return (line ?? text)?.base;
      const own = later(line, text) >= 0;
      // From Tailwind 4 on, a `leading-*` counts over the one a text size brings.
      return own || (!screens.old && !text.base.includes("/")) ? line.base : text.base;
    },
  };
}

/** Whether the line height is the same as before at every other width. */
function sameLines(before: string[], after: string[], range: Range, screens: AppScreens): boolean {
  const [was, now] = [lineAt(before, screens), lineAt(after, screens)];
  return [...was.cuts, ...now.cuts, range.from, range.to].every((w) => w === Infinity || (w >= range.from && w < range.to) || was.at(w) === now.at(w));
}

/** Tailwind 3: `max-md:text-lg` would bring its own line height over a plain `leading-6`. Null when that can't be written. */
function withLeading(before: string[], after: string[], range: Range, screens: AppScreens): string[] | null {
  const [was, now] = [lineAt(before, screens), lineAt(after, screens)];
  const cuts = cutsOf([range, ...was.cuts.map((from) => ({ from, to: Infinity })), ...now.cuts.map((from) => ({ from, to: Infinity }))]);
  const lost = (at: number | undefined) => {
    const line = at === undefined ? undefined : was.at(at);
    return line?.startsWith("leading-") && now.at(at!) !== line ? line : undefined;
  };
  const added: string[] = [];
  let from: number | null = null;
  for (const [i, at] of cuts.entries()) {
    const line = lost(at);
    if (!line) continue;
    from ??= at;
    if (lost(cuts[i + 1]) === line) continue;
    const variants = variantsFor({ from, to: cuts[i + 1] ?? Infinity }, screens.names);
    if (variants === null) return null;
    added.push(written(variants, line));
    from = null;
  }
  return [...after, ...added];
}

/** One screen size gets what another has. */
export function sameLook(classes: string[], kind: Kind, size: Size, as: Size, screens: AppScreens): Result {
  let now = classes;
  const want = lookAt(classes, kind, typical(as), screens);
  for (const [i, slot] of SLOTS[kind].entries()) {
    const done = setLook(now, kind, [slot], want[i] ?? null, size, screens);
    if ("why" in done) return done;
    now = done.classes;
  }
  return { classes: now };
}

const GRADIENT = /^(?:bg-(?:gradient|linear|radial|conic)(?:-|$)|(?:from|via|to)-)/;
/** Without its variants, whatever they are: `hover:bg-white!` is `bg-white`. */
const baseOf = (raw: string) => raw.slice(raw.replace(/\[[^\]]*\]|\([^)]*\)/g, (b) => "_".repeat(b.length)).lastIndexOf(":") + 1).replace(/^!|!$/g, "");
export const hasGradient = (classes: string[]) => classes.some((c) => c === baseOf(c) && GRADIENT.test(c) && c.startsWith("bg-"));

/** A color behind it, which a gradient would hide. */
export function setFill(classes: string[], value: string | null, range: Range | null, screens: AppScreens): Result {
  const gradient = classes.filter((c) => GRADIENT.test(baseOf(c)));
  if (!gradient.length) return setLook(classes, "background", SLOTS.background, value, range, screens);
  if (classes.some((c) => baseOf(c) === "bg-clip-text")) return { why: "The gradient colors its text, so change it in the code" };
  if (range) return { why: "It has a gradient on every size. Pick All sizes to replace it" };
  // Those for a state go too: half a gradient on hover would look broken.
  return setLook(classes.filter((c) => !gradient.includes(c)), "background", SLOTS.background, value, range, screens);
}

const STYLED: Kind[] = ["color", "weight", "text", "background", "border", "line", "radius", "shadow", "padding"];
const MORE = /^(?:font|leading|tracking|ring|inset-ring|outline|opacity|decoration|underline-offset|backdrop|transition|duration|ease|shadow|bg-clip)(?:-|$)|^(?:underline|no-underline|line-through|overline|italic|not-italic|uppercase|lowercase|capitalize|normal-case|antialiased)$|^(?:p|border|rounded)-?[a-z]*-/;
/** Whether a class is about how something looks, not where it is or how big. One that waits for what's around it isn't. */
const styles = (raw: string, screens: AppScreens) => {
  const base = baseOf(raw);
  if (/(?:^|:)(?:group|peer|in)-/.test(raw)) return false;
  return GRADIENT.test(base) || MORE.test(base) || STYLED.some((k) => meaning(k, base, screens) !== null);
};
/** What Copy style takes along: its colors, type, border, corners, shadow and padding, also on hover and for each screen size. */
export const styleOf = (classes: string[], screens: AppScreens) => classes.filter((c) => styles(c, screens));
/** The classes with another part's style in the place of its own. */
export const pasteStyle = (classes: string[], style: string[], screens: AppScreens): Result => ({ classes: [...new Set([...classes.filter((c) => !styles(c, screens)), ...style])] });
