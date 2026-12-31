import path from "node:path";
import traverseModule, { type NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import { atPosition, cleanPosition, inFlow, respace, type FreePosition, type PlacePosition } from "@point-edit/core";
import { parseCode } from "../code/checks.js";
import {
  addImport,
  classNameOf,
  findJsxAt,
  findUsage,
  insertAll,
  makeRelative,
  placement,
  removeImportIfUnused,
  withFragment,
  type Point,
  type Usage,
} from "./place.js";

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

export type Spot = { code: string; file: string; at: Point | Usage | "root" };
export type Moved = { to: string; from?: string } | { error: string; locals?: string[] };

const isJsxParent = (n: t.Node | null | undefined) => n?.type === "JSXElement" || n?.type === "JSXFragment";

/** The element at a spot and what moves with it: itself, or the `{open && <p />}` around it. */
export function locate(ast: t.File, spot: Spot): { path: NodePath; slot: NodePath; inJsx: boolean } | { error: string } {
  let node: t.Node | undefined;
  if (spot.at === "root") return { error: "Pick an element to move." };
  if ("usage" in spot.at) {
    const use = findUsage(ast, spot.at.usage, spot.at.nth, spot.at.within, spot.at.outside);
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

/** Names the JSX reads from outside itself, with where each is defined. A copy leaves its `ref` and `key` behind. */
export function reads(slot: NodePath, copy: boolean) {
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
      const attribute = copy && p.findParent((up) => up.isJSXAttribute() || up === slot);
      if (attribute && attribute.isJSXAttribute() && /^(?:ref|key)$/.test(String(attribute.node.name.name))) return;
      add(name, p);
    },
  });
  return out;
}

export const moduleOf = (file: string, spec: string) =>
  spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) : spec;

