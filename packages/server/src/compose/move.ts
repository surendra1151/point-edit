import path from "node:path";
import traverseModule, { type NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import type { PlacePosition } from "@point-edit/core";
import { parseCode } from "../code/checks.js";
import { addImport, findJsxAt, findUsage, insertAll, placement, removeImportIfUnused, type Usage } from "./place.js";

/**
 * Moves or copies JSX that already exists, within a file or to another one,
 * with no AI. The element keeps its code; what it needs comes along
 * (imports) or must already be there (variables, props): when a variable
 * wouldn't exist at the new place, the move is refused instead of breaking
 * the component.
 */

// CommonJS default export, seen through Node's ESM interop or a bundler's.
const traverse = ((traverseModule as unknown as { default?: typeof traverseModule }).default ??
  traverseModule) as typeof traverseModule;

export type Spot = { code: string; file: string; at: { line: number; column: number } | Usage | "root" };
export type Moved = { to: string; from?: string } | { error: string; locals?: string[] };

const isJsxParent = (n: t.Node | null | undefined) => n?.type === "JSXElement" || n?.type === "JSXFragment";

/** The element at a spot and what moves with it: itself, or the `{open && <p />}` around it. */
function locate(ast: t.File, spot: Spot): { path: NodePath; slot: NodePath; inJsx: boolean } | { error: string } {
  let node: t.Node | undefined;
  if (spot.at === "root") return { error: "Pick an element to move." };
  if ("usage" in spot.at) {
    const use = findUsage(ast, spot.at.usage, spot.at.nth, spot.at.within);
    if ("error" in use) return use;
    node = use.element;
  } else node = findJsxAt(ast, spot.at.line, spot.at.column)?.node;
  if (!node) return { error: `Couldn't find that element in ${spot.file}. Save the file and try again.` };
  let found: NodePath | undefined;
  traverse(ast, {
    enter(p) {
      if (p.node !== node) return;
      found = p;
      p.stop();
    },
  });
  if (!found) return { error: "Couldn't find that element." };
  let slot: NodePath = found;
  while (slot.parentPath && !isJsxParent(slot.parent) && !slot.isFunction()) slot = slot.parentPath;
  const inJsx = isJsxParent(slot.parent) && slot.listKey === "children";
  return { path: found, slot: inJsx ? slot : found, inJsx };
}

/** Names the JSX reads from outside itself, with where each is defined. */
function reads(slot: NodePath) {
  const out = new Map<string, NodePath | null>();
  const add = (name: string, p: NodePath) => {
    const binding = p.scope.getBinding(name);
    // Defined inside the moved code itself (a .map callback's item): it comes along.
    if (binding && binding.path.findParent((up) => up === slot)) return;
    out.set(name, binding?.path ?? null);
  };
  slot.traverse({
    ReferencedIdentifier(p: NodePath<t.Identifier | t.JSXIdentifier>) {
      const { name } = p.node;
      if (p.isJSXIdentifier() && /^[a-z]/.test(name) && p.parent.type !== "JSXMemberExpression") return;
      add(name, p);
    },
  });
  return out;
}

const moduleOf = (file: string, spec: string) =>
  spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) : spec;

/** The import a binding needs in another file, with a relative path rewritten. */
function importFor(binding: NodePath, name: string, from: string, to: string): string | null {
  const decl = binding.parent;
  if (decl?.type !== "ImportDeclaration") return null;
  const source = moduleOf(from, decl.source.value);
  let spec = source;
  if (decl.source.value.startsWith(".")) {
    spec = path.posix.relative(path.posix.dirname(to), source);
    if (!spec.startsWith(".")) spec = `./${spec}`;
  }
  const s = binding.node;
  if (s.type === "ImportDefaultSpecifier") return `import ${name} from "${spec}";`;
  if (s.type === "ImportNamespaceSpecifier") return `import * as ${name} from "${spec}";`;
  if (s.type !== "ImportSpecifier") return null;
  const imported = s.imported.type === "Identifier" ? s.imported.name : s.imported.value;
  return `import { ${imported === name ? name : `${imported} as ${name}`} } from "${spec}";`;
}

const list = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Cuts a range, and its line when nothing else is on it. */
function cut(code: string, start: number, end: number) {
  const lineStart = code.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = code.indexOf("\n", end);
  const alone = /^\s*$/.test(code.slice(lineStart, start)) && /^\s*$/.test(code.slice(end, lineEnd < 0 ? code.length : lineEnd));
  return alone ? { start: lineStart, end: lineEnd < 0 ? code.length : lineEnd + 1 } : { start, end };
}

const MARK = "__point_edit_moved__";

/** The element's own code, for handing to the AI. */
export function jsxAt(spot: Spot): string {
  const hit = locate(parseCode(spot.code, spot.file), spot);
  return "error" in hit ? "" : spot.code.slice(hit.path.node.start!, hit.path.node.end!);
}

