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

const FUNCTIONS = new Set([
  "ArrowFunctionExpression",
  "FunctionExpression",
  "FunctionDeclaration",
  "ObjectMethod",
  "ClassMethod",
]);
const jsxNameOf = (el: t.JSXElement) => {
  const n = el.openingElement.name;
  return n.type === "JSXIdentifier" ? n.name : n.type === "JSXMemberExpression" ? n.property.name : "";
};

/** How many times the file renders `<name>`. */
export function countUses(ast: t.File, name: string): number {
  let n = 0;
  walk(ast.program, (node) => {
    if (node.type === "JSXElement" && jsxNameOf(node as t.JSXElement) === name) n++;
  });
  return n;
}

/**
 * Where `<Name />` is used in a file (its `nth` use, in source order): the
 * element, and the child of the surrounding JSX that holds it (the element
 * itself, or `{open && <Name />}`), which is what goes before or after it.
 * A use inside a callback (a list's .map) is refused: anything put next to
 * it would repeat for every item.
 */
export type Usage = { usage: string; nth: number; within?: { line: number; column: number }; outside?: boolean };
/** Where an element is: by its opening tag, as in data-pe-id. `outside`: beside the list that makes it. */
export type Point = { line: number; column: number; outside?: boolean };
export function findUsage(
  ast: t.File,
  name: string,
  nth: number,
  within?: Usage["within"],
  outside?: boolean,
): { element: t.JSXElement; slot: t.Node; inJsx: boolean } | { error: string; found?: boolean } {
  const uses: { element: t.JSXElement; slot: t.Node; inJsx: boolean }[] = [];
  const visit = (node: unknown, stack: t.Node[]) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((child) => visit(child, stack));
    const n = node as t.Node;
    if (typeof n.type !== "string") return;
    if (n.type === "JSXElement" && jsxNameOf(n) === name) {
      // What goes before or after it: itself, or the `{open && <Name />}` child of the JSX around it.
      let slot: t.Node = n;
      let inJsx = false;
      for (let i = stack.length - 1; i >= 0; i--) {
        const up = stack[i];
        if (up.type === "JSXElement" || up.type === "JSXFragment") {
          inJsx = up.children.includes(slot as t.JSXElement);
          break;
        }
        if (FUNCTIONS.has(up.type)) break;
        slot = up;
      }
      // Returned directly or passed as a prop: no JSX around it, so a neighbour needs a fragment.
      uses.push({ element: n, slot: inJsx ? slot : n, inJsx });
    }
    const next = [...stack, n];
    for (const key of Object.keys(n)) {
      if (key === "loc" || key === "start" || key === "end" || key.endsWith("Comments") || key === "extra") continue;
      visit((n as unknown as Record<string, unknown>)[key], next);
    }
  };
  visit(ast.program, []);
  // Only the uses inside the element that holds it on the page, when we know it.
  const box = within ? findJsxAt(ast, within.line, within.column)?.node : undefined;
  if (box) uses.splice(0, uses.length, ...uses.filter((u) => u.element.start! > box.start! && u.element.end! <= box.end!));
  if (!uses.length) return { error: `Couldn't find where <${name} /> is used.` };
  const use = uses[Math.min(Math.max(0, nth), uses.length - 1)];
  // Inside a list's .map callback: anything next to it would repeat for every item.
  let inList = false;
  walk(ast.program, (n) => {
    if (n.type !== "CallExpression") return;
    if (n.arguments.some((a) => FUNCTIONS.has(a.type) && perItem(a, n) && a.start! <= use.element.start! && a.end! >= use.element.end!))
      return (inList = true);
  });
  if (inList && !outside) {
    return {
      found: true,
      error: `${name} is rendered in a list here, so the change would repeat for every item. Use the list's container instead.`,
    };
  }
  return use;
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

const isJsx = (n: t.Node | undefined): n is t.JSXElement | t.JSXFragment => n?.type === "JSXElement" || n?.type === "JSXFragment";

