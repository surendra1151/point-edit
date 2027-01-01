import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import type { AppScreens, Look, Step } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { NEEDS_TAILWIND, usesTailwind } from "../code/context.js";
import { findTailwind, readAppTheme } from "./theme.js";

/** What this app's Tailwind has names for, in its theme or its config: widths such as `md` for 768px, spacing, text sizes, colors, corners. */

const STANDARD = { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 };
const CONFIG = ["ts", "js", "mjs", "cjs"].map((ext) => `tailwind.config.${ext}`);
const UNKNOWN = "The screen sizes in your Tailwind config are worked out in code, so a class for one size can't be written for sure. Change it in the code, or ask with /code.";

function pixels(value: string): number | null {
  const m = /^([\d.]+)(px|rem|em)$/.exec(value.trim());
  return m && Number(m[1]) * (m[2] === "px" ? 1 : 16);
}

const nameOf = (key: t.Node) => (key.type === "Identifier" ? key.name : key.type === "StringLiteral" || key.type === "NumericLiteral" ? String(key.value) : null);

type Read = Record<string, number | null>;
type Css = Record<string, string>;
const literal = (node: t.Node | null | undefined) => (node?.type === "StringLiteral" ? node.value : null);
/** `calc(0.625rem - 2px)`, as corners are often written. */
function length(value: string): number | null {
  const m = /^calc\(\s*([\d.]+(?:px|r?em))\s*([-+*])\s*([\d.]+)(px|r?em)?\s*\)$/.exec(value.trim());
  if (!m) return pixels(value) ?? (value.trim() === "0" ? 0 : null);
  const [a, b] = [pixels(m[1])!, m[4] ? pixels(m[3] + m[4])! : Number(m[3])];
  if ((m[2] === "*") === Boolean(m[4])) return null;
  return Math.max(0, m[2] === "*" ? a * b : m[2] === "+" ? a + b : a - b);
}
const lengths = (v: t.Node) => (literal(v) === null ? undefined : length(literal(v)!));
/** `{ brand: { DEFAULT: "#123", dark: "#012" } }` as `brand` and `brand-dark`. */
function flat(node: t.Node, at = ""): Css | undefined {
  const css = literal(node);
  if (css !== null) return { [at]: css.replace(/\s*\/\s*<alpha-value>/, "") };
  if (node.type !== "ObjectExpression") return undefined;
  const out: Css = {};
  for (const p of node.properties) {
    const name = p.type === "ObjectProperty" && !p.computed ? nameOf(p.key) : null;
    const inner = name && p.type === "ObjectProperty" ? flat(p.value, name === "DEFAULT" ? at : at ? `${at}-${name}` : name) : undefined;
    if (!inner) return undefined;
    Object.assign(out, inner);
  }
  return out;
}
/** What each of a config's lists holds: a width, a length, a text size with its line height, or CSS. */
const LISTS = {
  screens: (v: t.Node) => pixels(literal(v) ?? "") ?? undefined,
  spacing: (v: t.Node) => (literal(v) === "0" ? 0 : literal(v) === null ? undefined : pixels(literal(v)!)),
  fontSize: (v: t.Node) => {
    const size = literal(v.type === "ArrayExpression" ? v.elements[0] : v);
    return size === null ? undefined : pixels(size);
  },
  borderRadius: lengths,
  fontWeight: (v: t.Node) => (v.type === "NumericLiteral" ? v.value : literal(v) === null ? undefined : Number(literal(v)) || null),
  boxShadow: (v: t.Node) => {
    const all = v.type === "ArrayExpression" ? v.elements.map(literal) : [literal(v)];
    return all.includes(null) ? undefined : all.join(", ");
  },
  colors: (v: t.Node) => flat(v),
};
type Value<L extends keyof typeof LISTS> = Exclude<ReturnType<(typeof LISTS)[L]>, undefined>;
type Own<V> = { names: Record<string, V>; replaces: boolean } | null | undefined;

