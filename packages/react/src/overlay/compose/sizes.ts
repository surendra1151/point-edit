import type { AppScreens } from "@point-edit/core";

/**
 * Tailwind classes that count at some widths only, such as `md:w-64` or
 * `max-md:hidden`: which one wins where, and how to change one screen size
 * and leave the others exactly as they are.
 */

export type SizeName = "Phone" | "Tablet" | "Desktop";
/** From a width up to, and not including, another. */
export type Range = { from: number; to: number };
export type Size = Range & { name: SizeName };
export type Prop = Sized | Slot;
type Sized = "w" | "h" | "min-w" | "min-h" | "max-w" | "max-h" | "flex" | "display";
/** One thing a class such as `px-4` sets, taken apart in look.ts: `~pl~4` and `~pr~4`. */
export type Slot = `~${string}~`;
export type Change = { add: string[]; remove: string[] };

export const STANDARD: AppScreens = { names: { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 } };

const DISPLAY = /^(?:block|inline-block|inline|flex|inline-flex|grid|inline-grid|hidden|contents|table|flow-root|list-item)$/;
const PROPS: Record<Sized, RegExp> = {
  w: /^(?:w|size)-/,
  h: /^(?:h|size)-/,
  "min-w": /^min-w-/,
  "min-h": /^min-h-/,
  "max-w": /^max-w-/,
  "max-h": /^max-h-/,
  flex: /^(?:flex-(?:1|auto|initial|none)|grow|basis-.+)$/,
  display: DISPLAY,
};

export type Cls = Range & { raw: string; variants: string; base: string; important: boolean; /** A width written out, such as `min-[900px]:`. */ exact: boolean };

/** A class with the widths it counts at; null when it also waits for something else, such as `hover:`. */
export function read(raw: string, names: AppScreens["names"]): Cls | null {
  // Not a colon in brackets, as in `w-[calc(var(--a:1))]`.
  const at = raw.replace(/\[[^\]]*\]|\([^)]*\)/g, (b) => "_".repeat(b.length)).lastIndexOf(":");
  const variants = raw.slice(0, Math.max(0, at));
  const word = raw.slice(at + 1);
  let [from, to, exact] = [0, Infinity, false];
  for (const v of variants ? variants.split(":") : []) {
    const own = /^(min|max)-\[([\d.]+)(px|rem|em)\]$/.exec(v);
    if (own) {
      const width = Number(own[2]) * (own[3] === "px" ? 1 : 16);
      if (own[1] === "min") from = Math.max(from, width);
      else to = Math.min(to, width);
      exact = true;
    } else if (Object.hasOwn(names, v)) from = Math.max(from, names[v]);
    else if (v.startsWith("min-") && Object.hasOwn(names, v.slice(4))) from = Math.max(from, names[v.slice(4)]);
    else if (v.startsWith("max-") && Object.hasOwn(names, v.slice(4))) to = Math.min(to, names[v.slice(4)]);
    else return null;
  }
  return { raw, variants, base: word.replace(/^!|!$/g, ""), important: /^!|!$/.test(word), exact, from, to };
}

/** Later in Tailwind's stylesheet, so it wins: more from the right, then narrower; `w-` after `size-`. */
export const later = (a: Cls, b: Cls) =>
  Number(a.important) - Number(b.important) || a.from - b.from || (a.to === b.to ? 0 : b.to - a.to) || Number(!a.base.startsWith("size-")) - Number(!b.base.startsWith("size-"));
export const winner = (list: Cls[], at: number) => list.filter((c) => c.from <= at && at < c.to).sort(later).at(-1);

export const written = (variants: string, base: string) => (variants ? `${variants}:${base}` : base);
/** The variants for a stretch of widths; null when the app has no names for it. */
export function variantsFor({ from, to }: Range, names: AppScreens["names"]): string | null {
  const named = (px: number) => Object.keys(names).find((n) => names[n] === px);
  const [low, high] = [from ? named(from) : "", to === Infinity ? "" : named(to)];
  if (low === undefined || high === undefined) return null;
  return [low, high && `max-${high}`].filter(Boolean).join(":");
}

