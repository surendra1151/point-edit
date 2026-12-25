import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sharedStyles } from "./design/shared.js";
import { findTailwind, readAppTheme } from "./design/theme.js";

/**
 * A host app's stylesheet only contains the Tailwind utilities its source
 * already uses, so a class the AI adds (say `shadow-xl`) may have no CSS yet.
 * In dev, this compiles CSS for just those classes with the project's own
 * Tailwind install, so the live preview shows the real result.
 *
 * The app's own theme counts: its @theme, @utility, @custom-variant, @plugin
 * and @config come along, but not its rules, which the page already has.
 */

type Compiler = { build(candidates: string[]): string };
type TailwindNode = { compile(css: string, options: { base: string; onDependency: (p: string) => void }): Promise<Compiler> };

const DEFAULT_CSS = `@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);`;

/** One per project, and the stylesheet it was made from: a changed theme makes a new one. */
const compilers = new Map<string, { entry: string; compiler: Promise<Compiler | null> }>();

/** Words inside strings that look like Tailwind classes. What isn't one gets no CSS. */
export function classCandidates(code: string): string[] {
  const out = new Set<string>();
  for (const match of code.matchAll(/["'`]([^"'`\n]{1,2000})["'`]/g)) {
    for (const word of match[1].split(/\s+/)) if (/^[!-]?[a-z@[*][^\s<\\;{}]*$/i.test(word)) out.add(word);
  }
  return [...out].slice(0, 600);
}

const isClass = (c: string) => /^[^\s"'<`\\]{1,80}$/.test(c);

/** The compiler the project's own Tailwind plugin uses. */
function findTailwindNode(root: string): string | null {
  const dir = findTailwind(root, "@tailwindcss/node");
  if (!dir) return null;
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as { exports?: { ".": { import?: string } }; module?: string; main?: string };
  const entry = manifest.exports?.["."]?.import ?? manifest.module ?? manifest.main;
  return entry ? path.join(dir, entry) : null;
}

async function loadCompiler(root: string, css: string, base = root): Promise<Compiler | null> {
  const entry = findTailwindNode(root);
  if (!entry) return null;
  const tw = (await import(pathToFileURL(entry).href)) as TailwindNode;
  return tw.compile(css, { base, onDependency: () => {} });
}

/**
 * CSS for the given utility classes, or null when the project has no Tailwind
 * v4 install. Unknown classes are simply left out of the output.
 */
export async function compileUtilities(classes: string[], root: string): Promise<string | null> {
  const { entry } = readAppTheme(root, true);
  let cached = compilers.get(root);
  if (cached?.entry !== entry) {
    // A theme that doesn't compile (being edited, say) falls back to the defaults.
    const compiler = loadCompiler(root, entry).catch(() => loadCompiler(root, DEFAULT_CSS).catch(() => null));
    compilers.set(root, (cached = { entry, compiler }));
  }
  const compiler = await cached.compiler;
  if (!compiler) {
    // It may be installed while this runs.
    compilers.delete(root);
    return null;
  }
  return compiler.build(classes.filter(isClass));
}

const pages = new Map<string, { key: string; compiler: Promise<Compiler | null> }>();

/**
 * The app's whole stylesheet with these classes, for a page that has none yet: Tailwind's base styles, the app's
 * own rules and what it imports. Null when the app has no Tailwind v4 stylesheet, or it doesn't compile.
 */
export async function compilePage(classes: string[], root: string): Promise<string | null> {
  const sheets = readAppTheme(root).files.map((file) => ({ file: path.resolve(root, file), css: fs.readFileSync(path.resolve(root, file), "utf8") }));
  const main = sheets.find((s) => /@import\s+(?:url\()?\s*["']tailwindcss["']/.test(s.css));
  if (!main) return null;
  const key = [...sheets.map((s) => s.css), ...sharedStyles(root).map((f) => fs.readFileSync(f, "utf8"))].join("\n");
  let cached = pages.get(root);
  if (cached?.key !== key) pages.set(root, (cached = { key, compiler: loadCompiler(root, main.css, path.dirname(main.file)).catch(() => null) }));
  return (await cached.compiler)?.build(classes.filter(isClass)) ?? null;
}
