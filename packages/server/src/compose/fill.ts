import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import { matchNames, type DataChange, type DataField, type DataSlot, type DataSource, type DataView, type InReach, type PartData } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { attributeName, attributesOf, bare, literalOf, tagName } from "./literals.js";
import { listAround } from "./lists.js";
import type { Spot } from "./move.js";
import { indentAt } from "./several.js";
import { Change, find, free, type Fail, type Here, type Ways } from "./actions.js";
import { atHand, exported, fieldsOf, flagsOf, giveText, needOf, nounOf, waysToBring, type Brought, type Found } from "./sources.js";
import { inside, isPlain, reading, type Shape } from "./shapes.js";
import { inPlaceOf, leavesOf, type Leaf } from "./template.js";

/**
 * Fills a part with the app's data: a list shows one item per thing there is,
 * a single part shows one. What it's filled with is read from the source's
 * own type, and the sample texts say where it goes.
 */

type Static = { live?: undefined; element: t.JSXElement; from: number; to: number; count: number; differ: boolean; leaves: Leaf[] };
type Read = { id: string; node: t.Node; key?: boolean; short?: boolean };
type Live = { live: true; fn: t.ArrowFunctionExpression | t.FunctionExpression; list: NodePath; call: NodePath; element?: t.JSXElement; reads: Read[]; why?: string };
type Repeat = Static | Live;

const childrenOf = (e: t.JSXElement | t.JSXFragment) => e.children.filter((c): c is t.JSXElement => c.type === "JSXElement");
const sameTag = (a: t.JSXElement, b: t.JSXElement) => tagName(a.openingElement.name) === tagName(b.openingElement.name);
const LISTS = /^(?:ul|ol|tbody|select|datalist)$/;

function liveOf(inner: NodePath): Live | undefined {
  const found = listAround(inner);
  if (!found) return undefined;
  const { fn, list } = found;
  const node = fn.node as Live["fn"];
  const [param, second] = node.params;
  const call = fn.parentPath!;
  const body = bare(node.body.type === "BlockStatement" ? node.body.body.find((s): s is t.ReturnStatement => s.type === "ReturnStatement")?.argument : node.body);
  const element = body?.type === "JSXElement" ? body : undefined;
  const base = { live: true as const, fn: node, list, call, element, reads: [] as Read[] };
  if (!param) return base;
  if (node.params.length > 1 && second.type !== "Identifier") return { ...base, why: "Its code takes apart more than the item, so connect it in the code." };
  const reads: Read[] = [];
  const whole = { why: "Its code hands on the whole item, so connect it in the code." };
  const inKey = (p: NodePath) => Boolean(p.findParent((x) => x.isJSXAttribute() && attributeName(x.node) === "key"));
  const refs = (name: string) => fn.scope.getBinding(name)?.referencePaths ?? [];
  if (param.type === "Identifier") {
    // Each `item.author.name`, as far as it goes.
    for (const ref of refs(param.name)) {
      let at: NodePath = ref;
      const steps: string[] = [];
      while ((at.parentPath?.isMemberExpression() || at.parentPath?.isOptionalMemberExpression()) && at.key === "object" && !(at.parent as t.MemberExpression).computed) {
        const name = ((at.parent as t.MemberExpression).property as t.Identifier).name;
        // `item.name.toUpperCase()`: what's called belongs to the value.
        if (at.parentPath.parentPath?.isCallExpression() && at.parentPath.key === "callee") break;
        if (name === "length") break;
        steps.push(name);
        at = at.parentPath;
      }
      if (!steps.length && !(at.parentPath?.isJSXExpressionContainer() || inKey(at))) return { ...base, ...whole };
      if (!steps.length && at.parentPath?.parentPath?.isJSXAttribute() && !inKey(at) && /^[A-Z]/.test(tagName((at.parentPath.parentPath.parent as t.JSXOpeningElement).name)) && !/^(?:children|label|title|name|text|value)$/.test(attributeName(at.parentPath.parentPath.node))) return { ...base, ...whole };
      reads.push({ id: steps.join(".") || param.name, node: at.node, ...(inKey(at) && { key: true }) });
    }
  } else if (param.type === "ObjectPattern") {
    for (const p of param.properties) {
      if (p.type !== "ObjectProperty" || p.key.type !== "Identifier" || p.value.type !== "Identifier") return { ...base, why: "Its code takes the item apart in a way of its own, so connect it in the code." };
      for (const ref of refs(p.value.name)) reads.push({ id: p.key.name, node: ref.node, ...(inKey(ref) && { key: true }), ...(ref.parentPath?.isObjectProperty() && ref.parentPath.node.shorthand && { short: true }) });
    }
  } else return { ...base, why: "Its code takes the item apart in a way of its own, so connect it in the code." };
  return { ...base, reads: reads.sort((a, b) => a.node.start! - b.node.start!) };
}

