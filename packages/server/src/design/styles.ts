import type { DesignStyle, StyleKind } from "@point-edit/core";
import type { AppTheme } from "./theme.js";

/** Which colour, size, weight, font, spacing or corner a class or a written-out value is. */

export type Found = Pick<DesignStyle, "kind" | "name" | "value" | "px" | "from">;

const COLOR_UTILITY =
  /^(?:bg|text|border(?:-[xytrblse])?|divide|ring(?:-offset)?|inset-ring|outline|fill|stroke|from|via|to|accent|caret|decoration|placeholder|shadow|inset-shadow|drop-shadow)-(.+)$/;
const RADIUS_UTILITY = /^rounded(?:-(?:[trblse]|tl|tr|bl|br|ss|se|es|ee))?(?:-(.+))?$/;
const SPACING_UTILITY = /^(?:p|m|scroll-p|scroll-m)[xytrblse]?-(.+)$|^(?:gap|space)(?:-[xy])?-(.+)$/;
const COLOR = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgb|hsl|oklch|oklab|lab|lch|color)a?\(.+\))$/i;
const LENGTH = /^(\d*\.?\d+)(px|rem)$/;

export const isColor = (value: string) => COLOR.test(value.trim());

export const toPx = (value: string): number | undefined => {
  const m = LENGTH.exec(value.trim());
  return m ? Math.round(Number(m[1]) * (m[2] === "rem" ? 16 : 1) * 100) / 100 : undefined;
};

/** `hover:md:!bg-brand` → `hover:md:!`, `bg-brand`, ``. Colons inside brackets stay. */
function split(token: string): [string, string, string] {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    if (token[i] === "[" || token[i] === "(") depth++;
    else if (token[i] === "]" || token[i] === ")") depth--;
    else if (token[i] === ":" && !depth) start = i + 1;
  }
  while (token[start] === "!" || token[start] === "-") start++;
  const end = token.endsWith("!") ? token.length - 1 : token.length;
  return [token.slice(0, start), token.slice(start, end), token.slice(end)];
}

const MODIFIER = /\/(?:\[[^\]]*\]|\([^)]*\)|[\w.%-]+)$/;
/** `[0_1px]` → `0 1px`: Tailwind writes spaces in brackets as underscores. */
const bracketed = (name: string) => (name.startsWith("[") && name.endsWith("]") ? name.slice(1, -1).replace(/_/g, " ") : null);

export type ParsedClass = {
  found: Found;
  /** The same class with another value of the same kind: `hover:bg-brand/90` → `hover:bg-accent/90`. */
  swap: (to: Pick<Found, "kind" | "name">) => string;
};

