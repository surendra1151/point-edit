import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import type { AppScreens } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { NEEDS_TAILWIND, usesTailwind } from "../code/context.js";
import { findTailwind, readAppTheme } from "./theme.js";

/** The widths this app's Tailwind has names for, such as `md` for 768px, in its theme or its config. */

const STANDARD = { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 };
const CONFIG = ["ts", "js", "mjs", "cjs"].map((ext) => `tailwind.config.${ext}`);
const UNKNOWN = "The screen sizes in your Tailwind config are worked out in code, so a class for one size can't be written for sure. Change it in the code, or ask with /code.";

function pixels(value: string): number | null {
  const m = /^([\d.]+)(px|rem|em)$/.exec(value.trim());
  return m && Number(m[1]) * (m[2] === "px" ? 1 : 16);
}

const nameOf = (key: t.Node) => (key.type === "Identifier" ? key.name : key.type === "StringLiteral" || key.type === "NumericLiteral" ? String(key.value) : null);

/** The `screens` of a config: whether they replace Tailwind's, and null when they can't be read. */
function inConfig(file: string): { names: Record<string, number>; replaces: boolean } | null | undefined {
  let code: string;
  try {
    code = fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  // A preset can bring widths of its own.
  if (/\bpresets\s*:/.test(code)) return null;
  if (!/\bscreens\b/.test(code)) return undefined;
  let found: { names: Record<string, number>; replaces: boolean } | null = null;
  let places = 0;
  walk(parseCode(code, file), (node, above) => {
    if (node.type !== "ObjectProperty" || nameOf(node.key) !== "screens") return;
    const holders = above.flatMap((a) => (a.type === "ObjectProperty" ? [nameOf(a.key)] : []));
    // A plugin's or the container's own.
    if (holders.at(-1) !== "theme" && holders.at(-1) !== "extend") return;
    places++;
    if (node.value.type !== "ObjectExpression") return;
    const names: Record<string, number> = {};
    for (const p of node.value.properties) {
      const name = p.type === "ObjectProperty" && !p.computed ? nameOf(p.key) : null;
      const at = p.type === "ObjectProperty" && p.value.type === "StringLiteral" ? pixels(p.value.value) : null;
      if (!name || at === null) return;
      names[name] = at;
    }
    found = { names, replaces: holders.at(-1) === "theme" };
  });
  return places ? (places === 1 ? found : null) : undefined;
}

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
  const files = major >= 4 ? [...theme.entry.matchAll(/@config\s+["']([^"']+)["']/g)].map((m) => m[1]) : CONFIG.map((f) => path.join(root, f));
  for (const file of files) {
    const own = inConfig(file);
    if (own === null) return no(UNKNOWN);
    if (own) names = own.replaces ? own.names : { ...names, ...own.names };
  }
  return { names };
}