/** What of a part repeats, or would: the item of the list it shows or is in, or the first of some alike. */
function repeatOf({ code, element, path }: Here): Repeat | undefined {
  const within = liveOf(path);
  if (within) return within;
  let live: Live | undefined;
  path.traverse({
    Function(p) {
      if (live) return p.stop();
      const own = p.key === 0 && p.listKey === "arguments" && p.parentPath.parentPath?.isJSXExpressionContainer() && p.parentPath.parentPath.parentPath === path;
      if (own) live = liveOf(p.get("body") as NodePath);
      p.skip();
    },
  });
  if (live) return live;
  const make = (items: t.JSXElement[], pick: t.JSXElement): Static => {
    const { leaves, rest } = leavesOf(code, pick);
    return { element: pick, from: items[0].start!, to: items.at(-1)!.end!, count: items.length, differ: items.some((i) => leavesOf(code, i).rest !== rest), leaves };
  };
  const kids = childrenOf(element);
  const alike = kids.length > 0 && kids.every((k) => sameTag(k, kids[0]));
  const only = element.children.every((c) => c.type === "JSXElement" || (c.type === "JSXText" && !c.value.trim()));
  if (LISTS.test(tagName(element.openingElement.name)) && alike && only) return make(kids, kids[0]);
  const parent = path.parentPath;
  if (parent?.isJSXElement() || parent?.isJSXFragment()) {
    const all = parent.node.children;
    const at = all.indexOf(element);
    const run = [element];
    for (const by of [-1, 1])
      for (let i = at + by; i >= 0 && i < all.length; i += by) {
        const c = all[i];
        if (c.type === "JSXText" && !c.value.trim()) continue;
        if (c.type !== "JSXElement" || !sameTag(c, element)) break;
        if (by < 0) run.unshift(c);
        else run.push(c);
      }
    if (run.length > 1) return make(run, element);
    if (kids.length > 1 && alike && only) return make(kids, kids[0]);
    return make([element], element);
  }
  return kids.length > 1 && alike && only ? make(kids, kids[0]) : undefined;
}

const usable = (l: Leaf) => l.content && !l.id && typeof l.value !== "boolean";
const slotsOf = (leaves: Leaf[]): DataSlot[] => leaves.flatMap((l, i) => (usable(l) ? [{ id: String(i), name: l.name, sample: String(l.value).slice(0, 60) }] : []));
const liveSlots = (live: Live): DataSlot[] => [...new Set(live.reads.filter((r) => !r.key).map((r) => r.id))].map((id) => ({ id, name: id, sample: "", needed: true as const }));

const shows = (s: Shape) => isPlain(s);
export const fieldsIn = (s: Shape | undefined): DataField[] => inside(s, shows, 2).map((f) => ({ path: f.path, kind: f.shape.kind }));
const guess = (slots: DataSlot[], fields: DataField[]) => {
  // A list of plain texts has one thing to show.
  if (fields.length === 1 && !fields[0].path && slots.length) return { [slots[0].id]: "" };
  const said = Object.fromEntries(slots.map((s) => [s.id, s]));
  const fits = matchNames(slots.map((s) => ({ id: s.id, called: [s.name] })), fields.map((f) => f.path));
  // Any text takes what's left over in order only when nothing matched at all.
  if (!Object.keys(fits).length && fields[0] && slots[0] && !/^(?:src|href|to)$/.test(said[slots[0].id].name)) {
    const first = fields.find((f) => f.kind === "text" && !/(?:^|\.)(?:id|slug|key|uuid)$/i.test(f.path));
    if (first) fits[slots[0].id] = first.path;
  }
  return fits;
};

