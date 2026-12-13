import fs from "node:fs";
import { parse } from "@babel/parser";
import type * as t from "@babel/types";
import type { LineRange, SourceView, SourceViewRequest } from "@point-edit/core";
import { resolveProjectFile } from "./apply.js";

/**
 * The code behind a selected element: the top-level declaration (usually the
 * component function) that contains its JSX, with the element's own lines
 * marked. Read-only, and only for files inside the project.
 */

const MAX_LINES = 300;
const WINDOW = 40;

type Hit = { element: t.JSXElement; statement: t.Node | null };

function find(ast: t.File, line: number, column: number): Hit | null {
  let hit: Hit | null = null;
  const visit = (node: unknown, statement: t.Node | null) => {
    if (hit || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, statement);
      return;
    }
    const n = node as t.Node;
    const loc = n.type === "JSXElement" ? n.openingElement.loc?.start : null;
    if (loc && loc.line === line && loc.column + 1 === column) {
      hit = { element: n as t.JSXElement, statement };
      return;
    }
    for (const key of Object.keys(n)) {
      if (key === "loc" || key.endsWith("Comments")) continue;
      visit((n as unknown as Record<string, unknown>)[key], statement);
    }
  };
  for (const statement of ast.program.body) visit(statement, statement);
  return hit;
}

/** The lines of the element at line:column, and of the top-level declaration that holds it. */
export function locate(code: string, file: string, line: number, column: number): { component?: LineRange; element?: LineRange } {
  let hit: Hit | null = null;
  try {
    hit = find(
      parse(code, { sourceType: "module", plugins: /\.tsx?$/.test(file) ? ["jsx", "typescript"] : ["jsx"] }),
      line,
      column,
    );
  } catch {
    // Doesn't parse: the editor shows the whole file.
  }
  const range = (node?: t.Node | null) => (node?.loc ? { start: node.loc.start.line, end: node.loc.end.line } : undefined);
  return { component: range(hit?.statement), element: range(hit?.element) };
}

export function readSourceView(root: string, request: SourceViewRequest): SourceView {
  const { file, line, column } = request;
  if (typeof file !== "string" || !Number.isInteger(line) || !Number.isInteger(column)) {
    return { ok: false, error: "Malformed request." };
  }
  const absolute = resolveProjectFile(root, file);
  if (!absolute) return { ok: false, error: `${file} isn't a JSX/TSX file inside the project.` };
  let code: string;
  try {
    code = fs.readFileSync(absolute, "utf8");
  } catch {
    return { ok: false, error: `Couldn't read ${file}.` };
  }
  const all = code.split("\n");
  const slice = (from: number, to: number, element?: { start: number; end: number }, partial?: boolean): SourceView => {
    const start = Math.max(1, from);
    const end = Math.min(all.length, to);
    return { ok: true, file, start, lines: all.slice(start - 1, end), element, partial };
  };

  let hit: Hit | null = null;
  try {
    const ast = parse(code, {
      sourceType: "module",
      plugins: /\.tsx?$/.test(file) ? ["jsx", "typescript"] : ["jsx"],
    });
    hit = find(ast, line, column);
  } catch {
    // Mid-edit files may not parse; fall back to a window around the line.
  }
  if (!hit?.element.loc) return slice(line - 15, line + 15, { start: line, end: line }, true);

  const element = { start: hit.element.loc.start.line, end: hit.element.loc.end.line };
  const from = hit.statement?.loc?.start.line ?? element.start;
  const to = hit.statement?.loc?.end.line ?? element.end;
  if (to - from + 1 <= MAX_LINES) return slice(from, to, element);
  return slice(Math.max(from, element.start - WINDOW), Math.min(to, element.end + WINDOW), element, true);
}
