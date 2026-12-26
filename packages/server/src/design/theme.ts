import { findPackage, sharedPackages, sharedStylesheet } from "./shared.js";
import fs from "node:fs";
import path from "node:path";

/**
 * The app's own Tailwind theme: the colours, sizes and fonts its CSS defines
 * on top of Tailwind's defaults. Read from the source, so it's always what
 * the app uses.
 */

const SKIP = new Set(["node_modules", "dist", "build", "coverage", "public"]);

/** More than this and the project is too big to read whole. */
export const MAX_FILES = 20_000;

/** Files of the project with this kind of name, as paths from the root. Hidden folders are left out. */
export function projectFiles(root: string, match: RegExp, limit = MAX_FILES, skip: (name: string, depth: number) => boolean = (name) => SKIP.has(name)): string[] {
  const out: string[] = [];
  const visit = (dir: string, depth: number) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (out.length >= limit) return;
      if (entry.name.startsWith(".") || skip(entry.name, depth)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full, depth + 1);
      else if (entry.isFile() && match.test(entry.name)) out.push(path.relative(root, full).split(path.sep).join("/"));
    }
  };
  visit(root, 0);
  return out;
}

export type Statement = {
  prelude: string;
  body: string | null;
  /** Where the prelude starts in the file. */
  offset: number;
  /** Where the body starts. */
  bodyAt: number;
};

/** Comments become spaces, so positions and line numbers still match the file. */
export const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (c) => c.replace(/[^\n]/g, " "));

/** The statements of a block: declarations and at-rules end with `;`, rules have a body. Comments must be gone. */
export function statements(css: string, offset = 0): Statement[] {
  const out: Statement[] = [];
  let start = 0;
  let i = 0;
  const skipString = () => {
    const quote = css[i++];
    while (i < css.length && css[i] !== quote) i += css[i] === "\\" ? 2 : 1;
  };
  const push = (end: number, body: string | null, bodyAt = 0) => {
    const raw = css.slice(start, end);
    const prelude = raw.trim();
    if (prelude) out.push({ prelude, body, offset: offset + start + raw.length - raw.trimStart().length, bodyAt: offset + bodyAt });
  };
  let parens = 0;
  for (; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") skipString();
    else if (c === "(") parens++;
    else if (c === ")") parens = Math.max(0, parens - 1);
    else if (c === ";" && !parens) {
      push(i, null);
      start = i + 1;
    } else if (c === "{") {
      const open = i;
      let depth = 1;
      for (i++; i < css.length && depth; i++) {
        if (css[i] === '"' || css[i] === "'") skipString();
        else if (css[i] === "{") depth++;
        else if (css[i] === "}") depth--;
      }
      push(open, css.slice(open + 1, i - 1), open + 1);
      start = i;
      i--;
      parens = 0;
    }
  }
  push(css.length, null);
  return out;
}