const STATE = /^(?:(?:is|has|can|should)[A-Z]\w*|\w*[sS]tatus|\w+(?:Count|UpdatedAt)|submittedAt)$/;
const listsOf = (s: Shape) => inside(s, (x) => x.kind === "list" && Boolean(x.item), 3).filter((l) => fieldsIn(l.shape.item).length);

export function readData(root: string, spot: Spot): PartData | Fail {
  const here = find(root, spot);
  if ("error" in here) return here;
  const repeat = repeatOf(here);
  const hand = atHand(here);
  const found = [...hand.filter((f) => f.kind === "here"), ...exported(root).filter((f) => !(f.file === spot.file && f.kind !== "value"))];
  const single = slotsOf(leavesOf(here.code, here.element).leaves);
  const items = repeat && (repeat.live ? liveSlots(repeat) : slotsOf(repeat.leaves));
  const inList = Boolean(listAround(here.path));
  const own = (f: Found) => repeat?.live && f.kind === "here" && bare(repeat.list.node)?.type === "Identifier" && (repeat.list.node as t.Identifier).name === f.name;
  const sources = found.flatMap((f): DataSource[] => {
    const lists = !repeat || own(f) ? [] : listsOf(f.shape).map(({ path, shape }) => {
      const fields = fieldsIn(shape.item);
      return { path, fields, fits: guess(items!, fields) };
    });
    const told = flagsOf(f.beside ?? fieldsOf(f.shape));
    // What it says about the loading itself isn't data to show.
    const values = inside(f.shape, shows, 3).filter((v) => !((told.loading || told.failed) && STATE.test(v.path))).map((v) => ({ path: v.path, kind: v.shape.kind }));
    if (!lists.length && !values.length) return [];
    // A list of the module's own is the sample; a value alone is already offered under Values.
    if (f.kind === "here" && !lists.length && values.every((v) => !v.path)) return [];
    const flags = f.kind === "request" ? { loading: "x", failed: { name: "x", test: "x" } } : told;
    const later = f.kind === "request" && here.component.path.node.async;
    const views: DataView[] = [...(!later && (flags.loading || (f.kind === "hook" && lists.some(() => f.shape.maybe))) ? ["loading" as const] : []), ...(!later && flags.failed ? ["error" as const] : []), "empty"];
    return [{ id: f.id, name: f.name, kind: f.kind as DataSource["kind"], ...(f.file && { file: f.file }), lists, values, fits: guess(single, values.filter((v) => v.path)), views, ...needOf(f.takes) }];
  });
  const values = hand.filter((f) => f.kind === "here" && /^(?:text|number|choice|boolean)$/.test(f.shape.kind) && here.path.scope.getBinding(f.name)?.scope === here.component.path.scope).map((f): InReach => ({ name: f.name, kind: f.shape.kind, ...(f.shape.choices && { choices: f.shape.choices }) }));
  const why = repeat?.live ? repeat.why : undefined;
  return {
    component: here.component.name,
    ...(repeat && { item: { name: repeat.live ? (repeat.element ? tagName(repeat.element.openingElement.name) : "item") : tagName(repeat.element.openingElement.name), count: repeat.live ? 0 : repeat.count, ...(repeat.live && { live: true as const }), slots: items! } }),
    slots: repeat?.live && inList ? [] : single,
    sources: sources.sort((a, b) => Number(b.lists.length > 0) - Number(a.lists.length > 0)),
    values,
    ...(why && { why }),
  };
}

