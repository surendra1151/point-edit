import fs from "node:fs";
import path from "node:path";

/**
 * The app's own Tailwind theme: the colours, sizes and fonts its CSS defines
 * on top of Tailwind's defaults. Read from the source, so it's always what
 * the app uses.
 */

const SKIP = new Set(["node_modules", "dist", "build", "coverage", "public"]);

/** Files of the project with this kind of name, as paths from the root. Hidden folders are left out. */
export function projectFiles(root: string, match: RegExp, limit = 3000): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (out.length >= limit) return;
      if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && match.test(entry.name)) out.push(path.relative(root, full).split(path.sep).join("/"));
    }
  };
  visit(root);
  return out;
}

export type Statement = { prelude: string; body: string | null; offset: number };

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
  const push = (end: number, body: string | null) => {
    const raw = css.slice(start, end);
    const prelude = raw.trim();
    if (prelude) out.push({ prelude, body, offset: offset + start + raw.length - raw.trimStart().length });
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
      push(open, css.slice(open + 1, i - 1));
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

export type AppTheme = {
  /** Compile this instead of Tailwind's defaults: the same, plus the app's theme. */
  entry: string;
  /** Theme variables and their values, defaults included: `--color-brand` → `#e11d48`. */
  values: Map<string, string>;
  /** Names the app's own CSS defines (the rest are Tailwind's). */
  own: Set<string>;
  /** Files it was read from, to notice changes. */
  files: string[];
};

function locate(root: string, name: string): string | null {
  for (let dir = root; ; dir = path.dirname(dir)) {
    const file = path.join(dir, "node_modules", name);
    if (fs.existsSync(file)) return file;
    if (path.dirname(dir) === dir) return null;
  }
}

/** Later wins, and `--color-*: initial` clears a whole group, as in Tailwind. */
function readTheme(body: string, values: Map<string, string>, own?: Set<string>) {
  for (const s of statements(body)) {
    const m = s.body === null && /^(--[\w-]+\*?)\s*:\s*([\s\S]+)$/.exec(s.prelude);
    if (!m) continue;
    const [, name, value] = m;
    if (name.endsWith("*")) {
      const start = name.slice(0, -1);
      for (const key of [...values.keys()]) if (key.startsWith(start)) values.delete(key), own?.delete(key);
    } else if (value.trim() === "initial") {
      values.delete(name);
      own?.delete(name);
    } else {
      values.set(name, value.replace(/\s+/g, " ").trim());
      own?.add(name);
    }
  }
}

/** Reads the app's Tailwind setup from its stylesheets, following what they import from the project. */
export function readAppTheme(root: string): AppTheme {
  const values = new Map<string, string>();
  const own = new Set<string>();
  const files: string[] = [];
  const setup: string[] = [];
  const rootVars = new Map<string, string>();
  let prefix = "";

  const defaults = locate(root, "tailwindcss/theme.css");
  if (defaults) {
    for (const s of statements(withoutComments(fs.readFileSync(defaults, "utf8")))) {
      if (s.body !== null && s.prelude.startsWith("@theme")) readTheme(s.body, values);
    }
  }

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
    for (const s of statements(css)) {
      const spec = IMPORT.exec(s.prelude)?.[1];
      if (spec) {
        if (/^tailwindcss(\/|$)/.test(spec)) prefix = /\bprefix\(\s*([\w-]+)\s*\)/.exec(s.prelude)?.[1] ?? prefix;
        else if (!/^(?:[a-z]+:|\/\/)/i.test(spec)) {
          const near = path.resolve(dir, spec);
          const target = [near, `${near}.css`].find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
          if (target) visit(target);
        }
      } else if (SETUP.test(s.prelude)) {
        // Relative to the file it came from, which isn't where this is compiled.
        const prelude = s.prelude.replace(/^(@(?:plugin|config)\s+)(["'])(\.[^"']*)\2/, (_, at: string, q: string, rel: string) => `${at}${q}${path.resolve(dir, rel)}${q}`);
        setup.push(s.body === null ? `${prelude};` : `${prelude} {${s.body}}`);
        if (s.prelude.startsWith("@theme") && s.body !== null) readTheme(s.body, values, own);
      }
      const isRoot = s.body !== null && /(?:^|,)\s*(?::root|html)\s*(?:,|$)/.test(s.prelude);
      const inner = isRoot ? [s] : s.body !== null && /^@layer\b/.test(s.prelude) ? statements(s.body).filter((r) => /(?:^|,)\s*(?::root|html)\s*(?:,|$)/.test(r.prelude)) : [];
      for (const r of inner) if (r.body !== null) readTheme(r.body, rootVars);
    }
  };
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
  return { entry, values, own, files };
}
