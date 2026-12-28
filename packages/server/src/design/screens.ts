import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import type { AppScreens, Step } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { NEEDS_TAILWIND, usesTailwind } from "../code/context.js";
import { findTailwind, readAppTheme } from "./theme.js";

/** What this app's Tailwind has names for, in its theme or its config: widths such as `md` for 768px, spacing and text sizes. */

const STANDARD = { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 };
const CONFIG = ["ts", "js", "mjs", "cjs"].map((ext) => `tailwind.config.${ext}`);
const UNKNOWN = "The screen sizes in your Tailwind config are worked out in code, so a class for one size can't be written for sure. Change it in the code, or ask with /code.";

function pixels(value: string): number | null {
  const m = /^([\d.]+)(px|rem|em)$/.exec(value.trim());
  return m && Number(m[1]) * (m[2] === "px" ? 1 : 16);
}

const nameOf = (key: t.Node) => (key.type === "Identifier" ? key.name : key.type === "StringLiteral" || key.type === "NumericLiteral" ? String(key.value) : null);

type Read = Record<string, number | null>;
const literal = (node: t.Node | null | undefined) => (node?.type === "StringLiteral" ? node.value : null);
/** What each of a config's lists holds: a width, a length, or a text size with its line height. */
const LISTS = {
  screens: (v: t.Node) => pixels(literal(v) ?? "") ?? undefined,
  spacing: (v: t.Node) => (literal(v) === "0" ? 0 : literal(v) === null ? undefined : pixels(literal(v)!)),
  fontSize: (v: t.Node) => {
    const size = literal(v.type === "ArrayExpression" ? v.elements[0] : v);
    return size === null ? undefined : pixels(size);
  },
};

/** One of a config's lists: whether it replaces Tailwind's, and null when it can't be read. */
function inConfig(file: string, list: keyof typeof LISTS): { names: Read; replaces: boolean } | null | undefined {
  let code: string;
  try {
    code = fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  // A preset can bring its own.
  if (/\bpresets\s*:/.test(code)) return null;
  if (!new RegExp(`\\b${list}\\b`).test(code)) return undefined;
  let found: { names: Read; replaces: boolean } | null = null;
  let places = 0;
  walk(parseCode(code, file), (node, above) => {
    if (node.type !== "ObjectProperty" || nameOf(node.key) !== list) return;
    const holders = above.flatMap((a) => (a.type === "ObjectProperty" ? [nameOf(a.key)] : []));
    // A plugin's or the container's own.
    if (holders.at(-1) !== "theme" && holders.at(-1) !== "extend") return;
    places++;
    if (node.value.type !== "ObjectExpression") return;
    const names: Read = {};
    for (const p of node.value.properties) {
      const name = p.type === "ObjectProperty" && !p.computed ? nameOf(p.key) : null;
      const at = p.type === "ObjectProperty" ? LISTS[list](p.value) : undefined;
      if (!name || at === undefined) return;
      names[name] = at;
    }
    found = { names, replaces: holders.at(-1) === "theme" };
  });
  return places ? (places === 1 ? found : null) : undefined;
}

/** Tailwind's own steps: `p-4` is 16px. */
const SPACING = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, 96];
const TEXT = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36, "5xl": 48, "6xl": 60, "7xl": 72, "8xl": 96, "9xl": 128 };
const scale = (unit: number): Read => ({ px: 1, ...Object.fromEntries(SPACING.map((n) => [n, Math.round(n * unit * 100) / 100])) });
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
  const files = major >= 4 ? [...theme.entry.matchAll(/@config\s+["']([^"']+)["']/g)].map((m) => m[1]) : CONFIG.map((f) => path.join(root, f));
  const merged = (now: Read | null, own: ReturnType<typeof inConfig>) => (own === undefined || !now ? now : own && (own.replaces ? own.names : { ...now, ...own.names }));
  for (const file of files) {
    const own = merged(names, inConfig(file, "screens"));
    if (!own) return no(UNKNOWN);
    names = own as Record<string, number>;
    spacing = merged(spacing, inConfig(file, "spacing"));
    text = merged(text, inConfig(file, "fontSize"));
  }
  return { names, ...(spacing && { spacing: steps(spacing) }), ...(text && { text: steps(text) }), ...(major < 4 && { old: true }) };
}