/** Names of what tells one item from another. */
export const ID = [/^id$/, /^_id$/, /^(?:uuid|key|slug|sku|code)$/i, /Id$/];
/** What tells one item from another. */
const keyIn = (item: Shape): string | undefined => {
  const fields = (item.fields ?? []).filter((f) => /^(?:text|number)$/.test(f.kind) && !f.maybe);
  return ID.map((r) => fields.find((f) => r.test(f.name))?.name).find(Boolean);
};
export const singular = (word: string) => (/ies$/.test(word) ? `${word.slice(0, -3)}y` : /(?:sses|shes|ches|xes)$/.test(word) ? word.slice(0, -2) : /[^s]s$/.test(word) ? word.slice(0, -1) : "item");
const SAID: Record<DataView, string> = { loading: "Loading…", error: "This couldn't be loaded. Try again later.", empty: "There's nothing here yet." };

/** The views beside a list, each a part of its own that shows on its own condition. */
function viewsFor(wanted: DataView[], tests: Partial<Record<DataView, string>>, parent: string, cells: number): string[] {
  const wrap = (view: DataView) => {
    const role = view === "loading" ? ' role="status"' : view === "error" ? ' role="alert"' : "";
    if (/^(?:ul|ol|menu)$/.test(parent)) return `<li${role}>${SAID[view]}</li>`;
    if (/^(?:tbody|table)$/.test(parent)) return `<tr><td colSpan={${cells || 1}}${role}>${SAID[view]}</td></tr>`;
    if (/^(?:p|span|button|a|label|h[1-6])$/.test(parent)) return `<span${role}>${SAID[view]}</span>`;
    return `<p${role}>${SAID[view]}</p>`;
  };
  return (["loading", "error", "empty"] as const).filter((v) => wanted.includes(v) && tests[v]).map((v) => `{${tests[v]} && ${wrap(v)}}`);
}

/** `like` is the attribute it's for: one that takes undefined but not null. */
function readFor(base: string, shape: Shape, path: string, attribute: boolean): { text: string } | Fail {
  const got = reading(base, shape, path);
  if (!got || !shows(got.shape)) return { error: `There's no ${path || "text"} there that can be shown.` };
  const nul = got.shape.nul || (got.text.includes("?.") && shape.nul);
  return { text: attribute && got.shape.nul && nul ? `${got.text} ?? undefined` : got.text };
}

export function connectData(root: string, spot: Spot, change: DataChange): Ways {
  const here = find(root, spot);
  if ("error" in here) return here;
  const { file } = here;
  const hand = atHand(here);
  const source = [...hand.filter((f) => f.kind === "here"), ...exported(root)].find((f) => f.id === change.source);
  if (!source) return { error: "That isn't in the project any more. Pick it again." };
  const need = needOf(source.takes);
  if (need.why) return { error: need.why };
  const given = giveText(here, change.give, need.needs, hand);
  if (typeof given !== "string") return given;
  const views = (Array.isArray(change.views) ? change.views : []).filter((v): v is DataView => v in SAID);
  const fields = change.fields ?? {};
  const listed = typeof change.list === "string";
  const first = change.first === undefined ? undefined : Math.floor(Number(change.first));
  if (first !== undefined && !(first >= 1 && first <= 10_000)) return { error: "Show at least one." };
  const repeat = listed ? repeatOf(here) : undefined;
  if (listed && !repeat) return { error: "It's the outer element of its component, so there's nothing around it to hold several. Pick the part in it that repeats." };
  if (repeat?.live && repeat.why) return { error: repeat.why };
  const at = listed ? change.list! : commonOf(Object.values(fields));
  // A list that's there from the start is empty while it's coming too, so telling them apart takes the rest.
  const always = views.includes("empty") && !reading("x", source.shape, at)?.maybe;
  const wants = { loading: views.includes("loading") || always, failed: views.includes("error") || always };
  const ways = waysToBring(here, source, at, given, wants);
  if ("error" in ways) return ways;
  const out: { code: string; note?: string }[] = [];
  let refused: Fail | undefined;
  for (const way of ways) {
    const edit = new Change(here);
    const got = way(edit);
    const done = "error" in got ? got : repeat ? asList(edit, repeat, source, got, change, views, first) : asOne(edit, got, fields, views);
    const made = done ?? edit.finish();
    if ("error" in made) refused ??= made;
    else out.push({ ...made, code: repeat?.live ? withoutUnused(made.code, file, repeat) : made.code });
  }
  return out.length ? out : (refused ?? { error: "That couldn't be written here." });
}

