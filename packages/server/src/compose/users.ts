import fs from "node:fs";
import path from "node:path";
import type { Draft } from "@point-edit/core";
import { parseCode } from "../code/checks.js";
import { countUses } from "./place.js";

/**
 * Whether a component's file can go with it. It stays when anything else
 * needs it: another import anywhere in the project (tests and stories too),
 * a draft, or something else the file exports. Unsure counts as needed.
 */

const CODE = /\.(?:[cm]?[jt]sx?|mdx|vue|svelte|astro)$/;
const SKIP = new Set(["node_modules", "dist", "build", "coverage"]);
const SPECIFIER = /(?:\bfrom|\bimport|\brequire|\bmock)\s*\(?\s*(["'`])([^"'`\n]+)\1/g;

const bare = (file: string) => file.replace(/\.(?:[cm]?[jt]sx?)$/, "").replace(/\/index$/, "");

/** `spec`, as written in `from`, may be `file`. An alias like `@/components/Card` is matched by its end. */
export function names(spec: string, from: string, file: string): boolean {
  const clean = spec.replace(/[?#].*$/, "");
  const target = bare(file);
  if (clean.startsWith(".")) return bare(path.posix.join(path.posix.dirname(from), clean)) === target;
  if (clean.startsWith("/")) return bare(clean.slice(1)) === target;
  const whole = bare(clean);
  const tail = whole.includes("/") ? whole.slice(whole.indexOf("/") + 1) : "";
  return [whole, tail].some((t) => t && (target === t || target.endsWith(`/${t}`)));
}

/**
 * The same answer as asking `names` about each of `files` in turn, looked up
 * instead: a big project has thousands of both.
 */
export function createFinder(files: string[]): (spec: string, from: string) => string | undefined {
  const whole = new Map<string, number>();
  const ends = new Map<string, number>();
  files.forEach((file, i) => {
    const target = bare(file);
    if (!whole.has(target)) whole.set(target, i);
    for (let at = 0; at >= 0; at = target.indexOf("/", at) + 1 || -1) {
      const end = target.slice(at);
      if (!ends.has(end)) ends.set(end, i);
    }
  });
  return (spec, from) => {
    const clean = spec.replace(/[?#].*$/, "");
    if (clean.startsWith(".")) return files[whole.get(bare(path.posix.join(path.posix.dirname(from), clean))) ?? -1];
    if (clean.startsWith("/")) return files[whole.get(bare(clean.slice(1))) ?? -1];
    const name = bare(clean);
    const tail = name.includes("/") ? name.slice(name.indexOf("/") + 1) : "";
    const first = Math.min(...[name, tail].map((t) => (t ? (ends.get(t) ?? Infinity) : Infinity)));
    return files[first === Infinity ? -1 : first];
  };
}

export const imports = (code: string, from: string, file: string) =>
  [...code.matchAll(SPECIFIER)].some((m) => names(m[2], from, file));

/** Every code file of the project, as a path from its root. */
function* codeFiles(root: string, dir = root): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* codeFiles(root, full);
    else if (entry.isFile() && CODE.test(entry.name)) yield path.relative(root, full).split(path.sep).join("/");
  }
}

/** A file that imports `file`. `changed` is code about to be written. Lists a router makes by itself don't count. */
export function usersOf(root: string, file: string, changed: { file: string; code: string }): string | undefined {
  for (const own of codeFiles(root)) {
    if (own === file || /\.gen\.[jt]sx?$/.test(own)) continue;
    if (imports(own === changed.file ? changed.code : fs.readFileSync(path.join(root, own), "utf8"), own, file)) return own;
  }
}

const NOT_APP = /(?:\.(?:test|spec|stories|story)\.|(?:^|\/)__(?:tests|mocks|stories)__\/)/;

/**
 * The files that render `<Name />`, one entry per use, for a component whose
 * parent puts no HTML of its own on the page (so nothing there names it).
 * Tests and stories aren't the app.
 */
export function rendersOf(root: string, component: { file: string; name: string }): string[] {
  const { file, name } = component;
  const tag = new RegExp(`<${name.replace(/\W/g, "\\$&")}(?![\\w.$-])`);
  const out: string[] = [];
  for (const own of codeFiles(root)) {
    if (!/\.[jt]sx$/.test(own) || NOT_APP.test(own)) continue;
    const code = fs.readFileSync(path.join(root, own), "utf8");
    if (!tag.test(code) || (own !== file && !imports(code, own, file))) continue;
    try {
      out.push(...Array<string>(countUses(parseCode(code, own), name)).fill(own));
    } catch {
      // Doesn't parse right now.
    }
  }
  return out;
}

/** Something other than `component` that the file exports (types aside). */
function otherExport(code: string, file: string, component: string): string | undefined {
  for (const s of parseCode(code, file).program.body) {
    if (s.type === "ExportAllDeclaration") return "other exports";
    if (s.type === "ExportDefaultDeclaration") {
      const d = s.declaration;
      const name = d.type === "Identifier" ? d.name : "id" in d && d.id?.type === "Identifier" ? d.id.name : component;
      // `export default memo(Card)` is the component as well.
      if (name !== component) return name;
    }
    if (s.type !== "ExportNamedDeclaration" || s.exportKind === "type") continue;
    const d = s.declaration;
    const found = [
      ...(d?.type === "VariableDeclaration" ? d.declarations.map((x) => (x.id.type === "Identifier" ? x.id.name : "other values")) : []),
      ...((d?.type === "FunctionDeclaration" || d?.type === "ClassDeclaration" || d?.type === "TSEnumDeclaration") && d.id
        ? [d.id.name]
        : []),
      ...s.specifiers.flatMap((x) =>
        x.type !== "ExportSpecifier" || x.exportKind === "type" ? [] : x.local.name === component ? [] : [x.local.name],
      ),
    ].find((name) => name !== component);
    if (found) return found;
  }
}

/** Why the component's file has to stay once `changed` is written; undefined when it can go. */
export function whyKeep(
  root: string,
  component: { file: string; name: string },
  code: string,
  changed: { file: string; code: string },
  drafts: Pick<Draft, "code" | "file" | "name">[],
): string | undefined {
  const { file, name } = component;
  if (file === changed.file) return "it's in the same file as the component that uses it";
  const other = otherExport(code, file, name);
  if (other) return `the file also has ${other}`;
  const user = usersOf(root, file, changed);
  if (user) return `${user} still uses it`;
  const draft = drafts.find((d) => imports(d.code, d.file, file));
  if (draft) return `the draft ${draft.name} uses it`;
}