/** The import a binding needs in another file, with a relative path rewritten. */
export function importFor(binding: NodePath, name: string, from: string, to: string): string | null {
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

export const list = (names: string[]) =>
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

/**
 * The moved code with classes for its new place. A free position goes on the
 * element itself when its classes are plain text, else on a wrapper (a
 * component may not take a className).
 */
function restyle(code: string, element: t.JSXElement, slot: t.Node, indent: string, spacing?: string, free?: string): string {
  const own = code.slice(slot.start!, slot.end!);
  const cls = classNameOf(element);
  const html = element.openingElement.name.type === "JSXIdentifier" && /^[a-z]/.test(element.openingElement.name.name);
  if (free && (slot !== element || !html || cls === "computed")) {
    const lines = own.split("\n").map((l, i) => (i && l.trim() ? `  ${l}` : l));
    return `<div className="${free}">\n${indent}  ${lines.join("\n")}\n${indent}</div>`;
  }
  if (cls === "computed") return own;
  if (!cls) {
    const at = element.openingElement.name.end! - slot.start!;
    return free ? `${own.slice(0, at)} className="${free}"${own.slice(at)}` : own;
  }
  let value = free ? atPosition(cls.value, free) : inFlow(cls.value);
  if (!free && spacing !== undefined) value = respace(value, spacing);
  if (value === cls.value) return own;
  return `${code.slice(slot.start!, cls.start)}"${value}"${code.slice(cls.end, slot.end!)}`;
}

/** The one element a component shows, when that's all there is to it: no state, conditions or values worked out first. */
export function onlyElement(code: string, file: string): Point | null {
  const main = parseCode(code, file).program.body.find((s) => s.type === "ExportDefaultDeclaration")?.declaration;
  if (main?.type !== "FunctionDeclaration" || main.params.length || main.body.body.length !== 1) return null;
  const [only] = main.body.body;
  if (only.type !== "ReturnStatement" || only.argument?.type !== "JSXElement") return null;
  const { line, column } = only.argument.loc!.start;
  return { line, column: column + 1 };
}

/** The code without what the element at `spot` does when it's used, such as `onClick`. */
export function withoutHandlers(spot: Spot): Spot {
  const hit = locate(parseCode(spot.code, spot.file), spot);
  if ("error" in hit) return spot;
  const gone: { start: number; end: number }[] = [];
  hit.path.traverse({
    JSXAttribute(p) {
      if (/^on[A-Z]/.test(String(p.node.name.name))) gone.push({ start: p.node.start!, end: p.node.end! });
    },
  });
  // Its own place stays: everything taken out comes after its start.
  return { ...spot, code: gone.sort((a, b) => b.start - a.start).reduce((code, g) => code.slice(0, g.start).replace(/\s+$/, "") + code.slice(g.end), spot.code) };
}

/** An element as a component of its own, with the imports it needs. */
export function toComponent(from: Spot, file: string, name: string): { code: string } | { error: string; locals?: string[] } {
  const shell = `export default function ${name}() {\n  return (\n    <div>\n    </div>\n  );\n}\n`;
  const moved = moveJsx(from, { file, code: shell, at: "root" }, "inside-end", true, "");
  if ("error" in moved) return moved;
  const at = onlyElement(moved.to, file);
  const holder = at && findJsxAt(parseCode(moved.to, file), at.line, at.column)?.node;
  const only = holder?.children.find((c) => c.type === "JSXElement");
  if (!holder || !only) return { error: "Couldn't copy that element." };
  const jsx = moved.to.slice(only.start!, only.end!).replace(/\n {2}/g, "\n");
  return { code: moved.to.slice(0, holder.start!) + jsx + moved.to.slice(holder.end!) };
}

/** Why an element can't leave the place it's written in. */
function staysIn(path: NodePath): string {
  const holder = path.findParent((p) => p.isJSXAttribute() || p.isFunction());
  if (holder?.isJSXAttribute()) return `It's passed to another component as its ${String(holder.node.name.name)}, so it can't move out. Copy it instead.`;
  if (holder?.parentPath?.isCallExpression())
    return "It's made from a list, once per item, so it can't move out on its own. Move the whole list, or copy it.";
  return "It's the outer element of its component, which has to show something, so it can't move out. Move the component, or copy it.";
}

/**
 * A copy gets names of its own: with the same `id` a label would point to the
 * first one, with the same `name` a form would send both, and a `ref` or a
 * list's `key` can only be for one. Radio buttons share their name on purpose.
 */
function ownNames(jsx: string, file: string, taken: string): string {
  const ast = parseCode(`(${jsx})`, file);
  const edits: { start: number; end: number; text: string }[] = [];
  const text = (a: t.JSXAttribute | undefined) => {
    const v = a?.value?.type === "JSXExpressionContainer" ? a.value.expression : a?.value;
    return v?.type === "StringLiteral" ? v : undefined;
  };
  const attributes = (tag: t.JSXOpeningElement) => tag.attributes.filter((a): a is t.JSXAttribute => a.type === "JSXAttribute");
  const fresh = (name: string) => {
    let n = 2;
    while (taken.includes(`${name}-${n}`)) n++;
    return `${name}-${n}`;
  };
  const tags: t.JSXOpeningElement[] = [];
  traverse(ast, { JSXOpeningElement: (p) => void tags.push(p.node) });
  const ids = new Map<string, string>();
  for (const a of tags.flatMap(attributes)) {
    const id = a.name.name === "id" && text(a)?.value;
    if (id) ids.set(id, fresh(id));
  }
  for (const tag of tags) {
    const all = attributes(tag);
    for (const a of all) {
      const name = String(a.name.name);
      if (name === "ref" || (name === "key" && tag === tags[0])) {
        edits.push({ start: a.start! - 1, end: a.end!, text: "" });
        continue;
      }
      const v = text(a);
      if (!v?.value) continue;
      let to = v.value;
      if (/^(?:id|htmlFor|form|list|aria-(?:labelledby|describedby|controls|owns|errormessage|activedescendant))$/.test(name))
        to = v.value.split(/\s+/).map((id) => ids.get(id) ?? id).join(" ");
      else if (name === "name" && tag.name.type === "JSXIdentifier" && /^(?:input|select|textarea)$/.test(tag.name.name)) {
        const kind = text(all.find((x) => x.name.name === "type"))?.value;
        if (kind !== "radio" && kind !== "checkbox") to = fresh(v.value);
      }
      if (to !== v.value) edits.push({ start: v.start!, end: v.end!, text: JSON.stringify(to) });
    }
  }
  const out = edits.sort((x, y) => y.start - x.start).reduce((code, e) => code.slice(0, e.start) + e.text + code.slice(e.end), `(${jsx})`);
  return out.slice(1, -1);
}

/** The last few files read, kept because a drag asks about every container in them at once. Only ever read from. */
const recent = new Map<string, ReturnType<typeof parseCode>>();
function parsed(code: string, file: string) {
  const key = `${file}\n${code}`;
  const ast = recent.get(key) ?? parseCode(code, file);
  recent.delete(key);
  recent.set(key, ast);
  if (recent.size > 8) recent.delete(recent.keys().next().value!);
  return ast;
}

const ALREADY = "It's already there.";
/** Why an element can't move into a container, or null when it can, or when that can't be told right now. */
export function keptOut(from: Spot, to: Spot): string | null {
  try {
    if ("error" in locate(parsed(from.code, from.file), from)) return null;
    if (to.at !== "root" && "error" in locate(parsed(to.code, to.file), to)) return null;
  } catch {
    return null;
  }
  const moved = moveJsx(from, to, "inside-end", false);
  return "error" in moved && moved.error !== ALREADY ? moved.error : null;
}

export function moveJsx(
  from: Spot,
  to: Spot,
  position: PlacePosition,
  copy: boolean,
  spacing?: string,
  free?: FreePosition,
): Moved {
  const same = from.file === to.file;
  let ast: t.File;
  let toAst: t.File;
  try {
    ast = parsed(from.code, from.file);
    toAst = same ? ast : parsed(to.code, to.file);
  } catch {
    return { error: "That file doesn't parse right now. Fix it, then try again." };
  }
  const src = locate(ast, from);
  if ("error" in src) return src;
  if (!copy && !src.inJsx) {
    return { error: staysIn(src.path) };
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
  let scope = at?.path.scope;
  // Beside the list, its callback's names are gone.
  if (at && !inside && to.at !== "root" && to.at.outside) scope = at.path.getFunctionParent()?.parentPath?.scope ?? scope;
  const imports: { name: string; line: string }[] = [];
  const locals: string[] = [];
  for (const [name, binding] of reads(slot, copy)) {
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
  const place = free && cleanPosition(free.classes);
  const styled = restyle(from.code, src.path.node as t.JSXElement, slot.node, oldIndent, spacing, place);
  const lines = (copy ? ownNames(styled, from.file, to.code) : styled).split("\n");
  const fill = (code: string) => {
    const pos = code.indexOf(MARK);
    const indent = indentAt(code, pos);
    const text = lines.map((l, i) =>
      i && l.trim() ? indent + (l.startsWith(oldIndent) ? l.slice(oldIndent.length) : l.trimStart()) : l,
    );
    return code.replace(MARK, () => text.join("\n"));
  };

  const placed = placement(to.code, to.file, to.at, position, MARK);
  if ("error" in placed) return placed;
  const ref = free?.relative ? makeRelative(to.code, to.file, to.at) : [];
  if ("error" in ref) return ref;
  const insertions = [...placed, ...ref];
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
    const code = withFragment(fill(head + tail), from.file, placed);
    if ("error" in code) return code;
    return code.code === from.code ? { error: ALREADY } : { to: code.code };
  }
  const wrapped = withFragment(fill(insertAll(to.code, insertions)), to.file, placed);
  if ("error" in wrapped) return wrapped;
  let { code } = wrapped;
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