const commonOf = (paths: string[]) => paths.find(Boolean) ?? "";
const stepped = (got: Brought, path: string) => (got.took ? path.split(".").slice(1).join(".") : path);

function asOne(edit: Change, got: Brought, fields: Record<string, string>, views: DataView[]): Fail | undefined {
  const { here } = edit;
  const { code, element, inJsx } = here;
  const { leaves } = leavesOf(code, element);
  const chosen = Object.entries(fields);
  if (!chosen.length) return { error: "Say what to show, and where." };
  for (const [id, path] of chosen) {
    const leaf = leaves[Number(id)];
    if (!leaf || !usable(leaf)) return { error: "The part changed since you picked it. Pick it again." };
    if (got.took && chosen[0][1].split(".")[0] !== path.split(".")[0]) return { error: "Those come from different places of what it gives. Connect them one at a time." };
    const text = readFor(got.base, got.shape, stepped(got, path), leaf.as !== "text");
    if ("error" in text) return text;
    edit.edits.push({ at: leaf.start, drop: leaf.end - leaf.start, text: inPlaceOf(leaf, text.text) });
  }
  const tests = { ...(got.loading && { loading: got.loading }), ...(got.failed && { error: got.failed }) };
  if (!views.length) return;
  const parent = parentTag(here);
  if (!inJsx || !parent) {
    edit.note = "It's the outer element of its component, so there's no place beside it to say that it's loading. Add that where the component is used.";
    return;
  }
  const lines = viewsFor(views.filter((v) => v !== "empty"), tests, parent, 0);
  const indent = indentAt(code, element.start!);
  if (lines.length) edit.edits.push({ at: element.start!, text: lines.map((l) => `${l}\n${indent}`).join("") });
  return;
}
const parentTag = ({ path }: Pick<Here, "path">) => {
  const up = path.findParent((p) => p.isJSXElement() || p.isFunction());
  return up?.isJSXElement() ? tagName(up.node.openingElement.name) : path.parentPath?.isJSXFragment() ? "div" : "";
};

