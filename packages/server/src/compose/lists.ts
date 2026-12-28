import fs from "node:fs";
import path from "node:path";
import traverseModule, { type NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import type { ListItem, Setting, SettingValue } from "@point-edit/core";
import { isInProject } from "../apply.js";
import { aliased, readAliases } from "../code/aliases.js";
import { fileAt, parseCode } from "../code/checks.js";
import { bare, literalOf, written } from "./literals.js";
import { locate, type Spot } from "./move.js";
import { insertAll, type Insertion } from "./place.js";

/**
 * Items of a list on the page. What a list shows is in its data, so that is
 * what changes: the array a `.map` goes through, when it's written out in
 * the project's code. Data that is fetched, passed in or kept in state is
 * left alone, and the answer says where it comes from.
 */

// CommonJS default export, seen through Node's ESM interop or a bundler's.
const traverse = ((traverseModule as unknown as { default?: typeof traverseModule }).default ??
  traverseModule) as typeof traverseModule;

type Where = { file: string; code: string };
type Trace = Where & { path: NodePath; name: string; direct: boolean };
type Why = { why: string };

/** One item, and all that's needed to change it. */
export type Item = Where & {
  /** What the list is called in the code. */
  name: string;
  items: t.Expression[];
  index: number;
  /** The field React tells the items apart by; "" when it's the item itself. */
  keyField?: string;
  /** Shown in the order it's written, and all of it. */
  direct: boolean;
  /** The list is used in other places too. */
  elsewhere: boolean;
};

const CHAIN = /^(?:filter|slice|sort|toSorted|reverse|toReversed|concat)$/;
const hidden = (file: string) => file.split("/").some((part) => part.startsWith("."));

/** Something another file exports, as a path into that file. */
function exported(root: string, from: Where, source: string, name: string): Trace | undefined {
  const base = source.startsWith(".") ? [path.resolve(root, path.dirname(from.file), source)] : aliased(readAliases(root), source);
  const absolute = base.map((b) => fileAt(b)).find(Boolean);
  if (!absolute || !isInProject(root, absolute) || !/\.[jt]sx?$/.test(absolute)) return undefined;
  const file = path.relative(root, absolute).split(path.sep).join("/");
  if (hidden(file)) return undefined;
  const code = fs.readFileSync(absolute, "utf8");
  let found: NodePath | undefined;
  traverse(parseCode(code, file), {
    Program(program) {
      const local = (id: string) => {
        const b = program.scope.getBinding(id);
        return b?.path.isVariableDeclarator() && b.constant ? (b.path.get("init") as NodePath) : undefined;
      };
      for (const s of program.get("body")) {
        if (name === "default" && s.isExportDefaultDeclaration()) {
          const d = s.get("declaration") as NodePath;
          found = d.isIdentifier() ? local(d.node.name) : d;
        }
        if (!s.isExportNamedDeclaration() || s.node.source) continue;
        if (s.node.declaration?.type === "VariableDeclaration" && s.node.declaration.declarations.some((d) => d.id.type === "Identifier" && d.id.name === name)) found = local(name);
        for (const sp of s.node.specifiers)
          if (sp.type === "ExportSpecifier" && (sp.exported.type === "Identifier" ? sp.exported.name : sp.exported.value) === name) found = local(sp.local.name);
      }
      program.stop();
    },
  });
  return found && { file, code, path: found, name, direct: true };
}

/** Follows an expression to the value written out in the code. */
function trace(root: string, at: Where, p: NodePath, hops = 0): Trace | Why {
  const said = at.code.slice(p.node.start!, p.node.end!).replace(/\s+/g, " ").slice(0, 40);
  if (hops > 12) return { why: `The list is worked out in code (${said}).` };
  if (/^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ParenthesizedExpression)$/.test(p.type)) return trace(root, at, p.get("expression") as NodePath, hops + 1);
  if (p.isLogicalExpression() && p.node.operator !== "&&") return trace(root, at, p.get("left") as NodePath, hops + 1);
  if (p.isArrayExpression()) {
    const [first] = p.node.elements;
    // `[...items].reverse()`
    if (p.node.elements.length === 1 && first?.type === "SpreadElement") {
      const inner = trace(root, at, p.get("elements.0.argument") as NodePath, hops + 1);
      return "why" in inner ? inner : { ...inner, direct: true };
    }
    return { ...at, path: p, name: "the list", direct: true };
  }
  if (p.isObjectExpression()) return { ...at, path: p, name: "the data", direct: true };
  if (p.isCallExpression()) {
    const callee = p.get("callee") as NodePath;
    const method = callee.isMemberExpression() && callee.node.property.type === "Identifier" ? callee.node.property.name : "";
    if (method && CHAIN.test(method)) {
      const inner = trace(root, at, callee.get("object") as NodePath, hops + 1);
      return "why" in inner ? inner : { ...inner, direct: false };
    }
    return { why: `The list is worked out in code (${said}).` };
  }
  if (p.isMemberExpression() && p.node.property.type === "Identifier" && !p.node.computed) {
    const { name } = p.node.property;
    const holder = trace(root, at, p.get("object") as NodePath, hops + 1);
    if ("why" in holder) return holder;
    const props = holder.path.isObjectExpression() ? (holder.path.get("properties") as NodePath[]) : [];
    const hit = props.find((x) => x.isObjectProperty() && !x.node.computed && nameOfKey(x.node.key) === name);
    if (!hit) return { why: `The list is worked out in code (${said}).` };
    const value = trace(root, holder, hit.get("value") as NodePath, hops + 1);
    return "why" in value ? value : { ...value, name };
  }
  if (p.isIdentifier()) {
    const { name } = p.node;
    const binding = p.scope.getBinding(name);
    if (!binding) return { why: `Couldn't find where ${name} is set.` };
    const decl = binding.path;
    if (decl.isImportSpecifier() || decl.isImportDefaultSpecifier()) {
      const from = (decl.parent as t.ImportDeclaration).source.value;
      const imported = decl.isImportDefaultSpecifier() ? "default" : nameOfKey((decl.node as t.ImportSpecifier).imported)!;
      const there = exported(root, at, from, imported);
      if (!there) return { why: `The list comes from “${from}”, which can't be changed from here.` };
      const value = trace(root, there, there.path, hops + 1);
      return "why" in value ? value : { ...value, name };
    }
    if (decl.isVariableDeclarator()) {
      const init = bare(decl.node.init);
      const callee = init?.type === "CallExpression" ? bare(init.callee as t.Expression) : undefined;
      const called = callee?.type === "Identifier" ? callee.name : callee?.type === "MemberExpression" ? nameOfKey(callee.property) : undefined;
      if (/^use[A-Z]/.test(called ?? "") && called !== "useMemo") return { why: `The list ${name} is kept in state or loaded while the app runs (${called}), so change it in the code.` };
      if (decl.node.id.type !== "Identifier" || !binding.constant || !init) return { why: `The list ${name} changes while the app runs, so change it in the code.` };
      const value = trace(root, at, decl.get("init") as NodePath, hops + 1);
      return "why" in value ? value : { ...value, name };
    }
    if (binding.kind === "param") return { why: `The list comes in as ${name}, so change it where that's set.` };
  }
  return { why: `The list is worked out in code (${said}).` };
}