const sets = (prop: Prop, base: string) => (prop.startsWith("~") ? base.startsWith(prop) : PROPS[prop as Sized].test(base));
const of = (classes: string[], prop: Prop, names: AppScreens["names"]) =>
  classes.flatMap((raw) => {
    const c = read(raw, names);
    return c && sets(prop, c.base) ? [c] : [];
  });
/** `size-8` sets the width like `w-8` does. */
const meant = (c: Cls | undefined, prop: Prop) => c && (prop === "w" || prop === "h" ? c.base.replace(/^size-/, `${prop}-`) : c.base);

/** What the classes set at a width: `w-40`, or undefined for nothing. */
export const valueAt = (classes: string[], prop: Prop, at: number, { names }: AppScreens) => meant(winner(of(classes, prop, names), at), prop);

/** Phone, Tablet and Desktop as this app divides them; empty when it has no widths of that kind. */
export function sizesOf({ names }: AppScreens): Size[] {
  const all = Object.values(names).sort((a, b) => a - b);
  const tablet = names.md ?? all.find((w) => w >= 600 && w <= 900);
  const desktop = names.lg ?? all.find((w) => w > (tablet ?? 0) && w >= 900 && w <= 1300);
  if (!tablet || !desktop || tablet >= desktop) return [];
  return [
    { name: "Phone", from: 0, to: tablet },
    { name: "Tablet", from: tablet, to: desktop },
    { name: "Desktop", from: desktop, to: Infinity },
  ];
}
export const sizeAt = (sizes: Size[], width: number) => sizes.find((s) => width >= s.from && width < s.to);

/** Every width at which a different class may win. */
export const cutsOf = (list: Range[]) => [...new Set([0, ...list.flatMap((c) => [c.from, c.to])])].filter((w) => w !== Infinity).sort((a, b) => a - b);

/**
 * The classes with one thing set at some widths (all, for a null range), and
 * the same as before at every other width. A null value sets nothing there.
 * With `keep`, a class for more widths than these stays, for what else it sets.
 */
