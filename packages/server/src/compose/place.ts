import path from "node:path";
import type { PlacePosition } from "@point-edit/core";
import type * as t from "@babel/types";
import { parseCode } from "../code/checks.js";

/**
 * Placing a component is plain source surgery, no AI: find the JSX element a
 * data-pe-id points at, put `<Name />` before, after or inside it, and add
 * the import. Deterministic, so it can't invent anything.
 */

type Located = { node: t.JSXElement; parent: t.Node | undefined };

function walk(node: unknown, visit: (n: t.Node, parent: t.Node | undefined) => boolean | void, parent?: t.Node): boolean {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some((child) => walk(child, visit, parent));
  const n = node as t.Node;
  if (typeof n.type !== "string") return false;
  if (visit(n, parent)) return true;
  for (const key of Object.keys(n)) {
    if (key === "loc" || key === "start" || key === "end" || key.endsWith("Comments") || key === "extra") continue;
    if (walk((n as unknown as Record<string, unknown>)[key], visit, n)) return true;
  }
  return false;
}

/** The JSX element whose opening tag starts at `line`:`column` (1-based, as in data-pe-id). */
export function findJsxAt(ast: t.File, line: number, column: number): Located | null {
  let found: Located | null = null;
  walk(ast, (n, parent) => {
    if (
      n.type === "JSXElement" &&
      n.openingElement.loc?.start.line === line &&
      n.openingElement.loc.start.column + 1 === column
    ) {
      found = { node: n, parent };
      return true;
    }
  });
  return found;
}

/** The outermost JSX element the file's default export (or the named component) returns. */
export function findRootJsx(ast: t.File, component?: string): Located | null {
  let found: Located | null = null;
  const isTarget = (n: t.Node) => {
    if (n.type === "ExportDefaultDeclaration") return true;
    if (component && n.type === "FunctionDeclaration" && n.id?.name === component) return true;
    return false;
  };
  walk(ast, (n) => {
    if (!isTarget(n)) return;
    walk(n, (inner, parent) => {
      if (inner.type === "JSXElement") {
        found = { node: inner, parent };
        return true;
      }
    });
    return true;
  });
  return found;
}

/** How a file exports `name`: as its default export, a named export, or not at all. */
export function exportKind(code: string, file: string, name: string): "default" | "named" | null {
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return null;
  }
  let kind: "default" | "named" | null = null;
  for (const s of ast.program.body) {
    if (s.type === "ExportDefaultDeclaration") {
      const d = s.declaration;
      const id =
        (d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") && d.id
          ? d.id.name
          : d.type === "Identifier"
            ? d.name
            : null;
      if (id === name || !id) return "default";
    }
    if (s.type === "ExportNamedDeclaration") {
      const d = s.declaration;
      if ((d?.type === "FunctionDeclaration" || d?.type === "ClassDeclaration") && d.id?.name === name) kind = "named";
      if (d?.type === "VariableDeclaration" && d.declarations.some((x) => x.id.type === "Identifier" && x.id.name === name))
        kind = "named";
      if (s.specifiers.some((sp) => sp.exported.type === "Identifier" && sp.exported.name === name)) kind = "named";
    }
  }
  return kind;
}

/** `./Card` style path from one project file to another, without the extension. */
export function importPath(fromFile: string, toFile: string): string {
  const rel = path.posix.relative(path.posix.dirname(fromFile), toFile).replace(/\.[jt]sx?$/, "");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

export function importLine(name: string, kind: "default" | "named", from: string): string {
  return kind === "default" ? `import ${name} from "${from}";` : `import { ${name} } from "${from}";`;
}

const VOID = new Set(["input", "img", "hr", "br", "textarea", "select", "meta", "link", "source", "track", "wbr", "area", "col"]);

const indentOf = (code: string, offset: number) => {
  const lineStart = code.lastIndexOf("\n", offset - 1) + 1;
  return /^[ \t]*/.exec(code.slice(lineStart))![0];
};

/** Adds the import unless the name is already imported; refuses when the name means something else in the file. */
export function addImport(code: string, file: string, name: string, line: string): { code: string } | { error: string } {
  const ast = parseCode(code, file);
  const imports = ast.program.body.filter((s): s is t.ImportDeclaration => s.type === "ImportDeclaration");
  if (imports.some((s) => s.specifiers.some((sp) => sp.local.name === name))) return { code };
  let declared = false;
  walk(ast, (n) => {
    if ((n.type === "FunctionDeclaration" || n.type === "ClassDeclaration") && n.id?.name === name) declared = true;
    if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.id.name === name) declared = true;
    return declared;
  });
  if (declared) return { error: `${file} already has its own ${name}. Rename the new component first.` };
  const last = imports[imports.length - 1];
  if (last?.end != null) return { code: `${code.slice(0, last.end)}\n${line}${code.slice(last.end)}` };
  return { code: `${line}\n${code}` };
}

/** Puts `jsx` before, after or inside the element at the target, and adds `importText` for `name` (when it needs one). */
export function placeJsx(
  code: string,
  file: string,
  target: { line: number; column: number } | "root",
  position: PlacePosition,
  jsx: string,
  name?: string,
  importText?: string,
): { code: string } | { error: string } {
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return { error: `${file} doesn't parse right now.` };
  }
  const hit = target === "root" ? findRootJsx(ast) : findJsxAt(ast, target.line, target.column);
  if (!hit) return { error: `Couldn't find that element in ${file}. Save the file and try again.` };
  const el = hit.node;
  const tag = el.openingElement.name.type === "JSXIdentifier" ? el.openingElement.name.name : "";
  if ((position === "inside-start" || position === "inside-end") && VOID.has(tag)) {
    return { error: `<${tag}> can't hold anything. Place it before or after instead.` };
  }
  const start = el.start!;
  const end = el.end!;
  const indent = indentOf(code, start);
  let next: string;
  if (position === "inside-start" || position === "inside-end") {
    if (!el.closingElement) return { error: "That element can't hold children. Place it before or after instead." };
    if (position === "inside-start") {
      const at = el.openingElement.end!;
      next = `${code.slice(0, at)}\n${indent}  ${jsx}${code.slice(at)}`;
    } else {
      const at = el.closingElement.start!;
      const lineStart = code.lastIndexOf("\n", at - 1) + 1;
      next = /^\s*$/.test(code.slice(lineStart, at))
        ? `${code.slice(0, lineStart)}${indent}  ${jsx}\n${code.slice(lineStart)}`
        : `${code.slice(0, at)}${jsx}${code.slice(at)}`;
    }
  } else {
    const inJsx = hit.parent?.type === "JSXElement" || hit.parent?.type === "JSXFragment";
    const original = code.slice(start, end);
    if (inJsx) {
      next =
        position === "before"
          ? `${code.slice(0, start)}${jsx}\n${indent}${code.slice(start)}`
          : `${code.slice(0, end)}\n${indent}${jsx}${code.slice(end)}`;
    } else {
      // The component's own root: siblings need a fragment around them.
      const pair = position === "before" ? `${jsx}\n${indent}${original}` : `${original}\n${indent}${jsx}`;
      next = `${code.slice(0, start)}<>\n${indent}${pair}\n${indent}</>${code.slice(end)}`;
    }
  }
  return name && importText ? addImport(next, file, name, importText) : { code: next };
}
