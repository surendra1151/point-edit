import fs from "node:fs";
import path from "node:path";
import type { Draft } from "@point-edit/core";
import { parseCode } from "../code/checks.js";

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

const imports = (code: string, from: string, file: string) =>
  [...code.matchAll(SPECIFIER)].some((m) => names(m[2], from, file));

/** Files that import `file`. `changed` is code about to be written. */
function usersOf(root: string, file: string, changed: { file: string; code: string }): string | undefined {
  const visit = (dir: string): string | undefined => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const hit = visit(full);
        if (hit) return hit;
      } else if (entry.isFile() && CODE.test(entry.name)) {
        const own = path.relative(root, full).split(path.sep).join("/");
        if (own === file) continue;
        if (imports(own === changed.file ? changed.code : fs.readFileSync(full, "utf8"), own, file)) return own;
      }
    }
  };
  return visit(root);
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