const nameOfKey = (key: t.Node | null | undefined) => (key?.type === "Identifier" ? key.name : key?.type === "StringLiteral" ? key.value : undefined);
const fieldOf = (item: t.Node, name: string) =>
  item.type === "ObjectExpression" ? item.properties.find((p): p is t.ObjectProperty => p.type === "ObjectProperty" && !p.computed && nameOfKey(p.key) === name) : undefined;

/** The `.map` callback an element is made in, and the list it goes through. */
export function listAround(p: NodePath): { fn: NodePath<t.Function>; list: NodePath } | undefined {
  const fn = p.getFunctionParent();
  const call = fn?.parentPath;
  if (!fn || fn.key !== 0 || fn.listKey !== "arguments" || !call?.isCallExpression()) return undefined;
  const callee = call.get("callee") as NodePath;
  const name = callee.isMemberExpression() || callee.isOptionalMemberExpression() ? nameOfKey(callee.node.property) : undefined;
  return name === "map" || name === "flatMap" ? { fn: fn as NodePath<t.Function>, list: callee.get("object") as NodePath } : undefined;
}

/** The value a key's code comes to for one item; undefined when it can't be told. */
function keyFor(expr: t.Node | null | undefined, params: t.Node[], item: t.Node, index: number): string | undefined {
  const node = bare(expr);
  const [first, second] = params;
  if (!node) return undefined;
  if (node.type === "StringLiteral" || node.type === "NumericLiteral") return String(node.value);
  if (node.type === "Identifier") {
    if (second?.type === "Identifier" && second.name === node.name) return String(index);
    const field = fieldRead(node, first);
    if (field === undefined) return undefined;
    const value = field ? literalOf(bare(fieldOf(item, field)?.value)) : literalOf(bare(item));
    return value === undefined ? undefined : String(value);
  }
  if (node.type === "MemberExpression") {
    const field = fieldRead(node, first);
    const value = field ? literalOf(bare(fieldOf(item, field)?.value)) : undefined;
    return value === undefined ? undefined : String(value);
  }
  if (node.type === "TemplateLiteral") {
    let out = node.quasis[0].value.cooked ?? "";
    for (const [i, e] of node.expressions.entries()) {
      const part = keyFor(e, params, item, index);
      if (part === undefined) return undefined;
      out += part + (node.quasis[i + 1].value.cooked ?? "");
    }
    return out;
  }
  return undefined;
}
/** The field of the item an expression reads; "" for the item itself. */
function fieldRead(node: t.Node, param: t.Node | undefined): string | undefined {
  if (node.type === "Identifier") {
    if (param?.type === "Identifier") return param.name === node.name ? "" : undefined;
    if (param?.type !== "ObjectPattern") return undefined;
    const hit = param.properties.find((p) => p.type === "ObjectProperty" && p.value.type === "Identifier" && p.value.name === node.name);
    return hit?.type === "ObjectProperty" ? nameOfKey(hit.key) : undefined;
  }
  if (node.type === "MemberExpression" && !node.computed && node.object.type === "Identifier" && param?.type === "Identifier" && param.name === node.object.name) return nameOfKey(node.property);
  return undefined;
}

