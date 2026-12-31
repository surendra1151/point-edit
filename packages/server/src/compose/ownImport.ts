import path from "node:path";
import { componentFiles } from "../graph/graph.js";
import { exportKind, importLine, importPath } from "./place.js";

/**
 * How `file` imports a component: the way others do it (`@/ui/card`), also for
 * one nobody uses yet that sits in the same folder as one they do. "" when the
 * file has it already, null when nothing in the project has it.
 */
export function importFor(root: string, name: string, file: string): string | null {
  const files = componentFiles(root);
  const here = files.find((f) => f.file === file);
  if (here?.facts.imports.has(name)) return "";
  const kindOf = (as: string) => (as === "default" ? "default" : "named");
  const used = files.flatMap((f) => f.facts.imports.get(name) ?? []).find((i) => !i.from.startsWith(".") && (i.name === name || i.name === "default"));
  if (used) return importLine(name, kindOf(used.name), used.from);
  const own = files.filter((f) => f.facts.defines.has(name) && exportKind(f.code, f.file, name));
  if (own.length !== 1) return null;
  const [target] = own;
  const kind = exportKind(target.code, target.file, name)!;
  const bare = (f: string) => f.replace(/(?:\/index)?\.[jt]sx?$/, "");
  const folder = path.posix.dirname(target.file);
  for (const mate of files.filter((f) => f !== target && path.posix.dirname(f.file) === folder)) {
    const end = `/${path.posix.basename(folder)}/${path.posix.basename(bare(mate.file))}`;
    for (const { facts } of files) for (const { from } of facts.imports.values())
      if (!from.startsWith(".") && from.endsWith(end)) return importLine(name, kind, `${from.slice(0, -path.posix.basename(end).length)}${path.posix.basename(bare(target.file))}`);
  }
  return importLine(name, kind, importPath(file, target.file));
}