export function parseClass(token: string, theme: Pick<AppTheme, "values" | "own">): ParsedClass | null {
  const [lead, cls, tail] = split(token);
  const { values, own } = theme;
  const named = (kind: StyleKind, variable: string, name: string): Found | null => {
    const value = values.get(variable);
    return value === undefined ? null : { kind, name, value, px: toPx(value), from: own.has(variable) ? "app" : "tailwind" };
  };
  const written = (kind: StyleKind, name: string, value: string): Found => ({ kind, name, value, px: toPx(value), from: "code" });
  /** `utility` is the part before the value, without its dash. */
  const parsed = (found: Found | null, utility: string, modifier = ""): ParsedClass | null =>
    found && {
      found,
      swap: (to) => `${lead}${utility}${to.kind === "radius" && to.name === "default" ? "" : `-${to.name}`}${modifier}${tail}`,
    };
  const before = (value: string) => cls.slice(0, cls.length - value.length - 1);

  if (cls.startsWith("font-")) {
    const name = cls.slice(5);
    const raw = bracketed(name);
    if (raw) return /^\d{3}$/.test(raw) ? parsed(written("weight", name, raw), "font") : null;
    return parsed(named("weight", `--font-weight-${name}`, name) ?? named("font", `--font-${name}`, name), "font");
  }
  const corner = RADIUS_UTILITY.exec(cls);
  if (corner) {
    const name = corner[1];
    if (!name) {
      const found = named("radius", "--radius", "default") ?? { kind: "radius" as const, name: "default", value: "0.25rem", px: 4, from: "tailwind" as const };
      return parsed(found, cls);
    }
    const utility = before(name);
    if (name === "none") return null;
    if (name === "full") return parsed({ kind: "radius", name, value: "9999px", px: 9999, from: "tailwind" }, utility);
    const raw = bracketed(name);
    if (raw) return toPx(raw) === undefined ? null : parsed(written("radius", name, raw), utility);
    return parsed(named("radius", `--radius-${name}`, name), utility);
  }
  const space = SPACING_UTILITY.exec(cls);
  if (space) {
    const name = space[1] ?? space[2];
    const utility = before(name);
    if (name === "0") return null;
    if (name === "px") return parsed({ kind: "spacing", name, value: "1px", px: 1, from: "tailwind" }, utility);
    const raw = bracketed(name);
    if (raw) return toPx(raw) ? parsed(written("spacing", name, raw), utility) : null;
    return parsed(spacingStep(name, theme) ?? named("spacing", `--spacing-${name}`, name), utility);
  }
  const colored = COLOR_UTILITY.exec(cls);
  if (colored) {
    const modifier = MODIFIER.exec(colored[1])?.[0] ?? "";
    const name = colored[1].slice(0, colored[1].length - modifier.length);
    const utility = before(colored[1]);
    const raw = bracketed(name);
    if (raw) {
      if (COLOR.test(raw)) return parsed(written("color", raw.toLowerCase(), raw.toLowerCase()), utility, modifier);
      return utility === "text" && toPx(raw) ? parsed(written("text", name, raw), utility, modifier) : null;
    }
    return parsed(
      named("color", `--color-${name}`, name) ?? (utility === "text" && !name.includes("--") ? named("text", `--text-${name}`, name) : null),
      utility,
      modifier,
    );
  }
  return null;
}

/** `4` in `p-4`: that many of the theme's spacing unit. */
export function spacingStep(name: string, { values, own }: Pick<AppTheme, "values" | "own">): Found | null {
  const unit = /^\d+(?:\.\d+)?$/.test(name) && toPx(values.get("--spacing") ?? "");
  if (!unit) return null;
  const px = Math.round(unit * Number(name) * 100) / 100;
  return { kind: "spacing", name, value: `${px / 16}rem`, px, from: own.has("--spacing") ? "app" : "tailwind" };
}

export const styleOf = (token: string, theme: Pick<AppTheme, "values" | "own">): Found | null => parseClass(token, theme)?.found ?? null;

/** A class missing its value, as in `bg-${color}`: which one it gets is only known when the app runs. */
export function opensClass(text: string): StyleKind[] {
  const cls = split(text)[1];
  if (cls === "text-") return ["color", "text"];
  if (cls === "font-") return ["weight", "font"];
  if (RADIUS_UTILITY.test(`${cls}x`) && cls.endsWith("-")) return ["radius"];
  if (SPACING_UTILITY.test(`${cls}x`)) return ["spacing"];
  return COLOR_UTILITY.test(`${cls}x`) ? ["color"] : [];
}

/** A colour, size or corner written out in CSS or in a style, e.g. `#64748b`. */
export function writtenValue(property: string, value: string): Found | null {
  const v = value.trim().toLowerCase();
  if (COLOR.test(v)) return { kind: "color", name: v, value: v, from: "code" };
  const px = toPx(v);
  if (!px) return null;
  if (property === "font-size") return { kind: "text", name: `[${v}]`, value: v, px, from: "code" };
  if (/^border(?:-\w+)*-radius$/.test(property)) return { kind: "radius", name: `[${v}]`, value: v, px, from: "code" };
  return null;
}

// ── Near-duplicates ──────────────────────────────────────────────────────────