/** The item of a list an element on the page shows. Null when no list makes it. */
export function findItem(root: string, spot: Spot, given: Pick<ListItem, "index" | "key">): Item | Why | null {
  let hit: ReturnType<typeof locate>;
  try {
    hit = locate(parseCode(spot.code, spot.file), spot);
  } catch {
    return { why: "That file doesn't parse right now. Fix it, then try again." };
  }
  if ("error" in hit) return { why: hit.error };
  const around = listAround(hit.path);
  if (!around) return null;
  const { fn, list } = around;
  const found = trace(root, { file: spot.file, code: spot.code }, list);
  if ("why" in found) return found;
  if (!found.path.isArrayExpression()) return { why: "The list is worked out in code." };
  const { elements } = found.path.node;
  if (elements.some((e) => !e || e.type === "SpreadElement")) return { why: `Part of ${found.name} comes from another list, so change it in the code.` };
  const items = elements as t.Expression[];

  // What React tells them apart by: the key on the outermost thing the callback makes.
  let top: NodePath = hit.path;
  for (let up: NodePath | null = hit.path; up && up !== fn; up = up.parentPath) if (up.isJSXElement()) top = up;
  const attr = (top.node as t.JSXElement).openingElement.attributes.find((a): a is t.JSXAttribute => a.type === "JSXAttribute" && a.name.name === "key");
  const expr = attr?.value?.type === "JSXExpressionContainer" ? attr.value.expression : attr?.value;
  const { params } = fn.node;
  const keyField = expr ? fieldRead(bare(expr)!, params[0]) : undefined;
  const known = expr ? items.some((item, i) => keyFor(expr, params, bare(item)!, i) !== undefined) : false;
  const keyed = given.key === undefined || !expr ? [] : items.flatMap((item, i) => (keyFor(expr, params, bare(item)!, i) === given.key ? [i] : []));
  // Its place on the page says which one it is only when every item shows, in order.
  const body = fn.node.body;
  const always = top.parentPath === fn || top.parentPath?.isReturnStatement() && body.type === "BlockStatement" && body.body.filter((s) => s.type === "ReturnStatement" || s.type === "IfStatement").length === 1;
  const byPlace = found.direct && always && given.index >= 0 && given.index < items.length;
  // A key that is only the place says no more than the place.
  const placed = expr ? bare(expr)?.type === "Identifier" && params[1]?.type === "Identifier" && (bare(expr) as t.Identifier).name === params[1].name : true;
  const index = keyed.length === 1 && (!placed || found.direct) ? keyed[0] : byPlace && (keyed.length > 1 || placed || !known || given.key === undefined) ? given.index : -1;
  if (index < 0) return { why: `It can't be told which item of ${found.name} this is, so change it in the code.` };
  const holder = found.path.findParent((p) => p.isVariableDeclarator());
  const id = holder?.isVariableDeclarator() && holder.node.id.type === "Identifier" ? holder.node.id.name : undefined;
  const references = id ? (holder!.scope.getBinding(id)?.referencePaths ?? []).filter((r) => !r.parentPath?.isExportSpecifier() && !r.parentPath?.isExportDefaultDeclaration()) : [];
  return { file: found.file, code: found.code, name: found.name, items, index, keyField, direct: found.direct, elsewhere: references.length > 1 };
}