/** One of a config's lists: whether it replaces Tailwind's, and null when it can't be read. */
function inConfig<L extends keyof typeof LISTS>(file: string, list: L): Own<Value<L>> {
  let code: string;
  try {
    code = fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  // A preset can bring its own.
  if (/\bpresets\s*:/.test(code)) return null;
  if (!new RegExp(`\\b${list}\\b`).test(code)) return undefined;
  let found: { names: Record<string, Value<L>>; replaces: boolean } | null = null;
  let places = 0;
  walk(parseCode(code, file), (node, above) => {
    if (node.type !== "ObjectProperty" || nameOf(node.key) !== list) return;
    const holders = above.flatMap((a) => (a.type === "ObjectProperty" ? [nameOf(a.key)] : []));
    // A plugin's or the container's own.
    if (holders.at(-1) !== "theme" && holders.at(-1) !== "extend") return;
    places++;
    if (node.value.type !== "ObjectExpression") return;
    const names: Record<string, Value<L>> = {};
    for (const p of node.value.properties) {
      const name = p.type === "ObjectProperty" && !p.computed ? nameOf(p.key) : null;
      const at = p.type === "ObjectProperty" ? LISTS[list](p.value) : undefined;
      if (!name || at === undefined) return;
      names[name] = at as Value<L>;
    }
    found = { names, replaces: holders.at(-1) === "theme" };
  });
  return places ? (places === 1 ? found : null) : undefined;
}

/** Tailwind 3's colors, from its own file: it isn't run. */
function oldColors(root: string): Css | null {
  const dir = findTailwind(root, "tailwindcss");
  try {
    const file = path.join(dir!, "lib/public/colors.js");
    let all: Css | null = null;
    walk(parseCode(fs.readFileSync(file, "utf8"), file), (node) => {
      if (node.type !== "ObjectExpression" || !node.properties.some((p) => p.type === "ObjectProperty" && nameOf(p.key) === "slate")) return;
      // Old names of others are functions that warn.
      all = Object.assign({}, ...node.properties.flatMap((p) => (p.type === "ObjectProperty" ? [flat(p.value, nameOf(p.key) ?? "") ?? {}] : []))) as Css;
    });
    return all;
  } catch {
    return null;
  }
}

/** Tailwind's own steps: `p-4` is 16px. */
const SPACING = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, 96];
const TEXT = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36, "5xl": 48, "6xl": 60, "7xl": 72, "8xl": 96, "9xl": 128 };
const scale = (unit: number): Read => ({ px: 1, ...Object.fromEntries(SPACING.map((n) => [n, Math.round(n * unit * 100) / 100])) });
const RADIUS = { none: 0, sm: 2, DEFAULT: 4, md: 6, lg: 8, xl: 12, "2xl": 16, "3xl": 24, full: 9999 };
const WEIGHTS = { thin: 100, extralight: 200, light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 };
const SHADOWS = {
  sm: "0 1px 2px 0 rgb(0 0 0 / 0.05)",
  DEFAULT: "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
  md: "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
  lg: "0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)",
  xl: "0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)",
  "2xl": "0 25px 50px -12px rgb(0 0 0 / 0.25)",
  inner: "inset 0 2px 4px 0 rgb(0 0 0 / 0.05)",
  none: "none",
};
/** Those that aren't in a theme: Tailwind 4 has them built in. */
const ALWAYS = { transparent: "transparent", current: "currentColor", inherit: "inherit" };
/** `rounded` and `shadow` by themselves. */
const spoken = <V,>(names: Record<string, V>) => Object.fromEntries(Object.entries(names).map(([n, v]) => [n === "DEFAULT" ? "default" : n, v]));
const steps = (names: Read): Step[] => Object.entries(names).sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity));

function versionOf(root: string): [number, number] | null {
  const dir = findTailwind(root, "tailwindcss");
  try {
    const [major, minor] = (JSON.parse(fs.readFileSync(path.join(dir!, "package.json"), "utf8")) as { version: string }).version.split(".").map(Number);
    return [major, minor];
  } catch {
    return null;
  }
}