/** A callback run once per item, as in `items.map((i) => <li />)`. */
const perItem = (fn: t.Node, call: t.Node | undefined) =>
  call?.type === "CallExpression" &&
  call.arguments.includes(fn as t.Expression) &&
  call.callee.type === "MemberExpression" &&
  call.callee.property.type === "Identifier" &&
  /^(?:map|flatMap|from)$/.test(call.callee.property.name);

/** What's around a node, outermost first. */
function around(ast: t.File, node: t.Node): t.Node[] {
  let found: t.Node[] = [];
  const visit = (at: unknown, stack: t.Node[]): boolean => {
    if (!at || typeof at !== "object") return false;
    if (Array.isArray(at)) return at.some((child) => visit(child, stack));
    const n = at as t.Node;
    if (typeof n.type !== "string" || n.start! > node.start! || n.end! < node.end!) return false;
    if (n === node) {
      found = stack;
      return true;
    }
    return Object.keys(n).some(
      (key) =>
        key !== "loc" && key !== "extra" && !key.endsWith("Comments") && visit((n as unknown as Record<string, unknown>)[key], [...stack, n]),
    );
  };
  visit(ast.program, []);
  return found;
}

/**
 * What a neighbour of `el` goes beside. In `{open && <p />}` and in one side
 * of `a ? b : c` that's the whole expression, so the neighbour always shows.
 * In a list's callback it's the element, so it shows once per item, unless
 * it goes `outside` the list.
 */
export function besideOf(ast: t.File, el: t.JSXElement, outside = false): { slot: t.Node; inJsx: boolean; perItem: boolean } {
  const up = around(ast, el);
  let at: t.Node = el;
  let list = false;
  for (let i = up.length - 1; i >= 0; i--) {
    const holder = up[i];
    if (isJsx(holder)) {
      const inJsx = holder.children.includes(at as t.JSXElement);
      return { slot: inJsx ? at : el, inJsx, perItem: list && !inJsx };
    }
    if (FUNCTIONS.has(holder.type)) {
      if (!perItem(holder, up[i - 1])) break;
      list = true;
      if (!outside) return { slot: el, inJsx: false, perItem: true };
    }
    at = holder;
  }
  return { slot: el, inJsx: false, perItem: list };
}

/** Would a change there show once per item of a list? */
export function repeats(code: string, file: string, target: Point | Usage | "root", position: PlacePosition): boolean {
  if (target === "root") return false;
  const ast = parseCode(code, file);
  const el =
    "usage" in target
      ? findUsage(ast, target.usage, target.nth, target.within, true)
      : { element: findJsxAt(ast, target.line, target.column)?.node };
  if ("error" in el || !el.element) return false;
  const up = around(ast, el.element);
  const lists = up.filter((n, i) => FUNCTIONS.has(n.type) && perItem(n, up[i - 1])).length;
  const beside = position === "before" || position === "after";
  // Outside its own list, it can still be in another one around that.
  return lists > (beside && target.outside ? 1 : 0);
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
  // Another name from the same place joins its import.
  const [, wanted, from] = /^import \{ (.+) \} from "(.+)";$/.exec(line) ?? [];
  const same = wanted && imports.find((s) => s.source.value === from && s.importKind !== "type" && s.specifiers.some((sp) => sp.type === "ImportSpecifier"));
  if (same) {
    const { end } = same.specifiers.at(-1)!;
    return { code: `${code.slice(0, end!)}, ${wanted}${code.slice(end!)}` };
  }
  const last = imports[imports.length - 1];
  if (last?.end != null) return { code: `${code.slice(0, last.end)}\n${line}${code.slice(last.end)}` };
  // The first import: after `"use client"`, which only counts at the top, and apart from the code.
  const top = ast.program.directives.at(-1)?.end ?? 0;
  const rest = code.slice(top).replace(/^(?:[ \t]*\r?\n)+/, "");
  return { code: `${top ? `${code.slice(0, top)}\n\n` : ""}${line}\n\n${rest}` };
}

/** Text to put in at an offset, in place of the next `drop` characters. */
export type Insertion = { at: number; text: string; drop?: number };
export const insertAll = (code: string, insertions: Insertion[]) =>
  [...insertions]
    .sort((x, y) => y.at - x.at)
    .reduce((text, { at, text: add, drop = 0 }) => text.slice(0, at) + add + text.slice(at + drop), code);