/** Swaps the margin classes on the first tag for ones that fit the new neighbours. Only plain string classes. */
function respace(jsx: string, spacing: string): string {
  const margins = spacing
    .split(/\s+/)
    .filter((c) => /^-?m[tby]-[\w./[\]]+$/.test(c))
    .join(" ");
  const tag = /^<[\w.]+[^>]*?\sclassName="([^"]*)"/.exec(jsx);
  if (!tag) return jsx;
  const classes = tag[1].split(/\s+/).filter((c) => c && !/^-?m[tby]-/.test(c));
  return (
    tag[0].replace(/className="[^"]*"/, `className="${[...classes, margins].filter(Boolean).join(" ")}"`) +
    jsx.slice(tag[0].length)
  );
}

export function moveJsx(from: Spot, to: Spot, position: PlacePosition, copy: boolean, spacing?: string): Moved {
  const same = from.file === to.file;
  let ast: t.File;
  let toAst: t.File;
  try {
    ast = parseCode(from.code, from.file);
    toAst = same ? ast : parseCode(to.code, to.file);
  } catch {
    return { error: "That file doesn't parse right now. Fix it, then try again." };
  }
  const src = locate(ast, from);
  if ("error" in src) return src;
  if (!copy && !src.inJsx) {
    return {
      error:
        "That's the outer element of what its component returns (or one item of a list), so it can't move out. Copy it instead.",
    };
  }
  // A copy is just the element; a move takes its condition along.
  const slot = copy ? src.path : src.slot;
  const { start, end } = slot.node as { start: number; end: number };

  // What it reads must mean the same thing at the new place.
  const at = to.at === "root" ? null : locate(toAst, to);
  if (at && "error" in at) return at;
  const inside = position === "inside-start" || position === "inside-end";
  if (same && at && at.path.node.start! >= start && at.path.node.end! <= end) {
    if (!(copy && !inside)) return { error: copy ? "It can't be copied into itself." : "It can't move inside itself." };
  }
  const scope = at?.path.scope;
  const imports: { name: string; line: string }[] = [];
  const locals: string[] = [];
  for (const [name, binding] of reads(slot)) {
    if (!binding) continue; // a global
    if (same) {
      if (scope && scope.getBinding(name)?.path !== binding) locals.push(name);
      continue;
    }
    const line = importFor(binding, name, from.file, to.file);
    const there = scope?.getBinding(name)?.path;
    if (!line) locals.push(name);
    else if (there && importFor(there, name, to.file, to.file) !== line) {
      return { error: `${to.file.split("/").pop()} already uses the name ${name} for something else.` };
    } else imports.push({ name, line });
  }
  if (locals.length) {
    return {
      error: `It uses ${list(locals)}, which ${locals.length > 1 ? "don't" : "doesn't"} exist there.`,
      locals,
    };
  }

  // Re-indent: later lines lose the old indent; placing adds the new one.
  const indentAt = (code: string, offset: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf("\n", offset - 1) + 1))![0];
  const oldIndent = indentAt(from.code, start);
  const own = from.code.slice(start, end);
  const lines = (spacing === undefined ? own : respace(own, spacing)).split("\n");
  const fill = (code: string) => {
    const pos = code.indexOf(MARK);
    const indent = indentAt(code, pos);
    const text = lines.map((l, i) =>
      i && l.trim() ? indent + (l.startsWith(oldIndent) ? l.slice(oldIndent.length) : l.trimStart()) : l,
    );
    return code.replace(MARK, () => text.join("\n"));
  };

  const insertions = placement(to.code, to.file, to.at, position, MARK);
  if ("error" in insertions) return insertions;
  if (same && !copy) {
    const gone = cut(from.code, start, end);
    // Both edits are offsets in the same original text: insert after the cut first, then cut, then before it.
    const tail = insertAll(
      from.code.slice(gone.end),
      insertions.filter((i) => i.at >= gone.end).map((i) => ({ ...i, at: i.at - gone.end })),
    );
    const head = insertAll(
      from.code.slice(0, gone.start),
      insertions.filter((i) => i.at <= gone.start),
    );
    const code = fill(head + tail);
    return code === from.code ? { error: "It's already there." } : { to: code };
  }
  let code = fill(insertAll(to.code, insertions));
  for (const i of imports) {
    const r = addImport(code, to.file, i.name, i.line);
    if ("error" in r) return r;
    code = r.code;
  }
  if (copy) return { to: code };
  const gone = cut(from.code, start, end);
  let left = from.code.slice(0, gone.start) + from.code.slice(gone.end);
  for (const i of imports) left = removeImportIfUnused(left, from.file, i.name);
  return { to: code, from: left };
}
