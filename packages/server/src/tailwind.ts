import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * A host app's stylesheet only contains the Tailwind utilities its source
 * already uses, so a class the AI adds (say `shadow-xl`) may have no CSS yet.
 * In dev, this compiles CSS for just those classes with the project's own
 * Tailwind install, so the live preview shows the real result.
 *
 * Uses Tailwind's default theme. Custom @theme values from the app's CSS are
 * a v0.2 improvement (pass the app's CSS entry instead of the default imports).
 */

type Compiler = { build(candidates: string[]): string };
type TailwindNode = { compile(css: string, options: { base: string; onDependency: (p: string) => void }): Promise<Compiler> };

const ENTRY_CSS = `@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);`;

const compilers = new Map<string, Promise<Compiler | null>>();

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

async function loadCompiler(root: string): Promise<Compiler | null> {
  const entry = findTailwindNode(root);
  if (!entry) return null;
  const tw = (await import(pathToFileURL(entry).href)) as TailwindNode;
  return tw.compile(ENTRY_CSS, { base: root, onDependency: () => {} });
}

/**
 * CSS for the given utility classes, or null when the project has no Tailwind
 * v4 install. Unknown classes are simply left out of the output.
 */
export async function compileUtilities(classes: string[], root: string): Promise<string | null> {
  if (!compilers.has(root)) compilers.set(root, loadCompiler(root).catch(() => null));
  const compiler = await compilers.get(root)!;
  if (!compiler) return null;
  return compiler.build(classes.filter((c) => /^[^\s"'<>`\\]{1,80}$/.test(c)));
}