const FRAGMENT = 'import { Fragment } from "react";';
/** A list's items need their key on what's around them, which `<>` can't have. */
export const withFragment = (code: string, file: string, insertions: Insertion[]) =>
  insertions.some((i) => i.text.startsWith("<Fragment ")) ? addImport(code, file, "Fragment", FRAGMENT) : { code };

/** What to insert, and where in the file, to put `jsx` before, after or inside the element at the target. */
export function placement(
  code: string,
  file: string,
  target: Point | Usage | "root",
  position: PlacePosition,
  jsx: string,
): Insertion[] | { error: string } {
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return { error: `${file} doesn't parse right now.` };
  }
  let el: t.JSXElement;
  let slot: t.Node;
  let inJsx: boolean;
  if (typeof target === "object" && "usage" in target) {
    const use = findUsage(ast, target.usage, target.nth, target.within, target.outside);
    if ("error" in use) return use;
    el = use.element;
  } else {
    const hit = target === "root" ? findRootJsx(ast) : findJsxAt(ast, target.line, target.column);
    if (!hit) return { error: `Couldn't find that element in ${file}. Save the file and try again.` };
    el = hit.node;
  }
  const beside = besideOf(ast, el, target !== "root" && target.outside);
  ({ slot, inJsx } = beside);
  const tag = jsxNameOf(el);
  const start = slot.start!;
  const end = slot.end!;
  const indent = indentOf(code, start);
  if (position === "inside-start" || position === "inside-end") {
    if (VOID.has(tag)) return { error: `<${tag}> can't hold anything. Place it before or after instead.` };
    if (!el.closingElement) return { error: "That element can't hold children. Place it before or after instead." };
    if (position === "inside-start") return [{ at: el.openingElement.end!, text: `\n${indent}  ${jsx}` }];
    const at = el.closingElement.start!;
    const lineStart = code.lastIndexOf("\n", at - 1) + 1;
    return /^\s*$/.test(code.slice(lineStart, at)) ? [{ at: lineStart, text: `${indent}  ${jsx}\n` }] : [{ at, text: jsx }];
  }
  const before = position === "before";
  if (inJsx) return [before ? { at: start, text: `${jsx}\n${indent}` } : { at: end, text: `\n${indent}${jsx}` }];
  // Nothing around it (a component's own root, a lone prop, a list's item): siblings need a fragment.
  const key = beside.perItem
    ? el.openingElement.attributes.find((a): a is t.JSXAttribute => a.type === "JSXAttribute" && a.name.name === "key")
    : undefined;
  const tagName = key ? "Fragment" : "";
  const keyed = key ? ` ${code.slice(key.start!, key.end!)}` : "";
  // The space before it goes too.
  const from = key && /\s/.test(code[key.start! - 1]) ? key.start! - 1 : key?.start;
  return [
    { at: start, text: `<${tagName}${keyed}>\n${indent}${before ? `${jsx}\n${indent}` : ""}` },
    ...(key ? [{ at: from!, text: "", drop: key.end! - from! }] : []),
    { at: end, text: `${before ? "" : `\n${indent}${jsx}`}\n${indent}</${tagName}>` },
  ];
}

/** The plain-string className of a tag, `null` when it has none, or "computed" when code builds it. */
export function classNameOf(el: t.JSXElement): { value: string; start: number; end: number } | null | "computed" {
  for (const a of el.openingElement.attributes) {
    if (a.type !== "JSXAttribute" || a.name.name !== "className") continue;
    const v = a.value?.type === "JSXExpressionContainer" ? a.value.expression : a.value;
    return v?.type === "StringLiteral" ? { value: v.value, start: v.start!, end: v.end! } : "computed";
  }
  return null;
}