/** The item's own values, and those other items have. */
export function fieldsOf({ items, index, code }: Item): Setting[] {
  const item = bare(items[index])!;
  const kind = (v: SettingValue): Setting["kind"] => (typeof v === "string" ? "text" : typeof v === "number" ? "number" : "boolean");
  const suggestions = (values: (SettingValue | undefined)[]) => {
    const texts = values.filter((v): v is string => typeof v === "string" && v !== "");
    const distinct = [...new Set(texts)];
    // Values that come back are most likely the only ones there are, such as a tone.
    return distinct.length > 1 && distinct.length < texts.length ? { choices: distinct } : {};
  };
  if (item.type !== "ObjectExpression") {
    const value = literalOf(item);
    return value === undefined ? [] : [{ name: "value", kind: kind(value), value, required: true }];
  }
  const names = new Set<string>();
  for (const one of [item, ...items.map((i) => bare(i)!)]) if (one.type === "ObjectExpression") for (const p of one.properties) if (p.type === "ObjectProperty" && !p.computed) names.add(nameOfKey(p.key) ?? "");
  names.delete("");
  return [...names].flatMap((name): Setting[] => {
    const own = fieldOf(item, name);
    const all = items.map((i) => fieldOf(bare(i)!, name)).map((f) => (f ? literalOf(bare(f.value)) : undefined));
    const value = own && literalOf(bare(own.value));
    if (own && value === undefined) return [{ name, kind: "code", code: code.slice(own.value.start!, own.value.end!).replace(/\s+/g, " ").slice(0, 80) }];
    const like = value ?? all.find((v) => v !== undefined);
    if (like === undefined) return [];
    const inAll = items.every((i) => fieldOf(bare(i)!, name));
    return [{ name, kind: kind(like), ...(kind(like) === "text" && suggestions(all)), ...(value !== undefined && { value }), ...(inAll && { required: true }) }];
  });
}

type Done = { code: string } | { error: string };