function asList(edit: Change, repeat: Repeat, source: Found, got: Brought, change: DataChange, views: DataView[], first: number | undefined): Fail | undefined {
  const { here } = edit;
  const { code } = here;
  const list = reading(got.base, got.shape, stepped(got, change.list!));
  if (!list || list.shape.kind !== "list" || !list.shape.item) return { error: "That isn't a list any more. Pick it again." };
  const { item } = list.shape;
  const fields = change.fields ?? {};
  let expression = list.text;
  let maybe = list.maybe;
  if (change.sort) {
    const by = item && reading("a", item, change.sort.by);
    if (!by || !shows(by.shape)) return { error: "It can't be sorted by that." };
    const [a, b] = (change.sort.down ? ["b", "a"] : ["a", "b"]).map((n) => reading(n, item, change.sort!.by)!.text);
    const number = by.shape.kind === "number";
    const or = (x: string) => (by.maybe ? `(${x} ?? ${number ? "0" : '""'})` : x);
    // Sorting changes the list itself, so it's done to a copy.
    expression = `[...${maybe ? `(${expression} ?? [])` : expression}].sort((a, b) => ${number ? `${or(a)} - ${or(b)}` : `${or(a)}.localeCompare(${or(b)})`})`;
    maybe = false;
  }
  // After one `?.` the rest is skipped too, so only a list that can be missing itself needs another.
  const chain = maybe && (list.shape.maybe || !list.text.includes("?.")) ? "?." : ".";
  if (first !== undefined) expression += `${chain}slice(0, ${first})`;
  const then = first === undefined ? chain : ".";
  const tests: Partial<Record<DataView, string>> = {
    ...(got.loading ? { loading: got.loading } : list.maybe && { loading: `!${list.text}${got.failed ? ` && !${got.failed.replace(/^!!/, "")}` : ""}` }),
    ...(got.failed && { error: got.failed }),
    // While it's coming there may be an empty list, which doesn't mean there's nothing.
    empty: list.maybe ? `${list.text}?.length === 0` : `${got.loading ? `!${got.loading} && ` : ""}${got.failed ? `!${got.failed.replace(/^!!/, "")} && ` : ""}${list.text}.length === 0`,
  };
  if (list.shape.maybe === undefined && list.maybe) tests.empty = `${list.text}.length === 0`;

  if (repeat.live) {
    const { fn, reads } = repeat;
    const left = [...new Set(reads.filter((r) => !r.key && fields[r.id] === undefined).map((r) => r.id))];
    if (left.length) return { error: `Say what fills ${left.join(", ")}: the list shows it now.` };
    const [param] = fn.params;
    const name = param?.type === "Identifier" ? param.name : free(itemName(source, change.list!), code);
    const key = keyIn(item);
    const second = fn.params[1];
    const own = repeat.element && attributesOf(repeat.element.openingElement).find((a) => attributeName(a) === "key");
    const index = second?.type === "Identifier" ? second.name : free("index", code);
    const counts = Boolean(own && !key && !second);
    if (param && (counts || param.type !== "Identifier")) {
      const text = counts ? `${name}, ${index}` : name;
      edit.edits.push({ at: param.start!, drop: param.end! - param.start!, text: code.slice(fn.start!, param.start!).includes("(") ? text : `(${text})` });
    }
    for (const r of reads) {
      // The key is written anew below, once.
      if (r.key) continue;
      const inAttribute = attributeAround(repeat, r.node);
      const read = readFor(name, item, fields[r.id], inAttribute);
      if ("error" in read) return read;
      edit.edits.push({ at: r.node.start!, drop: r.node.end! - r.node.start!, text: r.short ? `${r.id}: ${read.text}` : read.text });
    }
    if (own) edit.edits.push({ at: own.start!, drop: own.end! - own.start!, text: `key={${key ? `${name}.${key}` : index}}` });
    const { list: held, call } = repeat;
    edit.edits.push({ at: held.node.start!, drop: (call.node as t.CallExpression).callee.end! - held.node.start!, text: `${expression}${then}${/flatMap$/.test(code.slice(held.node.end!, (call.node as t.CallExpression).callee.end!)) ? "flatMap" : "map"}` });
    const box = call.parentPath?.isJSXExpressionContainer() ? call.parentPath : call.findParent((p) => p.isJSXExpressionContainer() || p.isFunction());
    if (views.length && box?.isJSXExpressionContainer() && (box.parentPath?.isJSXElement() || box.parentPath?.isJSXFragment())) {
      const parent = box.parentPath.isJSXElement() ? tagName(box.parentPath.node.openingElement.name) : "div";
      const lines = viewsFor(views, tests, parent, cellsIn(repeat.element));
      const indent = indentAt(code, box.node.start!);
      edit.edits.push({ at: box.node.start!, text: lines.map((l) => `${l}\n${indent}`).join("") });
    } else if (views.length) edit.note = "There's no place beside the list for the other views, so they were left out.";
    return;
  }

  const { element, from, to, leaves } = repeat;
  const chosen = Object.entries(fields);
  if (!chosen.length) return { error: "Say what of each item to show, and where." };
  const name = free(itemName(source, change.list!), code);
  const inner: { at: number; end: number; text: string }[] = [];
  for (const [id, path] of chosen) {
    const leaf = leaves[Number(id)];
    if (!leaf || !usable(leaf)) return { error: "The part changed since you picked it. Pick it again." };
    const read = readFor(name, item, path, leaf.as !== "text");
    if ("error" in read) return read;
    inner.push({ at: leaf.start, end: leaf.end, text: inPlaceOf(leaf, read.text) });
  }
  if (leaves.some((l) => l.id)) return { error: "Its item has an id of its own, and each copy would need another one. Take the id out first." };
  const id = keyIn(item) ?? (item.kind === "other" ? undefined : "");
  const index = id ? undefined : free("index", code);
  const tag = element.openingElement;
  const old = attributesOf(tag).find((a) => attributeName(a) === "key");
  if (old) inner.push({ at: old.start!, end: old.end!, text: `key={${id ? `${name}.${id}` : index}}` });
  else inner.push({ at: tag.name.end!, end: tag.name.end!, text: ` key={${id ? `${name}.${id}` : index}}` });
  let body = code.slice(element.start!, element.end!);
  for (const e of inner.sort((a, b) => b.at - a.at)) body = body.slice(0, e.at - element.start!) + e.text + body.slice(e.end - element.start!);
  const indent = indentAt(code, element.start!);
  // A line break inside quotes is part of the text there.
  if (!/`[^`]*\n[^`]*`/.test(body)) body = body.replace(/\n/g, "\n  ");
  const lines = viewsFor(views, tests, here.element === element ? parentTag(here) : tagName(here.element.openingElement.name), cellsIn(element));
  edit.edits.push({ at: from, drop: to - from, text: `${lines.map((l) => `${l}\n${indent}`).join("")}{${expression}${then}map((${name}${index ? `, ${index}` : ""}) => (\n${indent}  ${body}\n${indent}))}` });
  if (repeat.count > 1) edit.note = `The ${repeat.count} samples are replaced by one that repeats${repeat.differ ? ". They weren't all made the same, so look at how it turned out" : ""}.`;
  return;
}
const cellsIn = (e: t.JSXElement | undefined) => (e ? childrenOf(e).filter((c) => /^t[dh]$/.test(tagName(c.openingElement.name))).length : 0);
export const itemName = (source: Found, path: string) => {
  const last = path.split(".").at(-1)!;
  const word = !last || /^(?:data|items|results?|list|rows|records|entries)$/.test(last) ? nounOf(source.name) : last;
  return singular(word);
};
function attributeAround(live: Live, node: t.Node): boolean {
  let hit = false;
  walk(live.fn.body, (n, up) => {
    if (n === node) hit = up.at(-1)?.type === "JSXExpressionContainer" ? up.at(-2)?.type === "JSXAttribute" : false;
  });
  return hit;
}