export function setFor(classes: string[], prop: Prop, value: string | null, range: Range | null, { names }: AppScreens, keep = false): { classes: string[] } | { why: string } {
  const all = of(classes, prop, names);
  const others = classes.filter((c) => !all.some((a) => a.raw === c));
  const done = (list: Cls[]) => {
    // Half of a `size-8` that goes is still wanted.
    const other = prop === "w" ? "h" : "w";
    const halves = all.flatMap((c) => {
      if (!c.base.startsWith("size-") || list.some((l) => l.raw === c.raw)) return [];
      const half = c.base.replace("size-", `${other}-`);
      const has = others.some((o) => o.startsWith(written(c.variants, `${other}-`)));
      return has ? [] : [written(c.variants, c.important ? `${half}!` : half)];
    });
    const kept = new Set(list.map((c) => c.raw));
    return { classes: [...new Set([...classes.filter((c) => !all.some((a) => a.raw === c) || kept.has(c)), ...halves, ...kept])] };
  };
  const fresh = (variants: string, base: string): Cls => read(written(variants, base), names)!;
  if (!range) return done(value ? [all.find((c) => c.raw === value) ?? fresh("", value)] : []);

  const cuts = cutsOf([...all, range]);
  const inside = (at: number) => at >= range.from && at < range.to;
  const wanted = cuts.map((at) => (inside(at) ? (value ?? undefined) : meant(winner(all, at), prop)));
  const right = (list: Cls[]) =>
    cuts.every((at, i) => {
      const top = winner(list, at);
      if (meant(top, prop) !== wanted[i]) return false;
      // Two for the same widths, such as `md:flex md:hidden`: which one wins isn't ours to guess.
      const known = (c: Cls) => all.some((a) => a.raw === c.raw);
      return !top || !list.some((c) => c !== top && (inside(at) || !known(c) || !known(top)) && c.from <= at && at < c.to && !later(c, top) && c.base !== top.base);
    });
  if (right(all)) return { classes };
  if (all.some((c) => c.important)) return { why: "It's set with !important here, so change it in the code" };
  if (all.some((c) => c.exact)) return { why: "It has a class for a width of its own here, such as min-[900px], so change it in the code" };
  const hides = value === "hidden";
  // The same everywhere needs one class.
  if (!hides && wanted.every((w) => w === wanted[0])) return done(wanted[0] ? [all.find((c) => c.raw === wanted[0]) ?? fresh("", wanted[0])] : []);

  const wins = (c: Cls) => cuts.filter((at) => winner(all, at) === c);
  // Those that only counted here are what's being changed.
  const old = all.filter((c) => (!hides || c.base === "hidden") && wins(c).length > 0 && wins(c).every(inside) && (!keep || (c.from >= range.from && c.to <= range.to)));
  const rest = all.filter((c) => !old.includes(c));
  if (value === null) return right(rest) ? done(rest) : { why: "What's there also counts at other sizes, so change it in the code" };
  const own = variantsFor(range, names);
  if (own === null) return { why: "Your app has no names for these widths" };
  for (const variants of [...old.map((c) => c.variants), own]) {
    const list = [...rest, fresh(variants, value)];
    if (right(list)) return done(list);
  }
  // One that reaches in from the side and would win: it starts or ends where this size does.
  const set = fresh(own, value);
  const cut: Cls[] = [];
  for (const c of rest) {
    const over = cuts.some((at) => inside(at) && c.from <= at && at < c.to) && later(c, set) >= 0;
    if (!over) {
      cut.push(c);
      continue;
    }
    const outside = [
      { from: c.from, to: Math.min(c.to, range.from) },
      { from: Math.max(c.from, range.to), to: c.to },
      // Only where it won before.
    ].filter((r) => cuts.some((at) => at >= r.from && at < r.to && winner(all, at) === c));
    for (const r of outside) {
      const variants = variantsFor(r, names);
      if (variants === null) return { why: "Your app has no names for these widths" };
      cut.push(fresh(variants, c.base));
    }
  }
  const list = [...cut, set];
  return right(list) ? done(list) : { why: "Its classes for other sizes would change too, so change it in the code" };
}

/** What goes and what comes between two lists of classes. */
export const between = (before: string[], after: string[]): Change => ({
  add: after.filter((c) => !before.includes(c)),
  remove: before.filter((c) => !after.includes(c)),
});
export const ownClasses = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

/** The sizes its classes hide it at. */
export const hiddenOn = (el: Element, screens: AppScreens): SizeName[] => {
  const own = ownClasses(el);
  if (!own.some((c) => c.endsWith("hidden"))) return [];
  return sizesOf(screens)
    .filter((s) => valueAt(own, "display", typical(s), screens) === "hidden")
    .map((s) => s.name);
};
/** Whether its width or height isn't the same on every size. */
export const differs = (el: Element, screens: AppScreens) =>
  (["w", "h"] as const).some((p) => new Set(sizesOf(screens).map((s) => valueAt(ownClasses(el), p, typical(s), screens))).size > 1);
/** A width people have at that size, the one the canvas shows when the app agrees. */
export const typical = ({ name, from, to }: Size) => {
  const usual = { Phone: 390, Tablet: 820, Desktop: 1440 }[name];
  return usual >= from && usual < to ? usual : from || to - 1;
};