export function readScreens(root: string): AppScreens {
  const no = (why: string): AppScreens => ({ names: { ...STANDARD }, why });
  if (!usesTailwind(root)) return no(NEEDS_TAILWIND);
  const [major, minor] = versionOf(root) ?? [4, 0];
  if (major < 3 || (major === 3 && minor < 2)) return no("Changing one screen size needs Tailwind 3.2 or newer.");
  const theme = readAppTheme(root, true);
  if (theme.prefix) return no(`Your Tailwind classes start with ${theme.prefix}:, which can't be written for one size from here. Change it in the code, or ask with /code.`);
  let names: Record<string, number> = { ...STANDARD };
  if (major >= 4 && theme.values.size) {
    names = {};
    for (const [key, value] of theme.values) {
      const name = /^--breakpoint-(.+)$/.exec(key)?.[1];
      if (!name) continue;
      const at = pixels(value);
      if (at === null) return no(UNKNOWN);
      names[name] = at;
    }
  }
  let spacing: Read | null = scale(4);
  let text: Read | null = { ...TEXT };
  if (major >= 4 && theme.values.size) {
    const unit = pixels(theme.values.get("--spacing") ?? "");
    spacing = unit === null ? {} : scale(unit);
    text = {};
    for (const [key, value] of theme.values) {
      const [, list, name] = /^--(spacing|text)-(.+)$/.exec(key) ?? [];
      // `--text-lg--line-height` belongs to `lg`; `--text-shadow-*` isn't a size.
      if (!name || name.includes("--") || (list === "text" && name.startsWith("shadow-"))) continue;
      (list === "text" ? text : spacing)[name] = pixels(value);
    }
  }
  let radius: Read | null = { ...RADIUS };
  let weights: Read | null = { ...WEIGHTS };
  let shadows: Css | null = { ...SHADOWS };
  let colors: Css | null = major >= 4 ? {} : oldColors(root);
  const own = new Set<string>();
  if (major >= 4 && theme.values.size) {
    const all = { radius: {} as Css, "font-weight": {} as Css, shadow: {} as Css, color: {} as Css };
    for (const [key, value] of theme.values) {
      const [, list, name] = /^--(radius|font-weight|shadow|color)-(.+)$/.exec(key) ?? [];
      if (!name || name.includes("--")) continue;
      all[list as keyof typeof all][name] = value;
      if (list === "color" && theme.own.has(key)) own.add(name);
    }
    const numbers = (css: Css, read: (v: string) => number | null) => Object.fromEntries(Object.entries(css).map(([n, v]) => [n, read(v)]));
    radius = { none: 0, ...numbers(all.radius, length), full: 9999 };
    weights = numbers(all["font-weight"], (v) => Number(v) || null);
    shadows = { ...all.shadow, none: "none" };
    colors = all.color;
  }
  const files = major >= 4 ? [...theme.entry.matchAll(/@config\s+["']([^"']+)["']/g)].map((m) => m[1]) : CONFIG.map((f) => path.join(root, f));
  const merged = <V,>(now: Record<string, V> | null, own: Own<V>) => (own === undefined || !now ? now : own && (own.replaces ? own.names : { ...now, ...own.names }));
  for (const file of files) {
    const widths = merged(names, inConfig(file, "screens"));
    if (!widths) return no(UNKNOWN);
    names = widths;
    spacing = merged(spacing, inConfig(file, "spacing"));
    text = merged(text, inConfig(file, "fontSize"));
    radius = merged(radius, inConfig(file, "borderRadius"));
    weights = merged(weights, inConfig(file, "fontWeight"));
    shadows = merged(shadows, inConfig(file, "boxShadow"));
    const listed = inConfig(file, "colors");
    // Each is a list of its own: `brand` with its shades.
    const flatly = listed && { names: Object.fromEntries(Object.entries(listed.names).flatMap(([family, css]) => Object.entries(css).map(([shade, v]) => [[family, shade].filter(Boolean).join("-").replace(/-DEFAULT$/, ""), v]))), replaces: listed.replaces };
    for (const name of Object.keys(flatly?.names ?? {})) own.add(name);
    colors = merged(colors, flatly);
  }
  return {
    names,
    ...(spacing && { spacing: steps(spacing) }),
    ...(text && { text: steps(text) }),
    ...(radius && { radius: steps(spoken(radius)) }),
    ...(weights && { weights: steps(weights) }),
    ...(shadows && { shadows: Object.entries(spoken(shadows)) as Look[] }),
    ...(colors && { colors: sorted({ ...ALWAYS, ...colors }, own) }),
    ...(major < 4 && { old: true }),
  };
}

const sorted = (colors: Css, own: Set<string>): NonNullable<AppScreens["colors"]> => {
  const all = Object.entries(colors);
  return [...all.flatMap(([n, css]) => (own.has(n) ? [[n, css, true] as [string, string, true]] : [])), ...all.filter(([n]) => !own.has(n))];
};