/** Makes the container at the target the reference for free positions inside it. */
export function makeRelative(
  code: string,
  file: string,
  target: { line: number; column: number } | Usage | "root",
): Insertion[] | { error: string } {
  const ast = parseCode(code, file);
  const el =
    target === "root" ? findRootJsx(ast)?.node : "usage" in target ? undefined : findJsxAt(ast, target.line, target.column)?.node;
  if (!el) return { error: `Couldn't find that container in ${file}. Save the file and try again.` };
  const cls = classNameOf(el);
  if (cls === "computed")
    return { error: "That container's classes are computed in code, so it can't hold free positions. Drop it on another one." };
  if (!cls) return [{ at: el.openingElement.name.end!, text: ' className="relative"' }];
  if (/(?:^|\s)(?:relative|absolute|fixed|sticky)(?:\s|$)/.test(cls.value)) return [];
  return [{ at: cls.start + 1, text: cls.value.trim() ? "relative " : "relative" }];
}

/** Puts `jsx` before, after or inside the element at the target, and adds `importText` for `name` (when it needs one). */
export function placeJsx(
  code: string,
  file: string,
  target: Point | Usage | "root",
  position: PlacePosition,
  jsx: string,
  name?: string,
  importText?: string,
  relative?: boolean,
): { code: string } | { error: string } {
  const add = placement(code, file, target, position, jsx);
  if ("error" in add) return add;
  const ref = relative ? makeRelative(code, file, target) : [];
  if ("error" in ref) return ref;
  const next = withFragment(insertAll(code, [...add, ...ref]), file, add);
  return !("error" in next) && name && importText ? addImport(next.code, file, name, importText) : next;
}

/** Drops the import of `name` when nothing in the file uses it any more. */
export function removeImportIfUnused(code: string, file: string, name: string): string {
  const ast = parseCode(code, file);
  let used = false;
  walk(ast.program, (n, parent) => {
    if (used) return true;
    if (parent?.type === "ImportSpecifier" || parent?.type === "ImportDefaultSpecifier") return;
    if ((n.type === "Identifier" || n.type === "JSXIdentifier") && n.name === name) used = true;
  });
  if (used) return code;
  for (const s of ast.program.body) {
    if (s.type !== "ImportDeclaration") continue;
    const spec = s.specifiers.find((sp) => sp.local.name === name);
    if (!spec) continue;
    if (s.specifiers.length === 1) {
      const end = code[s.end!] === "\n" ? s.end! + 1 : s.end!;
      const before = code.slice(0, s.start!);
      // The blank line that set it apart goes with it.
      return before + (/^$|\n\r?\n$/.test(before) ? code.slice(end).replace(/^(?:\r?\n)+/, "") : code.slice(end));
    }
    const others = s.specifiers.filter((sp) => sp !== spec);
    const def = others.find((sp) => sp.type === "ImportDefaultSpecifier");
    const named = others.filter((sp) => sp.type === "ImportSpecifier").map((sp) => code.slice(sp.start!, sp.end!));
    const clause = [def ? def.local.name : "", named.length ? `{ ${named.join(", ")} }` : ""].filter(Boolean).join(", ");
    return `${code.slice(0, s.start!)}import ${clause} from ${code.slice(s.source.start!, s.end!)}${code.slice(s.end!)}`;
  }
  return code;
}

/** Puts `jsx` in place of the element at the target (or the use of a component), with the import, dropping the old one if unused. */
export function replaceJsx(
  code: string,
  file: string,
  target: { line: number; column: number } | Usage,
  jsx: string,
  name: string,
  importText: string,
): { code: string } | { error: string } {
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return { error: `${file} doesn't parse right now.` };
  }
  let el: t.JSXElement;
  if ("usage" in target) {
    const use = findUsage(ast, target.usage, target.nth, target.within);
    if ("error" in use) return use;
    el = use.element;
  } else {
    const hit = findJsxAt(ast, target.line, target.column);
    if (!hit) return { error: `Couldn't find that element in ${file}. Save the file and try again.` };
    el = hit.node;
  }
  const old = jsxNameOf(el);
  let next = `${code.slice(0, el.start!)}${jsx}${code.slice(el.end!)}`;
  if ("usage" in target && old && old !== name) next = removeImportIfUnused(next, file, old);
  return addImport(next, file, name, importText);
}