export function setField(found: Item, name: string, value: SettingValue | null): Done {
  const { code, items, index, keyField } = found;
  const item = bare(items[index])!;
  const known = fieldsOf(found).find((f) => f.name === name);
  if (!known) return { error: `This item has no ${name}.` };
  if (known.kind === "code") return { error: `${name} is worked out in code, so change it there.` };
  if (value === null && known.required) return { error: `Every item has ${name}, so it can't be empty.` };
  if (value !== null && kindMismatch(known.kind, value)) return { error: `${name} has to be ${known.kind === "number" ? "a number" : known.kind === "boolean" ? "on or off" : "text"}.` };
  const isKey = keyField === name || (keyField === "" && item.type !== "ObjectExpression");
  if (isKey && items.some((other, i) => i !== index && String(literalOf(bare(item.type === "ObjectExpression" ? fieldOf(bare(other)!, name)?.value : other))) === String(value)))
    return { error: `Another item has the ${name} ${JSON.stringify(value)}, and they're told apart by it. Use another one.` };
  if (item.type !== "ObjectExpression") return { code: insertAll(code, [{ at: item.start!, text: written(value!, code.slice(item.start!, item.end!)), drop: item.end! - item.start! }]) };
  const own = fieldOf(item, name);
  if (own && value !== null) {
    const v = bare(own.value)!;
    // `{ title }` has its value where the name is.
    const text = written(value, code.slice(v.start!, v.end!));
    return { code: insertAll(code, [own.shorthand ? { at: own.end!, text: `: ${text}` } : { at: v.start!, text, drop: v.end! - v.start! }]) };
  }
  if (own) return { code: insertAll(code, [cutAt(code, item.properties, item.properties.indexOf(own))]) };
  if (value === null) return { code };
  const last = item.properties.at(-1);
  const like = items.map((i) => fieldOf(bare(i)!, name)).find(Boolean);
  const key = like ? code.slice(like.key.start!, like.key.end!) : name;
  const text = `${key}: ${written(value, last ? quotesNear(code, item) : "")}`;
  if (!last) return { code: insertAll(code, [{ at: item.start! + 1, text: ` ${text} ` }]) };
  return { code: insertAll(code, [{ at: last.end!, text: `,${gapBefore(code, last.start!)}${text}` }]) };
}
const kindMismatch = (kind: Setting["kind"], v: SettingValue) => (kind === "number" ? typeof v !== "number" : kind === "boolean" ? typeof v !== "boolean" : typeof v !== "string");
const quotesNear = (code: string, node: t.Node) => (/["']/.exec(code.slice(node.start!, node.end!))?.[0] ?? "");
/** What stands before it: a new line with its indent, or a space. */
const gapBefore = (code: string, at: number) => /\n[ \t]*$/.exec(code.slice(0, at))?.[0] ?? " ";

/** From an item's own comments to its end. A comment after the one before, on its line, is that one's. */
function rangeOf(items: t.Node[], i: number): { start: number; end: number } {
  const previous = items[i - 1]?.loc?.end.line ?? 0;
  const own = (items[i].leadingComments ?? []).filter((c) => c.loc!.start.line > previous && c.end! <= items[i].start! && c.start! > (items[i - 1]?.end ?? 0));
  return { start: own[0]?.start ?? items[i].start!, end: items[i].end! };
}
/** One of several things between commas, out with its comma. */
export function cutAt(code: string, all: t.Node[], i: number): Insertion {
  const { start, end } = rangeOf(all, i);
  const comma = /^\s*,/.exec(code.slice(end));
  if (comma) {
    const stop = end + comma[0].length;
    const next = /^[ \t]*/.exec(code.slice(stop))![0].length;
    // A line of its own goes whole; between others on one line, the space after it.
    const lineStart = code.lastIndexOf("\n", start - 1) + 1;
    const alone = !code.slice(lineStart, start).trim() && /^[ \t]*\r?\n/.test(code.slice(stop));
    if (alone) return { at: lineStart, text: "", drop: code.indexOf("\n", stop) + 1 - lineStart };
    return { at: start, text: "", drop: stop + (i === all.length - 1 ? 0 : next) - start };
  }
  const from = i ? all[i - 1].end! : start;
  return { at: from, text: "", drop: end - from };
}

export const deleteItem = ({ code, items, index }: Item): Done => ({ code: insertAll(code, [cutAt(code, items, index)]) });

/** The item some places earlier or later. The others close the gap. */
export function stepItem({ code, items, index, name, direct }: Item, by: number): Done {
  if (!direct) return { error: `${name} is sorted or filtered before it shows, so its order comes from the code.` };
  const to = index + Math.round(by);
  if (!by || !items[to]) return { error: Math.abs(by) > 1 ? `${name} has no such place.` : `It's the ${by < 0 ? "first" : "last"} of ${name} already.` };
  const order = [...items.keys()];
  order.splice(to, 0, ...order.splice(index, 1));
  return {
    code: insertAll(
      code,
      order.flatMap((from, at) => {
        const [here, there] = [rangeOf(items, at), rangeOf(items, from)];
        return from === at ? [] : [{ at: here.start, text: code.slice(there.start, there.end), drop: here.end - here.start }];
      }),
    ),
  };
}

/** A copy right after it, with a key of its own. */
export function duplicateItem(found: Item): Done {
  const { code, items, index, keyField } = found;
  const item = bare(items[index])!;
  let copy = code.slice(items[index].start!, items[index].end!);
  const holder = keyField === undefined ? undefined : keyField === "" ? item : bare(fieldOf(item, keyField)?.value);
  const value = literalOf(holder);
  if (keyField !== undefined && value === undefined) return { error: "Its key is worked out in code, so add the item in the code." };
  if (holder && value !== undefined) {
    const taken = items.map((i) => literalOf(bare(keyField ? fieldOf(bare(i)!, keyField)?.value : i)));
    let next: SettingValue;
    if (typeof value === "number") next = Math.max(...taken.filter((v): v is number => typeof v === "number")) + 1;
    else {
      // "team-2" goes on as "team-3"; words as "Home 2".
      const [, stem, dash, n] = /^(.*?)(?:([- ])(\d+))?$/s.exec(String(value))!;
      const join = dash ?? (/\s|^[A-Z]/.test(stem) ? " " : "-");
      let i = n ? Number(n) + 1 : 2;
      while (taken.includes(`${stem}${join}${i}`)) i++;
      next = `${stem}${join}${i}`;
    }
    const from = items[index].start!;
    copy = copy.slice(0, holder.start! - from) + written(next, code.slice(holder.start!, holder.end!)) + copy.slice(holder.end! - from);
  }
  return { code: insertAll(code, [{ at: items[index].end!, text: `,${gapBefore(code, rangeOf(items, index).start)}${copy}` }]) };
}

/** Text typed over in an item: the one value of the item that says it. */
export function retypeItem({ code, items, index }: Item, from: string, to: string): Done | null {
  const squash = (text: string) => text.replace(/\s+/g, " ").trim();
  const texts: t.Node[] = [];
  const look = (node: t.Node | null | undefined) => {
    const n = bare(node);
    if (n?.type === "ObjectExpression") for (const p of n.properties) p.type === "ObjectProperty" && look(p.value);
    else if (n?.type === "ArrayExpression") n.elements.forEach(look);
    else if (n && typeof literalOf(n) === "string" && squash(literalOf(n) as string) === squash(from)) texts.push(n);
    else if (n && typeof literalOf(n) === "number" && String(literalOf(n)) === squash(from)) texts.push(n);
  };
  look(items[index]);
  if (!texts.length) return null;
  if (texts.length > 1) return { error: "More than one value of this item says that. Change it under Settings, or in the code." };
  const [n] = texts;
  if (typeof literalOf(n) === "number" && !/^-?\d+(?:\.\d+)?$/.test(to)) return { error: "That's a number in the list's data, so it can only be another number." };
  const value = typeof literalOf(n) === "number" ? Number(to) : to;
  return { code: insertAll(code, [{ at: n.start!, text: written(value, code.slice(n.start!, n.end!)), drop: n.end! - n.start! }]) };
}