/** Hides it on every size, whatever else it has, so taking it away brings back what it was. */
export const OFF = "!hidden";
/** Whether it can't be seen at a size: switched off, or hidden there by its classes. */
export const isOff = (el: Element, size: Size | undefined, screens: AppScreens) => {
  const own = ownClasses(el);
  return own.includes(OFF) || (size !== undefined && valueAt(own, "display", typical(size), screens) === "hidden");
};
/** The classes to switch it off everywhere, or on again: as it was, and in any case shown at the size looked at. */
export function switchTo(classes: string[], on: boolean, size: Size | undefined, screens: AppScreens): { classes: string[] } | { why: string } {
  if (!on) {
    const bang = of(classes, "display", screens.names).some((c) => c.important && c.raw !== OFF);
    return bang ? { why: "How it's shown is set with !important here, so hide it in the code" } : { classes: [...new Set([...classes, OFF])] };
  }
  const own = classes.filter((c) => c !== OFF);
  const hidden = (s: Size, list: string[]) => valueAt(list, "display", typical(s), screens) === "hidden";
  if (!size || !hidden(size, own)) return { classes: own };
  // Hidden on each size one by one: on means on all of them.
  const all = sizesOf(screens);
  const back = all.every((s) => hidden(s, own)) ? all : [size];
  let list = own;
  for (const s of back) {
    const r = showAt(list, s, true, screens);
    if ("why" in r) return r;
    list = r.classes;
  }
  return { classes: list };
}

/** The classes to show or hide it at one size. Hiding only adds, so showing it again brings back what it was. */
export function showAt(classes: string[], size: Size, shown: boolean, screens: AppScreens): { classes: string[] } | { why: string } {
  if (classes.includes(OFF)) {
    // Switched off as a whole: that becomes hidden on each of the other sizes.
    if (!shown) return { classes };
    let own = classes.filter((c) => c !== OFF);
    for (const other of sizesOf(screens)) {
      const r = showAt(own, other, other.name === size.name, screens);
      if ("why" in r) return r;
      own = r.classes;
    }
    return { classes: own };
  }
  if (!shown) return setFor(classes, "display", "hidden", size, screens);
  const all = of(classes, "display", screens.names);
  const cuts = cutsOf([...all, size]);
  const inside = (at: number) => at >= size.from && at < size.to;
  const hides = all.filter((c) => c.base === "hidden" && cuts.some((at) => inside(at) && winner(all, at) === c) && cuts.every((at) => inside(at) || winner(all, at) !== c));
  const rest = all.filter((c) => !hides.includes(c));
  const same = cuts.every((at) => inside(at) || winner(rest, at)?.base === winner(all, at)?.base);
  const back = cuts.filter(inside).map((at) => winner(rest, at)?.base);
  const elsewhere = sizesOf(screens).map((s) => ({ value: valueAt(classes, "display", typical(s), screens), far: Math.abs(s.from - size.from) }));
  const near = elsewhere.filter((s) => s.value !== "hidden").sort((a, b) => a.far - b.far)[0]?.value;
  if (same && back.every((b) => b !== "hidden" && (b || !near))) return { classes: classes.filter((c) => !hides.some((h) => h.raw === c)) };
  // Nothing says how it's laid out here: as at the nearest size it shows at.
  return setFor(classes, "display", near ?? "block", size, screens);
}

/** What says "nothing" for each, where taking a class away can't. */
const NOTHING = { w: "w-auto", h: "h-auto", "min-w": "min-w-0", "min-h": "min-h-0", "max-w": "max-w-none", "max-h": "max-h-none", flex: "flex-initial" };
/** The classes to make it as big at one size as at another, with everything resizing sets. */
export function sameAs(classes: string[], size: Size, as: Size, screens: AppScreens): { classes: string[] } | { why: string } {
  let now = classes;
  for (const prop of Object.keys(NOTHING) as (keyof typeof NOTHING)[]) {
    const value = valueAt(classes, prop, typical(as), screens);
    let done = setFor(now, prop, value ?? null, size, screens);
    if ("why" in done && !value) done = setFor(now, prop, NOTHING[prop], size, screens);
    if ("why" in done) return done;
    now = done.classes;
  }
  return { classes: now };
}
