import fs from "node:fs";
import path from "node:path";
import { projectFiles } from "./theme.js";

/**
 * The team's own packages next to this app, such as `@acme/ui` in a monorepo.
 * Only those the app lists as a dependency and that are linked from the same
 * workspace. Read for what they offer, never edited, and never a package that
 * was downloaded.
 */
export type SharedPackage = { name: string; dir: string; exports: unknown };

const readJson = (file: string) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
};
const isFile = (file: string) => !!fs.statSync(file, { throwIfNoEntry: false })?.isFile();

/** The folder that holds the workspace, if the app is in one. */
function workspaceOf(root: string): string | null {
  for (let dir = path.dirname(root); ; dir = path.dirname(dir)) {
    if (isFile(path.join(dir, "pnpm-workspace.yaml")) || readJson(path.join(dir, "package.json"))?.workspaces) return dir;
    if (path.dirname(dir) === dir || fs.existsSync(path.join(dir, ".git"))) return null;
  }
}

/** A package as the app would find it: in its own `node_modules`, or in one above. */
export function findPackage(from: string, name: string): string | null {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const found = path.join(dir, "node_modules", name);
    if (fs.existsSync(found)) return found;
    if (path.dirname(dir) === dir) return null;
  }
}

export function sharedPackages(root: string): SharedPackage[] {
  const manifest = readJson(path.join(root, "package.json"));
  const top = manifest && workspaceOf(fs.realpathSync(root));
  if (!top) return [];
  const names = Object.keys({ ...(manifest.dependencies as object), ...(manifest.devDependencies as object), ...(manifest.peerDependencies as object) });
  return names.flatMap((name) => {
    const link = findPackage(root, name);
    if (!link) return [];
    const dir = fs.realpathSync(link);
    const inside = path.relative(fs.realpathSync(top), dir);
    if (!inside || inside.startsWith("..") || path.isAbsolute(inside) || inside.split(path.sep).includes("node_modules")) return [];
    return [{ name, dir, exports: readJson(path.join(dir, "package.json"))?.exports }];
  });
}

/** Every file an entry of `exports` may lead to, whatever its conditions. */
const targetsOf = (entry: unknown): string[] =>
  typeof entry === "string" ? [entry] : entry && typeof entry === "object" ? Object.values(entry).flatMap(targetsOf) : [];

/** `exports` as [import path, file] pairs, both possibly with a `*`. */
function entriesOf(pkg: SharedPackage): [string, string][] {
  if (!pkg.exports) return [];
  const isMap = typeof pkg.exports === "object" && Object.keys(pkg.exports as object).some((k) => k.startsWith("."));
  const map = isMap ? (pkg.exports as Record<string, unknown>) : { ".": pkg.exports };
  return Object.entries(map).flatMap(([key, entry]) => targetsOf(entry).map((t): [string, string] => [pkg.name + key.slice(1), path.join(pkg.dir, t)]));
}

function sourceOf(base: string): string | undefined {
  const bare = base.replace(/\.[cm]?jsx?$/, "");
  return [base, ...[".ts", ".tsx", ".js", ".jsx"].map((e) => bare + e), ...[".ts", ".tsx", ".js"].map((e) => path.join(bare, `index${e}`))].find(isFile);
}

/** The names a file offers, and the file each comes from. Follows `export … from`. */
function offered(file: string, seen = new Set<string>()): Map<string, string> {
  const out = new Map<string, string>();
  if (seen.has(file)) return out;
  seen.add(file);
  const code = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const [, name] of code.matchAll(/^export\s+(?:async\s+)?(?:function|const|class|let)\s+([A-Z]\w*)/gm)) out.set(name, file);
  for (const [, type, list, from] of code.matchAll(/^export\s+(type\s+)?\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/gm)) {
    if (type) continue;
    const source = from?.startsWith(".") ? sourceOf(path.resolve(path.dirname(file), from)) : from ? undefined : file;
    const inner = source && source !== file ? offered(source, new Set(seen)) : undefined;
    for (const item of list.split(",")) {
      const m = /^\s*(\w+)(?:\s+as\s+(\w+))?\s*$/.exec(item);
      // Under its own name only: what a renamed one looks like is told by the other.
      if (m && source && /^[A-Z]/.test(m[1]) && (!m[2] || m[2] === m[1])) out.set(m[1], inner?.get(m[1]) ?? source);
    }
  }
  for (const [, from] of code.matchAll(/^export\s+\*\s+from\s*["'](\.[^"']*)["']/gm)) {
    const source = sourceOf(path.resolve(path.dirname(file), from));
    if (source) for (const [name, where] of offered(source, seen)) if (!out.has(name)) out.set(name, where);
  }
  return out;
}