const unit = (s: string, full = 1) => (s.endsWith("%") ? (parseFloat(s) / 100) * full : parseFloat(s));

/** The colour as [L, a, b, alpha] in OKLab, where distance is close to how different two colours look. */
export function toOklab(value: string): [number, number, number, number] | null {
  const v = value.trim().toLowerCase();
  let rgb: number[] | null = null;
  let alpha = 1;
  if (v.startsWith("#")) {
    const h = v.length <= 5 ? [...v.slice(1)].map((c) => c + c).join("") : v.slice(1);
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    if (h.length === 8) alpha = parseInt(h.slice(6), 16) / 255;
  } else {
    const m = /^(rgb|hsl|oklch|oklab)a?\(([^()]+)\)$/.exec(v);
    if (!m) return null;
    const parts = m[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    if (parts[3]) alpha = unit(parts[3]);
    if (m[1] === "oklab") return [unit(parts[0]), unit(parts[1], 0.4), unit(parts[2], 0.4), alpha];
    if (m[1] === "oklch") {
      const c = unit(parts[1], 0.4);
      const h = ((parseFloat(parts[2]) || 0) * Math.PI) / 180;
      return [unit(parts[0]), c * Math.cos(h), c * Math.sin(h), alpha];
    }
    if (m[1] === "rgb") rgb = parts.slice(0, 3).map((p) => unit(p, 255) / 255);
    else {
      const [h, s, l] = [parseFloat(parts[0]), unit(parts[1]), unit(parts[2])];
      rgb = [0, 8, 4].map((n) => {
        const k = (n + h / 30) % 12;
        return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      });
    }
  }
  if (!rgb || rgb.some(Number.isNaN)) return null;
  const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757549 * s,
    alpha,
  ];
}

/** Shades are steps on purpose, however close; only the same shade of two colours (`slate-600`, `gray-600`) counts. */
const SHADE = /^(.+)-(\d{2,3})$/;

function apart(a: DesignStyle, b: DesignStyle): number | null {
  if (a.kind === "color") {
    const [x, y] = [toOklab(a.value), toOklab(b.value)];
    if (!x || !y || Math.abs(x[3] - y[3]) > 0.02) return null;
    if (a.from !== "code" && b.from !== "code") {
      const [m, n] = [SHADE.exec(a.name), SHADE.exec(b.name)];
      if (m && n && (m[1] === n[1] || m[2] !== n[2])) return null;
    }
    const d = Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
    // Looser for one written out: `#6366f1` is the older hex of what's now `indigo-500`.
    return d < (a.from === "code" ? 0.03 : 0.02) ? d : null;
  }
  const most = { radius: 2, text: 1, spacing: 1 }[a.kind as string];
  if (most === undefined || a.px === undefined || b.px === undefined) return null;
  const d = Math.abs(a.px - b.px);
  return d <= most ? d : null;
}

/** Points each odd one out at the value it's probably meant to be: an approved one, or one used far more. */
export function markNearDuplicates(styles: DesignStyle[]) {
  const white = /^(?:white|black)$/;
  for (const a of styles) {
    if (a.approved || !a.count || white.test(a.name)) continue;
    let best: { d: number; b: DesignStyle } | undefined;
    for (const b of styles) {
      if (a === b || a.kind !== b.kind || (white.test(b.name) && a.from !== "code")) continue;
      const d = apart(a, b);
      if (d === null) continue;
      // Written out in the code while the theme has (almost) the same.
      const loose = a.from === "code" && b.from !== "code";
      const often = a.kind === "color" ? a.count < b.count : a.count * 3 <= b.count;
      const scaleStep = a.kind === "spacing" && a.from !== "code";
      if (b.approved ? scaleStep : !(loose || (often && !scaleStep && !(a.from !== "code" && b.from === "code")))) continue;
      if (!best || d < best.d || (d === best.d && b.count > best.b.count)) best = { d, b };
    }
    if (best) a.like = best.b.name;
  }
}

