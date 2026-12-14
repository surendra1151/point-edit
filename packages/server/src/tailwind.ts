import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readAppTheme } from "./design/theme.js";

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

/** Find @tailwindcss/node by walking up from the project root, as Node would. */
function findTailwindNode(root: string): string | null {
  let dir = root;
  for (;;) {
    const pkg = path.join(dir, "node_modules", "@tailwindcss", "node", "package.json");
    if (fs.existsSync(pkg)) {
      const manifest = JSON.parse(fs.readFileSync(pkg, "utf8")) as {
        exports?: { ".": { import?: string } };
        module?: string;
        main?: string;
      };
      const entry = manifest.exports?.["."]?.import ?? manifest.module ?? manifest.main;
      return entry ? path.join(path.dirname(pkg), entry) : null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

async function loadCompiler(root: string, css: string): Promise<Compiler | null> {
  const entry = findTailwindNode(root);
  if (!entry) return null;
  const tw = (await import(pathToFileURL(entry).href)) as TailwindNode;
  return tw.compile(css, { base: root, onDependency: () => {} });
}

/**
 * CSS for the given utility classes, or null when the project has no Tailwind
 * v4 install. Unknown classes are simply left out of the output.
 */
export async function compileUtilities(classes: string[], root: string): Promise<string | null> {
  const { entry } = readAppTheme(root);
  let cached = compilers.get(root);
  if (cached?.entry !== entry) {
    // A theme that doesn't compile (being edited, say) falls back to the defaults.
    const compiler = loadCompiler(root, entry).catch(() => loadCompiler(root, DEFAULT_CSS).catch(() => null));
    compilers.set(root, (cached = { entry, compiler }));
  }
  const compiler = await cached.compiler;
  if (!compiler) return null;
  return compiler.build(classes.filter((c) => /^[^\s"'<>`\\]{1,80}$/.test(c)));
}