export type SharedFile = { file: string; code: string; /** Name → the path the app imports it from. */ from: Map<string, string> };

/** The files of shared packages with components, and how the app may import each. What isn't exported isn't listed. */
export function sharedFiles(root: string): SharedFile[] {
  const files = new Map<string, Map<string, string>>();
  const add = (file: string, name: string, from: string) => {
    const names = files.get(file) ?? new Map<string, string>();
    if (!names.has(name)) names.set(name, from);
    files.set(file, names);
  };
  for (const pkg of sharedPackages(root)) {
    try {
      const entries = entriesOf(pkg);
      if (!entries.length || entries.some(([spec]) => spec === pkg.name)) {
        const index = ["src/index.ts", "src/index.tsx", "src/index.js", "src/index.jsx", "index.ts", "index.tsx", "index.js", "index.jsx"].map((f) => path.join(pkg.dir, f)).find(isFile);
        if (index) for (const [name, file] of offered(index)) add(file, name, pkg.name);
      }
      // `"./components/*": "./src/components/*.tsx"`
      const sources = projectFiles(pkg.dir, /\.[jt]sx$/, 300).map((f) => path.join(pkg.dir, f));
      for (const [spec, target] of entries) {
        const [before, after] = target.split("*");
        for (const file of sources) {
          const part = after === undefined ? (file === target ? "" : null) : file.startsWith(before) && file.endsWith(after) && file.length > before.length + after.length ? file.slice(before.length, file.length - after.length) : null;
          if (part !== null && spec !== pkg.name) for (const [name, where] of offered(file)) if (where === file) add(file, name, spec.replace("*", () => part));
        }
      }
    } catch {
      // A package being edited just offers less.
    }
  }
  return [...files].filter(([file]) => /\.[jt]sx$/.test(file)).map(([file, from]) => ({ file, from, code: fs.readFileSync(file, "utf8") }));
}

/** The file `@acme/ui/tokens.css` leads to, when that is a shared package's. */
export function sharedStylesheet(packages: SharedPackage[], spec: string): string | undefined {
  const pkg = packages.find((p) => spec === p.name || spec.startsWith(`${p.name}/`));
  if (!pkg) return;
  const named = entriesOf(pkg).flatMap(([key, target]) => {
    if (key === spec) return [target];
    const [before, after] = key.split("*");
    return after !== undefined && spec.startsWith(before) && spec.endsWith(after) ? [target.replace("*", () => spec.slice(before.length, spec.length - after.length))] : [];
  });
  const file = [...named, path.join(pkg.dir, spec.slice(pkg.name.length))].find((f) => f.endsWith(".css") && isFile(f));
  return file && !path.relative(pkg.dir, file).startsWith("..") ? file : undefined;
}

/** Stylesheets of shared packages that the app imports, from its styles or its code. */
export function sharedStyles(root: string): string[] {
  const packages = sharedPackages(root);
  if (!packages.length) return [];
  const out = new Set<string>();
  const follow = (file: string) => {
    if (out.has(file)) return;
    out.add(file);
    for (const [, spec] of fs.readFileSync(file, "utf8").matchAll(/@import\s+(?:url\()?\s*["']([^"']+)["']/g)) {
      const next = spec.startsWith(".") ? path.resolve(path.dirname(file), spec) : sharedStylesheet(packages, spec);
      if (next && isFile(next)) follow(next);
    }
  };
  for (const file of projectFiles(root, /\.(?:css|[jt]sx?)$/, 400)) {
    const code = fs.readFileSync(path.join(root, file), "utf8");
    for (const [, spec] of code.matchAll(/(?:@import\s+(?:url\()?|\bimport)\s*["']([^"'.][^"']*)["']/g)) {
      const found = sharedStylesheet(packages, spec);
      if (found) follow(found);
    }
  }
  return [...out];
}