/** Takes out the sample list the part showed before, when nothing else uses it. */
function withoutUnused(after: string, file: string, live: Live): string {
  const names = new Set<string>();
  const from = live.list.node;
  walk(from, (n) => void (n.type === "Identifier" && names.add(n.name)));
  if (from.type === "Identifier") names.add(from.name);
  let code = after;
  for (const name of names) {
    const count = (code.match(new RegExp(`(?<![\\w$.])${name}(?![\\w$])`, "g")) ?? []).length;
    if (count !== 1) continue;
    walk(parseCode(code, file), (n) => {
      if (n.type !== "VariableDeclaration" || n.declarations.length !== 1) return;
      const [d] = n.declarations;
      if (d.id.type !== "Identifier" || d.id.name !== name || !written(d.init)) return;
      const start = code.lastIndexOf("\n", n.start! - 1) + 1;
      if (code.slice(start, n.start!).trim()) return;
      const end = n.end! + /^[^\S\n]*\n?(?:[^\S\n]*\n)?/.exec(code.slice(n.end!))![0].length;
      code = code.slice(0, start) + code.slice(end);
    });
  }
  return code;
}
/** Made of nothing but values written out. */
function written(node: t.Node | null | undefined): boolean {
  const n = bare(node);
  if (!n) return false;
  if (n.type === "ArrayExpression") return n.elements.every((e) => written(e));
  if (n.type === "ObjectExpression") return n.properties.every((p) => p.type === "ObjectProperty" && written(p.value));
  return n.type === "NullLiteral" || literalOf(n) !== undefined;
}
