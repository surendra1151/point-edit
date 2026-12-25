import fs from "node:fs";
import path from "node:path";
import { NOT_APP, readFacts } from "../design/scan.js";
import { sharedFiles } from "../design/shared.js";
import { importLine, importPath } from "./place.js";

/** From an opening bracket to the one that closes it: types can hold brackets too. */
function balanced(code: string, start: number): string | undefined {
  for (let i = start + 1, open = 1; i < code.length && i < start + 400; i++) {
    if (code[i] === "(") open++;
    else if (code[i] === ")" && --open === 0) return code.slice(start, i + 1).replace(/\s+/g, " ");
  }
}

/** The parameters of a component as written. */
function parametersOf(code: string): string | undefined {
  const start = /^function\s+\w+\s*\(/.exec(code)?.[0].length;
  return start ? balanced(code, start - 1) : undefined;
}

/** `forwardRef<…>(({ className, size, ...props }, ref) => …`: its props, without the ref. */
function forwardedProps(code: string): string | undefined {
  const m = /\bforwardRef\b(?:<[\s\S]*?>)?\s*\(\s*(?:function\s*\w*\s*)?(?=\()/.exec(code);
  return m ? balanced(code, m.index + m[0].length)?.replace(/,\s*(?:ref|\w*Ref)\b[^,{}()]*\)$/, ")") : undefined;
}

/** `Name(props) — import …` for each component a file offers. */
function linesOf(file: string, code: string, importOf: (name: string, kind: "default" | "named") => string | undefined): string[] {
  const out: string[] = [];
  const add = (name: string, kind: "default" | "named", signature: string) => {
    const line = /^[A-Z]\w*$/.test(name) ? importOf(name, kind) : undefined;
    if (line) out.push(`${name}${signature} — ${line}`);
  };
  for (const c of readFacts(file, code)?.components ?? []) {
    if (!c.exported || !c.alone) continue;
    const kind = c.exported === "default" ? "default" : "named";
    add(kind === "default" ? c.name : c.exported, kind, parametersOf(c.code)
      ?? forwardedProps(c.code) ?? `(${c.required.length ? `required: ${c.required.join(", ").slice(0, 180)}` : ""})`);
  }
  // `const Dialog = DialogPrimitive.Root`: another library's part under the project's own name.
  for (const [, exported, name] of code.matchAll(/^(export\s+)?const\s+([A-Z]\w*)\s*=\s*[A-Z]\w*(?:\.[A-Z]\w*)+\s*;?\s*$/gm)) {
    if (exported || new RegExp(`^export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`, "m").test(code)) add(name, "named", "(props)");
  }
  return out;
}

/** Existing components a draft may reuse: exported from the app's own files, and by the shared packages it uses. */
export function projectComponents(root: string, fromFile: string, limit = 30): string[] {
  const scan = fs.existsSync(path.join(root, "src")) ? path.join(root, "src") : root;
  const out: string[] = [];
  const visit = (dir: string) => {
    for (const name of fs.readdirSync(dir).sort()) {
      if (out.length >= limit) return;
      if (name.startsWith(".") || name === "node_modules" || name === "dist") continue;
      const full = path.join(dir, name);
      // Not through symlinks: they can lead out of the project, or round in circles.
      const stat = fs.lstatSync(full, { throwIfNoEntry: false });
      if (stat?.isDirectory()) visit(full);
      else if (stat?.isFile() && /\.[jt]sx$/.test(name)) {
        const file = path.relative(root, full).split(path.sep).join("/");
        if (NOT_APP.test(file) || stat.size > 512_000) continue;
        out.push(...linesOf(file, fs.readFileSync(full, "utf8"), (n, kind) => importLine(n, kind, importPath(fromFile, file))));
      }
    }
  };
  visit(scan);
  const shared = sharedFiles(root).flatMap((s) => NOT_APP.test(s.file) ? [] : linesOf(s.file, s.code, (n, kind) => {
    const from = kind === "named" ? s.from.get(n) : undefined;
    return from && importLine(n, "named", from);
  }));
  return [...out.slice(0, limit), ...shared.slice(0, limit)];
}