/** What a stylesheet adds to Tailwind itself, rather than rules for the page. */
const SETUP = /^@(?:theme|utility|custom-variant|variant|plugin|config)\b/;
const IMPORT = /^@import\s+(?:url\()?\s*["']([^"']+)["']/;

/** A variable's definition in one of the app's stylesheets. Positions are in the file. */
export type Definition = {
  name: string;
  /** Path from the root. */
  file: string;
  start: number;
  end: number;
  valueStart: number;
  valueEnd: number;
  /** As written, e.g. `var(--primary)`. */
  raw: string;
  /** `@theme`, or the selector it's under. */
  under: string;
};

export type AppTheme = {
  /** Compile this instead of Tailwind's defaults: the same, plus the app's theme. */
  entry: string;
  /** Theme variables and their values, defaults included: `--color-brand` → `#e11d48`. */
  values: Map<string, string>;
  /** Names the app's own CSS defines (the rest are Tailwind's). */
  own: Set<string>;
  /** Tailwind's own values, where the app doesn't clear them. */
  defaults: Map<string, string>;
  /** Definitions in `@theme`, and of every other variable in those stylesheets. */
  defined: Definition[];
  variables: Definition[];
  /** Where a new value can go: the end of the last `@theme`, else a new one after the imports. */
  insert?: { file: string; at: number; block: boolean };
  /** `tw` in `@import "tailwindcss" prefix(tw)`. */
  prefix: string;
  /** Stylesheets it was read from, as paths from the root. */
  files: string[];
};

/**
 * Part of the project's Tailwind. pnpm doesn't put it in the project's own `node_modules`: only what the project
 * lists is there, so it's looked up from the plugin that brings it, as that plugin would.
 */
export function findTailwind(root: string, name: string): string | null {
  const direct = findPackage(root, name);
  if (direct) return direct;
  for (const plugin of ["vite", "postcss", "webpack", "turbopack", "cli"]) {
    const at = findPackage(root, `@tailwindcss/${plugin}`);
    const found = at && findPackage(fs.realpathSync(at), name);
    if (found) return found;
  }
  return null;
}

const DECLARATION = /^(--[\w-]+\*?)\s*:\s*([\s\S]+)$/;

/** Later wins, and `--color-*: initial` clears a whole group, as in Tailwind. */
function readTheme(body: string, ...maps: (Map<string, string> | Set<string>)[]) {
  const [values, ...others] = maps as [Map<string, string>, ...(Map<string, string> | Set<string>)[]];
  for (const s of statements(body)) {
    const m = s.body === null && DECLARATION.exec(s.prelude);
    if (!m) continue;
    const [, name, value] = m;
    if (name.endsWith("*")) {
      const start = name.slice(0, -1);
      for (const map of maps) for (const key of [...map.keys()]) if (key.startsWith(start)) map.delete(key);
    } else if (value.trim() === "initial") {
      for (const map of maps) map.delete(name);
    } else {
      values.set(name, value.replace(/\s+/g, " ").trim());
      for (const other of others) if (other instanceof Set) other.add(name);
    }
  }
}

function definitions(list: Statement[], file: string, under: string): Definition[] {
  return list.flatMap((s) => {
    const m = s.body === null && DECLARATION.exec(s.prelude);
    if (!m || m[1].endsWith("*")) return [];
    const end = s.offset + s.prelude.length;
    return [{ name: m[1], file, start: s.offset, end, valueStart: end - m[2].length, valueEnd: end, raw: m[2], under }];
  });
}

/** Reads the app's Tailwind setup from its stylesheets, following what they import from the project. */
export function readAppTheme(root: string, shared = false): AppTheme {
  const packages = shared ? sharedPackages(root) : [];
  const values = new Map<string, string>();
  const own = new Set<string>();
  const files: string[] = [];
  const setup: string[] = [];
  const rootVars = new Map<string, string>();
  const defined: Definition[] = [];
  const variables: Definition[] = [];
  let insert: AppTheme["insert"];
  let prefix = "";

  const defaults = findTailwind(root, "tailwindcss/theme.css");
  if (defaults) {
    for (const s of statements(withoutComments(fs.readFileSync(defaults, "utf8")))) {
      if (s.body !== null && s.prelude.startsWith("@theme")) readTheme(s.body, values);
    }
  }

  const defaultValues = new Map(values);

  const visit = (file: string) => {
    if (files.includes(file)) return;
    files.push(file);
    let css: string;
    try {
      css = withoutComments(fs.readFileSync(file, "utf8"));
    } catch {
      return;
    }
    const dir = path.dirname(file);
    const here = path.relative(root, file).split(path.sep).join("/");
    const collect = (list: Statement[]) => {
      for (const s of list) {
        if (s.body === null) continue;
        const inner = statements(s.body, s.bodyAt);
        if (!s.prelude.startsWith("@theme")) variables.push(...definitions(inner, here, s.prelude));
        collect(inner);
      }
    };
    collect(statements(css));
    for (const s of statements(css)) {
      const spec = IMPORT.exec(s.prelude)?.[1];
      if (spec) {
        if (/^tailwindcss(\/|$)/.test(spec) && !insert) insert = { file: here, at: s.offset + s.prelude.length, block: false };
        if (/^tailwindcss(\/|$)/.test(spec)) prefix = /\bprefix\(\s*([\w-]+)\s*\)/.exec(s.prelude)?.[1] ?? prefix;
        else if (!/^(?:[a-z]+:|\/\/)/i.test(spec)) {
          const near = path.resolve(dir, spec);
          const target = [near, `${near}.css`].find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
          if (target) visit(target);
          else setupOf(sharedStylesheet(packages, spec));
          if (insert && !insert.block && insert.file === here) insert.at = s.offset + s.prelude.length;
        }
      } else if (SETUP.test(s.prelude)) {
        // Relative to the file it came from, which isn't where this is compiled.
        const prelude = s.prelude.replace(/^(@(?:plugin|config)\s+)(["'])(\.[^"']*)\2/, (_, at: string, q: string, rel: string) => `${at}${q}${path.resolve(dir, rel)}${q}`);
        setup.push(s.body === null ? `${prelude};` : `${prelude} {${s.body}}`);
        if (s.prelude.startsWith("@theme") && s.body !== null) {
          readTheme(s.body, values, own, defaultValues);
          defined.push(...definitions(statements(s.body, s.bodyAt), here, "@theme"));
          insert = { file: here, at: s.bodyAt + s.body.length, block: true };
        }
      }
      const isRoot = s.body !== null && /(?:^|,)\s*(?::root|html)\s*(?:,|$)/.test(s.prelude);
      const inner = isRoot ? [s] : s.body !== null && /^@layer\b/.test(s.prelude) ? statements(s.body).filter((r) => /(?:^|,)\s*(?::root|html)\s*(?:,|$)/.test(r.prelude)) : [];
      for (const r of inner) if (r.body !== null) readTheme(r.body, rootVars);
    }
  };
  // A shared package's theme counts, but isn't this project's to edit.
  const sharedSeen = new Set<string>();
  function setupOf(file: string | undefined) {
    if (!file || sharedSeen.has(file)) return;
    sharedSeen.add(file);
    for (const s of statements(withoutComments(fs.readFileSync(file, "utf8")))) {
      const spec = IMPORT.exec(s.prelude)?.[1];
      if (spec) setupOf(spec.startsWith(".") ? [path.resolve(path.dirname(file), spec)].find((f) => fs.existsSync(f)) : sharedStylesheet(packages, spec));
      else if (/^@(?:theme|utility|custom-variant|variant)\b/.test(s.prelude)) {
        setup.push(s.body === null ? `${s.prelude};` : `${s.prelude} {${s.body}}`);
        if (s.prelude.startsWith("@theme") && s.body !== null) readTheme(s.body, values, own, defaultValues);
      } else if (s.body !== null && /(?:^|,)\s*(?::root|html)\s*(?:,|$)/.test(s.prelude)) readTheme(s.body, rootVars);
    }
  }
  // Only stylesheets that set Tailwind up (and what they import).
  for (const file of projectFiles(root, /\.css$/, 300)) {
    const full = path.join(root, file);
    let css = "";
    try {
      css = fs.readFileSync(full, "utf8");
    } catch {
      continue;
    }
    if (/@import\s+(?:url\()?\s*["']tailwindcss|@theme\b|@tailwind\b/.test(css)) visit(full);
  }

  // `--color-primary: var(--primary)`: show what it comes to.
  const resolve = (value: string, depth = 0): string =>
    depth > 5
      ? value
      : value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (whole, name: string, fallback?: string) => {
          const next = rootVars.get(name) ?? values.get(name) ?? fallback;
          return next === undefined ? whole : resolve(next, depth + 1);
        });
  for (const [name, value] of values) values.set(name, resolve(value));

  const p = prefix ? ` prefix(${prefix})` : "";
  const entry = [
    `@import "tailwindcss/theme.css" layer(theme)${p};`,
    `@import "tailwindcss/utilities.css" layer(utilities);`,
    ...setup,
  ].join("\n");
  return {
    entry,
    values,
    own,
    defaults: defaultValues,
    defined: defined.filter((d) => own.has(d.name)),
    variables,
    insert,
    prefix,
    files: files.map((f) => path.relative(root, f).split(path.sep).join("/")),
  };
}
