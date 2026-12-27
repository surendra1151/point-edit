import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import type { Action, InReach, PartActions, ReachablePart, SettingValue, ShownWhen } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { usesNextApp } from "../code/context.js";
import { projectPages } from "../graph/ways.js";
import { listAround } from "./lists.js";
import { attributeName, attributesOf, bare, literalOf, tagName, written } from "./literals.js";
import { locate, type Spot } from "./move.js";
import { addImport, insertAll, removeImportIfUnused, type Insertion } from "./place.js";
import { addToBody, bodyOf, componentOf, movedBy, reachOf, sharedRuns, statesOf, waysToGo, type Component, type Param, type Reach, type State } from "./scope.js";
import { membersOf, readSettings } from "./settings.js";
import { indentAt, shift } from "./several.js";

/**
 * What a part does, and when it shows. An action is a statement in the
 * part's own handler, a condition is `{open && <p />}`, and what they share
 * is `useState` in the component: the code someone would write by hand.
 * Several ways of writing a change can come back, the best first, when only
 * the type check can say which one fits.
 */

export type Fail = { error: string };
export type Written = { code: string; note?: string };
/** Ways to write one change. */
export type Ways = Written[] | Fail;
export type Here = { root: string; file: string; code: string; ast: t.File; path: NodePath; slot: NodePath; inJsx: boolean; element: t.JSXElement; tag: t.JSXOpeningElement; name: string; component: Component; states: State[] };

const isJsx = (n: t.Node | null | undefined): n is t.JSXElement | t.JSXFragment => n?.type === "JSXElement" || n?.type === "JSXFragment";
export const isTs = (file: string) => file.endsWith(".tsx");
export const upper = (s: string) => s[0].toUpperCase() + s.slice(1);
export const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const isFn = (n: t.Node | null | undefined): n is t.ArrowFunctionExpression | t.FunctionExpression => n?.type === "ArrowFunctionExpression" || n?.type === "FunctionExpression";
export const attr = (tag: t.JSXOpeningElement, name: string) => attributesOf(tag).filter((a) => attributeName(a) === name).at(-1);
export const valueOf = (a: t.JSXAttribute | undefined) => (a?.value?.type === "JSXExpressionContainer" ? bare(a.value.expression) : a?.value);
export const textAt = (tag: t.JSXOpeningElement, name: string) => {
  const v = literalOf(valueOf(attr(tag, name)));
  return typeof v === "string" ? v : undefined;
};
export const NAME = /^[a-z][A-Za-z0-9]{0,40}$/;
export const RESERVED = /^(?:key|ref|children|class|default|new|in|do|if|for|case|this|null|true|false|return|delete|switch|enum|function|const|let|var|import|export|typeof|void|with|while|try|catch|throw|super|static|yield|await|props|event|window|document|undefined)$/;
/** The names code uses. Words in texts and class names aren't names. */
const namesIn = (code: string) => {
  const names = new Set<string>();
  walk(parseCode(code, "names.tsx"), (n) => void ((n.type === "Identifier" || n.type === "JSXIdentifier") && names.add(n.name)));
  return names;
};
export const free = (name: string, code: string) => {
  let names: Set<string> | undefined;
  try {
    names = namesIn(code);
  } catch {
    // Half a file, or not quite code: any mention counts.
  }
  const taken = (n: string) => (names ? names.has(n) : new RegExp(`(?<![\\w$])${n}(?![\\w$])`).test(code));
  let out = name;
  for (let i = 2; taken(out) || taken(`set${upper(out)}`); i++) out = `${name}${i}`;
  return out;
};

export function find(root: string, spot: Spot, ast?: t.File): Here | Fail {
  let hit: ReturnType<typeof locate>;
  try {
    ast ??= parseCode(spot.code, spot.file);
    hit = locate(ast, spot);
  } catch {
    return { error: "That file doesn't parse right now. Fix it, then try again." };
  }
  if ("error" in hit) return hit;
  const component = componentOf(hit.path);
  if (!component) return { error: "It isn't written inside a component, so there's nowhere to keep what it does. Change it in the code." };
  const element = hit.path.node as t.JSXElement;
  const tag = element.openingElement;
  return { root, file: spot.file, code: spot.code, ast, ...hit, element, tag, name: tagName(tag.name), component, states: statesOf(spot.code, component) };
}

// ── Reading ──────────────────────────────────────────────────────────────────

export const FIELD = /^(?:input|select|textarea)$/;
function htmlEvents({ name, tag }: Here): string[] {
  if (name === "form") return ["onSubmit"];
  if (FIELD.test(name)) return /^(?:submit|button|reset|image)$/.test(textAt(tag, "type") ?? "") ? ["onClick"] : ["onChange"];
  if (name === "button" || name === "a" || name === "summary" || /^(?:button|link|tab|switch|menuitem\w*|option|checkbox)$/.test(textAt(tag, "role") ?? "")) return ["onClick"];
  return [];
}
const MOST_EVENTS = 8;
/** `onChange`, `onCheckedChange`, `onValueChange`. */
const CHANGES = /^on(?:\w+)?Change$/;
/** When it can do something: what HTML fires, or what the component says it calls. */
function eventsOf(here: Here, typed: { name: string; own: boolean }[] | undefined): string[] {
  const { tag, name } = here;
  const set = attributesOf(tag).map(attributeName).filter((n) => /^on[A-Z]/.test(n));
  if (/^[a-z]/.test(name)) return [...new Set([...htmlEvents(here), ...set])];
  // The one it's for comes first: a field's change, a button's click. Then what's its own.
  const field = /input|select|field|textarea|switch|check|radio|slider|picker/i.test(name);
  const rank = ({ name: n, own }: { name: string; own: boolean }) =>
    CHANGES.test(n) && own ? 0 : field && n === "onChange" ? 0.5 : n === "onClick" || (own && n === "onSubmit") ? 1 : own ? 2 : n === "onChange" || n === "onSubmit" ? 3 : 4;
  const found = (typed ?? []).filter((e) => rank(e) < 4).sort((a, b) => rank(a) - rank(b)).map((e) => e.name);
  return [...new Set([...set, ...found])].slice(0, MOST_EVENTS);
}

type Step = { node: t.Node; index: number };
type Handler = { attribute: t.JSXAttribute; fn?: t.ArrowFunctionExpression | t.FunctionExpression; reference?: t.Node; steps: Step[]; opaque?: boolean };
function handlerOf(tag: t.JSXOpeningElement, event: string): Handler | undefined {
  const attribute = attr(tag, event);
  if (!attribute) return undefined;
  const value = valueOf(attribute);
  if (isFn(value)) {
    const nodes = value.body.type === "BlockStatement" ? value.body.body : [value.body];
    return { attribute, fn: value, steps: nodes.map((node, index) => ({ node, index })) };
  }
  if (value?.type === "Identifier" || value?.type === "MemberExpression") return { attribute, reference: value, steps: [{ node: value, index: 0 }] };
  return { attribute, steps: value ? [{ node: value, index: 0 }] : [], opaque: true };
}

const says = (v: SettingValue) => (typeof v === "string" ? `“${v}”` : String(v));
const callOf = (node: t.Node): t.CallExpression | undefined => {
  let at: t.Node | null | undefined = node.type === "ExpressionStatement" ? node.expression : node;
  at = bare(at);
  if (at?.type === "AwaitExpression") at = bare(at.argument);
  return at?.type === "CallExpression" || at?.type === "OptionalCallExpression" ? (at as t.CallExpression) : undefined;
};
const isPrevent = (node: t.Node) => {
  const call = callOf(node);
  return call?.callee.type === "MemberExpression" && call.callee.property.type === "Identifier" && call.callee.property.name === "preventDefault";
};

/** One step of a handler, in words. */
function inWords(here: Pick<Here, "code" | "states">, node: t.Node): string {
  const { code, states } = here;
  const src = (n: t.Node) => squash(code.slice(n.start!, n.end!));
  const call = callOf(node);
  if (!call) return node.type === "Identifier" || node.type === "MemberExpression" ? `Runs ${src(node)}` : "Runs code";
  const state = call.callee.type === "Identifier" ? states.find((s) => s.setter === (call.callee as t.Identifier).name) : undefined;
  const arg = bare(call.arguments[0] as t.Expression);
  if (state) {
    const { name } = state;
    const value = literalOf(arg);
    if (value !== undefined) return typeof value === "boolean" ? `Turns ${name} ${value ? "on" : "off"}` : `Sets ${name} to ${says(value)}`;
    if (state.kind === "item") return arg?.type === "NullLiteral" ? `Closes ${name}` : isFn(arg) ? `Opens or closes ${name} for this item` : `Sets ${name} to this item`;
    const result = isFn(arg) ? bare(arg.body) : arg;
    if (result?.type === "UnaryExpression" && result.operator === "!") return `Switches ${name} on or off`;
    if (result?.type === "BinaryExpression" && /^[+-]$/.test(result.operator)) {
      const by = literalOf(result.right);
      if (typeof by === "number") return result.operator === "+" ? `Adds ${by} to ${name}` : `Takes ${by} from ${name}`;
    }
    if (arg && /\.target\.(?:value|checked)\b/.test(src(arg))) return `Keeps what's entered in ${name}`;
    if (arg?.type === "Identifier") return `Keeps ${arg.name} in ${name}`;
    return `Changes ${name}`;
  }
  const first = arg?.type === "ObjectExpression" ? bare((arg.properties.find((p) => p.type === "ObjectProperty" && p.key.type === "Identifier" && p.key.name === "to") as t.ObjectProperty | undefined)?.value) : arg;
  const to = literalOf(first);
  const callee = src(call.callee);
  if (typeof to === "string" && (/^\//.test(to) || callee === "window.location.assign" || callee === "window.open") && /(?:navigate|push|replace|assign|open|go|location)$/i.test(callee)) return `Goes to ${to}`;
  if (/scrollIntoView$/.test(callee)) return `Scrolls to ${/getElementById\("([^"]+)"\)/.exec(callee)?.[1] ?? "a part of the page"}`;
  const given = call.arguments.map(src).filter((a) => !/^(?:event|e|evt)$/.test(a) && !a.startsWith("..."));
  return `Runs ${callee.replace(/\?\.?$/, "")}${given.length ? ` with ${given.join(", ")}` : ""}`;
}

/** The condition right around a part: `{open && <p />}`. */
function conditionOf(here: Pick<Here, "path">): { test: t.Expression; whole: t.LogicalExpression; path: NodePath } | "other" | undefined {
  let at = here.path;
  while (at.parentPath && /^(?:ParenthesizedExpression|TSAsExpression)$/.test(at.parent.type)) at = at.parentPath;
  const up = at.parentPath;
  if (up?.isLogicalExpression() && at.key === "right" && up.node.operator === "&&") return { test: up.node.left, whole: up.node, path: up };
  return up?.isConditionalExpression() || up?.isLogicalExpression() ? "other" : undefined;
}
function readWhen(code: string, test: t.Node, kinds: Map<string, Reach>): ShownWhen | undefined {
  const node = bare(test);
  if (!node) return undefined;
  const nameIn = (n: t.Node | null | undefined) => {
    const at = bare(n);
    return at && /^(?:Identifier|MemberExpression|OptionalMemberExpression)$/.test(at.type) ? squash(code.slice(at.start!, at.end!)) : undefined;
  };
  const list = (n: t.Node | null | undefined) => nameIn(n)?.replace(/\??\.length$/, "");
  const isLength = (n: t.Node | null | undefined) => /\??\.length$/.test(nameIn(n) ?? "");
  const own = nameIn(node);
  if (own) return isLength(node) ? undefined : { name: own, is: (kinds.get(own)?.kind ?? "boolean") === "boolean" ? "on" : "filled" };
  if (node.type === "UnaryExpression" && node.operator === "!") {
    const inner = bare(node.argument);
    if (inner?.type === "UnaryExpression" && inner.operator === "!") {
      const name = list(inner.argument);
      return name ? { name, is: "filled" } : undefined;
    }
    if (isLength(inner)) return { name: list(inner)!, is: "empty" };
    const name = nameIn(inner);
    return name ? { name, is: (kinds.get(name)?.kind ?? "boolean") === "boolean" ? "off" : "empty" } : undefined;
  }
  if (node.type !== "BinaryExpression") return undefined;
  const value = literalOf(node.right);
  if (isLength(node.left)) return value !== 0 ? undefined : node.operator === ">" ? { name: list(node.left)!, is: "filled" } : node.operator === "===" ? { name: list(node.left)!, is: "empty" } : undefined;
  const name = nameIn(node.left);
  if (!name) return undefined;
  if (node.right.type === "NullLiteral") return node.operator === "!=" ? { name, is: "filled" } : node.operator === "==" ? { name, is: "empty" } : undefined;
  if (value === undefined) return undefined;
  return node.operator === "===" ? { name, is: "equal", value } : node.operator === "!==" ? { name, is: "not", value } : undefined;
}
function writeWhen(when: ShownWhen, kinds: Map<string, Reach>, code: string): string | Fail {
  const known = kinds.get(when.name);
  if (!known || known.params) return { error: `There's no value called ${when.name} there.` };
  const { name } = known;
  const { kind, maybe } = known;
  if (when.is === "on" || when.is === "off") return kind === "boolean" ? (when.is === "on" ? name : `!${name}`) : { error: `${name} isn't on or off.` };
  if (when.is === "equal" || when.is === "not") {
    const { value } = when;
    if (value === undefined || !(kind === "number" ? typeof value === "number" && Number.isFinite(value) : (kind === "text" || kind === "choice") && typeof value === "string"))
      return { error: `${name} can't be compared with that.` };
    if (kind === "choice" && !known.choices?.includes(value)) return { error: `${name} can only be ${known.choices?.map((c) => JSON.stringify(c)).join(", ")}.` };
    return `${name} ${when.is === "equal" ? "===" : "!=="} ${written(value, quotes(code))}`;
  }
  const filled = when.is === "filled";
  if (kind === "list") return maybe ? `${filled ? "!!" : "!"}${name}?.length` : `${name}.length ${filled ? ">" : "==="} 0`;
  if (kind === "text") return `${filled ? "!!" : "!"}${name}`;
  return `${name} ${filled ? "!=" : "=="} null`;
}
export const quotes = (code: string) => (/from '/.test(code) ? "'" : "");

export const wantsEvent = (p: Param | undefined) => Boolean(p && /Event\b/.test(p.text));
/** What has to be given to call it: nothing, or one thing. */
function needsOf(params: Param[]): { needs?: string; why?: string } {
  const needed = params.filter((p) => !p.optional);
  if (needed.length > 1) return { why: `It has to be given ${needed.length} things (${needed.map((p) => p.name).join(", ")}), so call it in the code.` };
  return needed.length && !wantsEvent(needed[0]) ? { needs: `${needed[0].name}: ${needed[0].text.replace(/^\w+\??:\s*/, "")}`.slice(0, 80) } : {};
}

type Run = PartActions["runs"][number] & { params: Param[]; call: string; shared?: ReturnType<typeof sharedRuns>[number] };
function runsOf(here: Here, reach: Reach[]): Run[] {
  const own = reach
    .filter((r) => r.params && !/^use[A-Z]/.test(r.name) && !/^[A-Z]/.test(r.name) && !/^(?:children|render)/.test(r.name))
    .map((r): Run => ({ id: r.name, name: r.name.replace(/\?/g, ""), params: r.params!, call: `${r.name}${r.maybe || (r.prop && !isTs(here.file)) ? "?." : ""}`, ...needsOf(r.params!) }));
  const has = new Set(own.map((r) => r.name.split(".").at(-1)));
  const shared = sharedRuns(here.root)
    .filter((s) => !has.has(s.name) && !s.id.startsWith(`${here.file}#`))
    .map((s): Run => ({ id: s.id, name: s.name, from: s.from, params: s.params, call: s.name, shared: s, ...needsOf(s.params) }));
  return [...own, ...shared];
}

/** Whether a part can be drawn while its condition doesn't hold: what's in it might need what the condition checks. */
function canPreview(part: t.JSXElement, test: t.Node, states: State[]): boolean {
  let holds = test;
  while (holds.type === "UnaryExpression" && holds.operator === "!") holds = holds.argument;
  if (holds.type === "Identifier" && states.some((s) => s.name === (holds as t.Identifier).name && s.kind === "boolean")) return true;
  let plain = true;
  walk(part, (n) => void (n.type === "JSXOpeningElement" && !/^[a-z]/.test(tagName(n.name)) && (plain = false)));
  return plain;
}
/** Where the items are that lists show beside a part. */
function besideOf(file: string, condition: NodePath): { file: string; line: number; column: number }[] {
  const box = condition.parentPath?.isJSXExpressionContainer() ? condition.parentPath.parent : undefined;
  if (box?.type !== "JSXElement" && box?.type !== "JSXFragment") return [];
  return box.children.flatMap((c) => {
    const call = c.type === "JSXExpressionContainer" ? bare(c.expression) : undefined;
    const fn = call?.type === "CallExpression" || call?.type === "OptionalCallExpression" ? call.arguments[0] : undefined;
    if (!isFn(fn)) return [];
    const shown = bare(fn.body.type === "BlockStatement" ? fn.body.body.find((s): s is t.ReturnStatement => s.type === "ReturnStatement")?.argument : fn.body);
    return shown?.type === "JSXElement" ? [{ file, line: shown.loc!.start.line, column: shown.loc!.start.column + 1 }] : [];
  });
}

const MOST_PARTS = 80;
/** What a component is made of, in order. `from` is the part that would open one of them. */
function partsOf({ code, file, component, states }: Here, from: t.JSXElement): (ReachablePart & { itself?: boolean })[] {
  const out: (ReachablePart & { itself?: boolean })[] = [];
  component.path.traverse({
    JSXElement(p) {
      if (out.length >= MOST_PARTS) return p.stop();
      const { node } = p;
      const tag = tagName(node.openingElement.name);
      const words: string[] = [];
      walk(node, (n) => void (n.type === "JSXText" && n.value.trim() && words.push(squash(n.value))));
      const called = textAt(node.openingElement, "data-layer") ?? tag;
      const said = textAt(node.openingElement, "aria-label") ?? textAt(node.openingElement, "title") ?? words[0];
      let depth = 0;
      for (let up = p.parentPath; up && up !== component.path; up = up.parentPath!) if (up.isJSXElement()) depth++;
      const found = conditionOf({ path: p });
      const { line, column } = node.loc!.start;
      out.push({
        name: said ? `${called} “${said.length > 28 ? `${said.slice(0, 27)}…` : said}”` : called,
        depth,
        at: { file, line, column: column + 1 },
        ...(node === from ? { itself: true } : node.start! <= from.start! && node.end! >= from.end! && { holds: true as const }),
        ...((tag === "dialog" || attributesOf(node.openingElement).some((a) => OPENS.test(attributeName(a)))) && { opens: true as const }),
        ...(found && found !== "other" && canPreview(node, found.test, states) && { preview: { hides: besideOf(file, found.path) } }),
        ...(found && { when: found === "other" ? "a choice in code" : squash(code.slice(found.test.start!, found.test.end!)).slice(0, 80) }),
      });
    },
  });
  return out;
}

/** `owner` is where the component it's in is used. */
export function readActions(root: string, spot: Spot, owner?: Spot): PartActions | Fail {
  const here = find(root, spot);
  if ("error" in here) return here;
  const { code, component, states, tag } = here;
  const { reach, events: typed } = reachOf(root, spot.file, code, here.path, component, tag.start!);
  const kinds = new Map(reach.map((r) => [r.name, r]));
  const events = eventsOf(here, typed);
  const src = (n: t.Node) => squash(code.slice(n.start!, n.end!)).slice(0, 160);
  const does: PartActions["does"] = [];
  for (const prop of ["href", "to"]) {
    const to = textAt(tag, prop);
    if (to) does.push({ event: "onClick", text: `Goes to ${to}`, code: src(attr(tag, prop)!) });
  }
  for (const event of attributesOf(tag).map(attributeName).filter((n) => /^on[A-Z]/.test(n))) {
    const handler = handlerOf(tag, event)!;
    for (const { node, index } of handler.steps) if (!isPrevent(node)) does.push({ event, ...(!handler.opaque && { index }), text: inWords(here, node), code: src(node) });
  }
  const condition = conditionOf(here);
  const when = condition && condition !== "other" ? readWhen(code, condition.test, kinds) : undefined;
  const use = owner && find(root, owner);
  const parts = [
    ...partsOf(here, here.element),
    ...(use && !("error" in use) && !(owner.file === spot.file && use.component.path.node.start === component.path.node.start)
      ? partsOf(use, use.element).filter((p) => !p.itself).map((p) => ({ ...p, outside: true as const }))
      : []),
  ]
    .filter((p) => !p.itself)
    .map(({ itself: _, ...p }) => p);
  const values = reach.filter((r) => !r.params).map((r): InReach => {
    const state = states.find((s) => s.name === r.name);
    return {
      name: r.name,
      kind: r.kind,
      ...(r.choices && { choices: r.choices }),
      ...(r.item && { item: true as const }),
      ...(state && { state: { uses: state.uses, ...(state.start !== undefined ? { start: state.start } : { code: state.code ?? "nothing" }) } }),
    };
  });
  return {
    component: component.name,
    events,
    does,
    values,
    runs: runsOf(here, reach).map(({ id, name, from, needs, why }) => ({ id, name, ...(from && { from }), ...(needs && { needs }), ...(why && { why }) })),
    pages: projectPages(root).paths.filter((p) => !/[:*$[]/.test(p)),
    ...(condition && { shown: { code: condition === "other" ? "code" : src(condition.test), ...(when && { when }) } }),
    parts,
    ...((why) => why && { why })(cantKeep(here)),
  };
}

// ── Writing ──────────────────────────────────────────────────────────────────

/** Why the component can't have state or handlers. */
export function cantKeep({ root, ast, component }: Pick<Here, "root" | "ast" | "component">): string | undefined {
  if (component.path.node.async) return `${component.name} runs on the server, where nothing can be clicked. Make this part a component of its own first.`;
  if (!usesNextApp(root) || isClient(ast)) return undefined;
  const server = ast.program.body.some((s) => s.type === "ExportNamedDeclaration" && /\b(?:metadata|generateMetadata|generateStaticParams)\b/.test(s.declaration?.type === "VariableDeclaration" ? s.declaration.declarations.map((d) => (d.id.type === "Identifier" ? d.id.name : "")).join(" ") : s.declaration?.type === "FunctionDeclaration" ? (s.declaration.id?.name ?? "") : ""));
  return server ? "This file has settings only the server can read, so it can't react to clicks. Make this part a component of its own first." : undefined;
}
export const isClient = (ast: t.File) => ast.program.directives.some((d) => d.value.value === "use client");

/** One change being put together. Everything is placed in the code as it was. */
export class Change {
  edits: Insertion[] = [];
  lines: string[] = [];
  imports: { name: string; line: string }[] = [];
  attributes: { tag: t.JSXOpeningElement; text: string }[] = [];
  wrap?: { element: t.Node; whole: t.Node; build: (part: string, indent: string) => string };
  note?: string;
  /** Nothing in it needs the browser. */
  server?: true;
  constructor(readonly here: Here) {}

  state(name: string, start: string, type = ""): State {
    const { code, file } = this.here;
    const setter = `set${upper(name)}`;
    const long = /\bReact\.useState\b/.test(code);
    this.lines.push(`const [${name}, ${setter}] = ${long ? "React." : ""}useState${isTs(file) ? type : ""}(${start});`);
    if (!long) this.imports.push({ name: "useState", line: 'import { useState } from "react";' });
    return { name, setter, kind: "boolean", uses: 0, reads: 0, statement: undefined as never };
  }
  /** Gives a tag an attribute, or one it has another value. */
  give(tag: t.JSXOpeningElement, name: string, text: string) {
    const own = attr(tag, name);
    if (own) this.edits.push({ at: own.start!, text, drop: own.end! - own.start! });
    else this.attributes.push({ tag, text });
  }
  finish(): Written | Fail {
    const { code, file, component, root, ast } = this.here;
    const edits = [...this.edits, ...addToBody(code, component, this.lines)];
    for (const tag of new Set(this.attributes.map((a) => a.tag))) {
      const last = tag.attributes.at(-1);
      const before = code.lastIndexOf("\n", (last?.start ?? 0) - 1) + 1;
      const line = last && !code.slice(before, last.start!).trim() ? `\n${indentAt(code, last.start!)}` : " ";
      const at = last?.end ?? (tag.typeArguments ?? tag.typeParameters)?.end ?? tag.name.end!;
      edits.push({ at, text: this.attributes.filter((a) => a.tag === tag).map((a) => `${line}${a.text}`).join("") });
    }
    let next = insertAll(code, edits);
    if (this.wrap) {
      const { element, whole, build } = this.wrap;
      const [from, to] = [movedBy(element.start!, edits), movedBy(element.end!, edits, true)];
      const [start, end] = [movedBy(whole.start!, edits), movedBy(whole.end!, edits, true)];
      const indent = indentAt(next, start);
      const old = indentAt(next, from);
      const part = shift(next, file, from, to, (l) => (l.startsWith(old) ? `${indent}  ${l.slice(old.length)}` : `  ${l}`));
      next = next.slice(0, start) + build(part, indent) + next.slice(end);
    }
    for (const { name, line } of this.imports) {
      const added = addImport(next, file, name, line);
      if ("error" in added) return added;
      next = added.code;
    }
    if (!this.server && usesNextApp(root) && !isClient(ast)) next = `"use client";\n\n${next}`;
    return { code: next, ...(this.note && { note: this.note }) };
  }
}

const condition = (inJsx: boolean, test: string) => (part: string, indent: string) => {
  const short = !part.includes("\n") && part.length + test.length + indent.length < 90;
  const body = short ? `${test} && ${part}` : `${test} && (\n${indent}  ${part}\n${indent})`;
  return inJsx ? `{${body}}` : body;
};
/** Why a condition can't go around a part. */
function cantHide({ inJsx, path, name }: Here): string | undefined {
  if (inJsx || listAround(path) || path.findParent((p) => p.isJSXAttribute() || p.isFunction())?.isJSXAttribute()) return undefined;
  return `It's the outer element of its component, so there would be nothing left to show. Use the component ${/^[A-Z]/.test(name) ? "around it" : "where it's placed, or a part inside it"}.`;
}

/** Puts a step after what the part does already on an event. */
export function addStep(change: Change, event: string, step: (event: string) => string, { event: needsEvent = false, reach }: { event?: boolean; reach: Reach[] }): Fail | undefined {
  const { here } = change;
  const { code, tag, name } = here;
  const html = /^[a-z]/.test(name);
  const handler = handlerOf(tag, event);
  const indent = indentAt(code, handler?.attribute.start ?? tag.start!);
  if (!handler) {
    if (event === "onSubmit") {
      change.give(tag, event, `${event}={(event) => {\n${indent}  event.preventDefault();\n${indent}  ${step("event")};\n${indent}}}`);
      return;
    }
    change.give(tag, event, `${event}={(${needsEvent ? "event" : ""}) => ${step("event")}}`);
    return;
  }
  if (handler.opaque) return { error: `What it does on ${event} is worked out in code, so add this there.` };
  const waits = (n: t.Node) => {
    const call = callOf(n);
    const called = call?.callee.type === "Identifier" ? call.callee.name : n.type === "Identifier" ? n.name : "";
    return Boolean(reach.find((r) => r.name === called)?.waits);
  };
  const { fn, reference } = handler;
  if (reference) {
    const held = code.slice(reference.start!, reference.end!);
    const known = reach.find((r) => r.name === held);
    const maybe = known?.maybe ? "?." : "";
    const none = known?.params?.length === 0;
    const wait = waits(reference);
    const params = html ? (none && !needsEvent ? "" : "event") : none && !needsEvent ? "" : needsEvent ? "event" : "...args";
    const first = `${wait ? "await " : ""}${held}${maybe}(${none ? "" : params})`;
    change.edits.push({ at: handler.attribute.start!, drop: handler.attribute.end! - handler.attribute.start!, text: `${event}={${wait ? "async " : ""}(${params}) => {\n${indent}  ${first};\n${indent}  ${step("event")};\n${indent}}}` });
    return;
  }
  const f = fn!;
  let given = "event";
  const [param] = f.params;
  if (needsEvent && param) {
    if (param.type !== "Identifier") return { error: `Its ${event} code takes apart what it's given, so add this there.` };
    given = param.name;
  } else if (needsEvent) change.edits.push({ at: code.indexOf("(", f.start! + (f.async ? 5 : 0)) + 1, text: given });
  const text = step(given);
  const last = handler.steps.at(-1);
  if (handler.steps.some(({ node }) => squash(code.slice(node.start!, node.end!)).replace(/;$/, "") === squash(text))) return { error: "It does that already." };
  // A step that takes time is waited for, or this one would come first.
  const lastCall = last && (last.node.type === "ExpressionStatement" ? last.node.expression : last.node);
  const wait = Boolean(lastCall && lastCall.type !== "AwaitExpression" && waits(lastCall));
  if (wait && !f.async) change.edits.push({ at: f.start!, text: "async " });
  if (f.body.type !== "BlockStatement") {
    const arrow = code.lastIndexOf("=>", f.body.start!) + 2;
    change.edits.push({ at: arrow, drop: f.end! - arrow, text: ` {\n${indent}  ${wait ? "await " : ""}${code.slice(f.body.start!, f.body.end!)};\n${indent}  ${text};\n${indent}}` });
    return;
  }
  if (last?.node.type === "ReturnStatement") {
    if (last.node.argument) return { error: `Its ${event} code ends by handing something back, so add this there.` };
    change.edits.push({ at: last.node.start!, text: `${text};\n${indentAt(code, last.node.start!)}` });
    return;
  }
  if (wait) change.edits.push({ at: lastCall!.start!, text: "await " });
  if (!last) change.edits.push({ at: f.body.start!, drop: f.body.end! - f.body.start!, text: `{\n${indent}  ${text};\n${indent}}` });
  else {
    const own = code.lastIndexOf("\n", last.node.start! - 1) + 1;
    const alone = !code.slice(own, last.node.start!).trim();
    const ended = code[last.node.end! - 1] === ";" || last.node.type !== "ExpressionStatement";
    change.edits.push({ at: last.node.end!, text: `${ended ? "" : ";"}${alone ? `\n${indentAt(code, last.node.start!)}` : " "}${text};` });
  }
  return;
}

const up = (path: NodePath, fits: (tag: t.JSXOpeningElement) => boolean): t.JSXElement | undefined =>
  path.findParent((p) => p.isJSXElement() && fits(p.node.openingElement))?.node as t.JSXElement | undefined;
/** What a click would set off besides: a link around it, or the form it's in. */
function around(change: Change, event: string): Fail | undefined {
  const { path, tag, name } = change.here;
  if (event !== "onClick") return undefined;
  if (up(path, (x) => tagName(x.name) === "a" || Boolean(attr(x, "href") ?? attr(x, "to")))) return { error: "It's inside a link, so a click would also open that. Take it out of the link first, or use the link itself." };
  const form = name === "button" && !attr(tag, "type") ? up(path, (x) => tagName(x.name) === "form") : undefined;
  if (!form) return undefined;
  // Without a type it sends the form. When another button is there for that, this one shouldn't.
  let sends = false;
  walk(form, (n) => {
    if (n.type === "JSXOpeningElement" && n !== tag && /^(?:button|input)$/i.test(tagName(n.name)) && textAt(n, "type") === "submit") sends = true;
  });
  if (sends) change.give(tag, "type", 'type="button"');
  else change.note = "This button also sends the form it's in. To do something then, use the form's onSubmit.";
  return undefined;
}

export const SAFE = /^(?:\/(?!\/)|#[\w-]+$|https?:\/\/|mailto:|tel:)/i;
const taken = (action: Action, states: State[]): State | Fail => {
  const state = "state" in action ? states.find((s) => s.name === action.state) : undefined;
  return state ?? { error: "That value isn't there any more. Pick another one." };
};

/** How code in the component goes to a page: each brings in what it needs and hands back the statement. */
export function goWays({ root, code, component }: Here, to: string, typed: boolean): ((change: Change) => string)[] {
  return waysToGo(root, projectPages(root).link, usesNextApp(root), typed).map((way) => (c) => {
    let held = "";
    if (way.hook) {
      const { hook } = way;
      const had = bodyOf(component.path.node).flatMap((s) => (s.type === "VariableDeclaration" ? s.declarations : [])).find((d) => d.id.type === "Identifier" && d.init?.type === "CallExpression" && d.init.callee.type === "Identifier" && d.init.callee.name === hook.name);
      held = had?.id.type === "Identifier" ? had.id.name : free(hook.as, code);
      if (!had) {
        c.lines.push(`const ${held} = ${hook.name}();`);
        c.imports.push({ name: hook.name, line: `import { ${hook.name} } from "${hook.from}";` });
      }
    } else if (projectPages(root).paths.length > 1) c.note = "It loads the page anew: how this app's router goes to a page from code wasn't clear.";
    return way.go(held, to);
  });
}

/** Adds a step to what a part does. Opening and closing other parts is `showPart`. */
export function addAction(root: string, spot: Spot, event: string, action: Exclude<Action, { kind: "show" }>): Ways {
  const here = find(root, spot);
  if ("error" in here) return here;
  const { code, tag, name, component, states } = here;
  const stopped = cantKeep(here);
  if (stopped) return { error: stopped };
  const { reach, events: typed, typed: hasTypes } = reachOf(root, spot.file, code, here.path, component, tag.start!);
  if (!eventsOf(here, typed).includes(event)) return { error: `${/^[a-z]/.test(name) ? `A <${name}>` : name} has no ${event} to use. ${event === "onClick" ? "Put a button or a link there." : ""}`.trim() };
  const ways = (...builders: ((c: Change) => Fail | undefined | void)[]): Ways => {
    const done: Written[] = [];
    let problem: Fail | undefined;
    for (const build of builders) {
      const change = new Change(here);
      const failed = around(change, event) ?? build(change);
      const result = failed ?? change.finish();
      if ("error" in result) problem ??= result;
      else done.push(result);
    }
    return done.length ? done : (problem ?? { error: "Couldn't write that." });
  };
  const simple = (text: string) => ways((c) => addStep(c, event, () => text, { reach }));

  if (action.kind === "go") {
    const to = String(action.to).trim();
    if (!SAFE.test(to)) return { error: "Use a page of your app such as /pricing, a full address such as https://example.com, or #part." };
    const outside = /^https?:/i.test(to);
    const prop = ["href", "to"].find((p) => attr(tag, p)) ?? (name === "a" ? "href" : undefined);
    if (prop && event === "onClick") {
      if (attr(tag, prop) && textAt(tag, prop) === undefined) return { error: "Where this link goes is worked out in code, so change it there." };
      const change = new Change(here);
      change.give(tag, prop, `${prop}=${JSON.stringify(encodeURI(decodeURI(to)))}`);
      if (action.newTab && outside) {
        change.give(tag, "target", 'target="_blank"');
        change.give(tag, "rel", 'rel="noreferrer"');
      }
      const done = change.finish();
      // A link needs nothing of the browser's: the file can stay on the server.
      return "error" in done ? done : [usesNextApp(root) && !isClient(here.ast) ? { ...done, code: done.code.replace(/^"use client";\n\n/, "") } : done];
    }
    const at = written(to, quotes(code));
    if (to.startsWith("#")) return simple(`document.getElementById(${written(to.slice(1), quotes(code))})?.scrollIntoView({ behavior: "smooth" })`);
    if (action.newTab && outside) return simple(`window.open(${at}, "_blank", "noopener")`);
    if (!to.startsWith("/")) return simple(`window.location.assign(${at})`);
    return ways(
      ...goWays(here, at, hasTypes).map((go) => (c: Change) => {
        const text = go(c);
        return addStep(c, event, () => text, { reach });
      }),
    );
  }

  if (action.kind === "run") {
    const run = runsOf(here, reach).find((r) => r.id === action.run);
    if (!run) return { error: "That function isn't there any more. Pick another one." };
    if (run.why) return { error: run.why };
    let given = "";
    if (action.give && "name" in action.give) {
      const { name: from } = action.give;
      if (!reach.some((r) => r.name === from)) return { error: `There's no value called ${from} there.` };
      given = from;
    } else if (action.give) given = written(action.give.value, quotes(code));
    else if (run.needs) return { error: `${run.name} has to be given something (${run.needs}).` };
    const passes = !given && wantsEvent(run.params.find((p) => !p.optional));
    return ways((c) => {
      if (run.shared) {
        const brought = run.shared.bring(spot.file);
        const open = brought.selector ? undefined : bodyOf(component.path.node).flatMap((s) => (s.type === "VariableDeclaration" ? s.declarations : [])).find((d) => d.id.type === "ObjectPattern" && d.init?.type === "CallExpression" && d.init.callee.type === "Identifier" && d.init.callee.name === brought.hook);
        const last = open?.id.type === "ObjectPattern" ? open.id.properties.at(-1) : undefined;
        if (last && last.type !== "RestElement") c.edits.push({ at: last.end!, text: `, ${run.name}` });
        else {
          if (new RegExp(`(?<![\\w$.])${run.name}(?![\\w$])`).test(code)) return { error: `Something here is called ${run.name} already. Rename it in the code first.` };
          c.lines.push(brought.statement);
        }
        c.imports.push(brought.import);
      }
      return addStep(c, event, (e) => `${run.call}(${passes ? e : given})`, { event: passes, reach });
    });
  }

  const state = taken(action, states);
  if ("error" in state) return state;
  const { setter } = state;
  if (action.kind === "flip") return state.kind === "boolean" ? simple(`${setter}((now) => !now)`) : { error: `${state.name} isn't on or off.` };
  if (action.kind === "add") {
    const by = Number(action.by);
    if (state.kind !== "number" || !Number.isFinite(by) || !by) return { error: `${state.name} isn't a number to add to.` };
    return simple(`${setter}((now) => now ${by < 0 ? "-" : "+"} ${Math.abs(by)})`);
  }
  if (action.kind === "set") {
    const { value } = action;
    const fits = state.kind === "boolean" ? typeof value === "boolean" : state.kind === "number" ? typeof value === "number" && Number.isFinite(value) : state.kind === "text" && typeof value === "string";
    if (!fits) return { error: `${state.name} can't be set to that.` };
    return simple(`${setter}(${written(value, quotes(code))})`);
  }
  // Typed: a field of HTML tells through its event; a library's may hand over the value itself.
  if (!CHANGES.test(event)) return { error: "Only a field has something typed or picked in it." };
  const type = textAt(tag, "type");
  if (type === "file") return { error: "A chosen file can't be kept this way. Handle it in the code." };
  const check = type === "checkbox" || (state.kind === "boolean" && !FIELD.test(name));
  if ((type === "checkbox") !== (state.kind === "boolean") && FIELD.test(name)) return { error: type === "checkbox" ? `A checkbox is on or off, and ${state.name} isn't.` : `${state.name} is on or off, and this field isn't.` };
  if (!/^(?:text|number|boolean)$/.test(state.kind)) return { error: `${state.name} can't hold what's typed.` };
  const shows = (c: Change) => {
    if (attr(tag, "defaultValue") || attr(tag, "defaultChecked")) return;
    const own = textAt(tag, "value");
    if (type === "radio") return own === undefined || attr(tag, "checked") ? undefined : c.give(tag, "checked", `checked={${state.name} === ${written(own, quotes(code))}}`);
    const prop = check ? "checked" : "value";
    if (!attr(tag, prop) || (!check && own !== undefined)) c.give(tag, prop, `${prop}={${state.name}}`);
  };
  const read = (e: string) => (check ? `${e}.target.checked` : state.kind === "number" ? `Number(${e}.target.value)` : `${e}.target.value`);
  const fromEvent = (c: Change) => addStep(c, event, (e) => `${setter}(${read(e)})`, { event: true, reach });
  if (/^[a-z]/.test(name)) return ways((c) => (shows(c), fromEvent(c)));
  const fromValue = (c: Change) => (handlerOf(tag, event) ? { error: "It does something on change already, so add this in the code." } : c.give(tag, event, `${event}={(value) => ${setter}(value)}`));
  const part = state.kind === "boolean" ? "checked" : "value";
  const fromDetails = (c: Change) => (handlerOf(tag, event) ? { error: "It does something on change already, so add this in the code." } : c.give(tag, event, `${event}={(to) => ${setter}(to.${part})}`));
  const all = event === "onChange" ? [fromEvent, fromValue, fromDetails] : [fromValue, fromDetails, fromEvent];
  return ways(...all.map((write) => (c: Change) => (shows(c), write(c))), ...all);
}

/** Takes one step away, and what only it needed. */
export function removeAction(root: string, spot: Spot, event: string, index: number): Ways {
  const here = find(root, spot);
  if ("error" in here) return here;
  const { code, tag, file } = here;
  const handler = handlerOf(tag, event);
  const step = handler?.steps.find((s) => s.index === index);
  if (!handler || !step || handler.opaque) return { error: "That isn't there any more. Look at the part again." };
  const names = new Set<string>();
  walk(step.node, (n) => void (n.type === "Identifier" && names.add(n.name)));
  const block = handler.fn?.body.type === "BlockStatement" ? handler.fn.body : undefined;
  const comments = block && /\/\/|\/\*/.test(code.slice(block.start!, block.end!));
  const cut = (from: number, to: number): string => {
    const start = code.lastIndexOf("\n", from - 1) + 1;
    const end = code.indexOf("\n", to);
    if (!code.slice(start, from).trim() && end >= 0 && !code.slice(to, end).trim()) return code.slice(0, start) + code.slice(end + 1);
    return code.slice(0, from - /[ \t]*$/.exec(code.slice(0, from))![0].length) + code.slice(to);
  };
  let next: string;
  if (block && (handler.steps.length > 1 || comments)) next = cut(step.node.start!, step.node.end!);
  else {
    const a = handler.attribute;
    const from = a.start! - /\s*$/.exec(code.slice(0, a.start!))![0].length;
    next = code.slice(0, from) + code.slice(a.end!);
  }
  return [{ code: tidied(next, file, names) }];
}

/** Hooks some code no longer needs, such as `const navigate = useNavigate()`, and their imports. State stays: it was made on purpose. */
function tidied(code: string, file: string, names: Set<string>): string {
  for (const name of names) {
    const ast = parseCode(code, file);
    let statement: t.VariableDeclaration | undefined;
    let uses = 0;
    walk(ast.program, (n, above) => {
      if (n.type === "Identifier" && n.name === name) uses++;
      if (n.type !== "VariableDeclarator" || n.init?.type !== "CallExpression" || n.init.callee.type !== "Identifier" || !/^use[A-Z]/.test(n.init.callee.name) || n.init.callee.name === "useState") return;
      const only = n.id.type === "Identifier" ? n.id.name : n.id.type === "ObjectPattern" && n.id.properties.length === 1 && n.id.properties[0].type === "ObjectProperty" && n.id.properties[0].value.type === "Identifier" ? n.id.properties[0].value.name : undefined;
      const holder = above.at(-1);
      if (only === name && holder?.type === "VariableDeclaration" && holder.declarations.length === 1) statement = holder;
    });
    const own = statement?.declarations[0];
    if (!statement || !own) continue;
    let inside = 0;
    walk(statement, (n) => void (n.type === "Identifier" && n.name === name && inside++));
    if (uses !== inside) continue;
    const hook = ((own.init as t.CallExpression).callee as t.Identifier).name;
    const from = code.lastIndexOf("\n", statement.start! - 1);
    code = removeImportIfUnused(code.slice(0, from) + code.slice(statement.end!), file, hook);
  }
  return code;
}

/** Shows a part only when, or (null) always. */
export function setWhen(root: string, spot: Spot, when: ShownWhen | null): Ways {
  const here = find(root, spot);
  if ("error" in here) return here;
  const { code, file } = here;
  const now = conditionOf(here);
  if (now === "other") return { error: "It's one side of a choice in code, so change that there." };
  if (!when) {
    if (!now) return { error: "It always shows already." };
    const whole = now.path.parentPath?.isJSXExpressionContainer() && isJsx(now.path.parentPath.parent) ? now.path.parentPath.node : now.whole;
    const names = new Set<string>();
    walk(now.test, (n) => void (n.type === "Identifier" && names.add(n.name)));
    const from = here.element.start!;
    const [old, indent] = [indentAt(code, from), indentAt(code, whole.start!)];
    const part = shift(code, file, from, here.element.end!, (l) => (l.startsWith(old) ? indent + l.slice(old.length) : l));
    return [{ code: tidied(code.slice(0, whole.start!) + part + code.slice(whole.end!), file, names) }];
  }
  const { reach } = reachOf(root, file, code, here.path, here.component);
  const kinds = new Map(reach.map((r) => [r.name, r]));
  const test = writeWhen(when, kinds, code);
  if (typeof test !== "string") return test;
  if (now) {
    if (!readWhen(code, now.test, kinds)) return { error: "It shows on a condition written in code. Set it to always show first, or change the code." };
    return [{ code: insertAll(code, [{ at: now.test.start!, text: test, drop: now.test.end! - now.test.start! }]) }];
  }
  const stopped = cantHide(here);
  if (stopped) return { error: stopped };
  const next = new Change(here);
  next.wrap = { element: here.element, whole: here.element, build: condition(here.inJsx, test) };
  const done = next.finish();
  // Reading a value needs nothing of the browser's.
  if (!("error" in done) && !isClient(here.ast)) done.code = done.code.replace(/^"use client";\n\n/, "");
  return "error" in done ? done : [done];
}

/** Shows a value as a part's text, or gives it to a setting. */
export function bindValue(root: string, spot: Spot, name: string, to: { text: true } | { setting: string }): Ways {
  const here = find(root, spot);
  if ("error" in here) return here;
  const { code, tag, element } = here;
  const { reach } = reachOf(root, spot.file, code, here.path, here.component);
  const known = reach.find((r) => r.name === name && !r.params);
  if (!known) return { error: `There's no value called ${name} there.` };
  if ("setting" in to) {
    const setting = String(to.setting);
    const now = readSettings(root, spot);
    if ("error" in now) return now;
    if (!now.settings.some((s) => s.name === setting)) return { error: `There's no setting called ${setting} there.` };
    const own = attr(tag, setting);
    const value = valueOf(own);
    if (own?.value && literalOf(own.value) === undefined && value?.type !== "Identifier") return { error: `${setting} is worked out in code here, so change it there.` };
    const text = `${setting}={${name}}`;
    const last = tag.attributes.at(-1);
    const at = own?.start ?? last?.end ?? (tag.typeArguments ?? tag.typeParameters)?.end ?? tag.name.end!;
    return [{ code: insertAll(code, [own ? { at, text, drop: own.end! - own.start! } : { at, text: ` ${text}` }]) }];
  }
  if (!/^(?:text|number|choice)$/.test(known.kind)) return { error: `${name} isn't a text or a number, so it can't be shown as one.` };
  const inner = element.children.filter((c) => c.type !== "JSXText" || c.value.trim());
  const plain = inner.every((c) => c.type === "JSXText" || (c.type === "JSXExpressionContainer" && (literalOf(c) !== undefined || /^(?:Identifier|MemberExpression|OptionalMemberExpression)$/.test(c.expression.type))));
  if (!element.closingElement || !plain) return { error: "It holds more than a text. Pick the text itself." };
  return [{ code: insertAll(code, [{ at: tag.end!, text: `{${name}}`, drop: element.closingElement.start! - tag.end! }]) }];
}

/** Adds state to the component a part is in, changes how it starts, or (null) takes it away. */
export function changeState(root: string, spot: Spot, name: string, value: SettingValue | null, add: boolean): Ways {
  const here = find(root, spot);
  if ("error" in here) return here;
  const { code, file, states, component } = here;
  if (add) {
    const stopped = cantKeep(here);
    if (stopped) return { error: stopped };
    if (!NAME.test(name) || RESERVED.test(name)) return { error: "Name it with letters and numbers, starting with a small letter, like menuOpen." };
    if (free(name, code) !== name) return { error: `Something in this file is called ${name} already. Pick another name.` };
    if (value === null || (typeof value === "number" && !Number.isFinite(value))) return { error: "Say what it starts as." };
    const change = new Change(here);
    change.state(name, written(value, quotes(code)));
    const done = change.finish();
    return "error" in done ? done : [done];
  }
  const state = states.find((s) => s.name === name);
  if (!state) return { error: `${component.name} has no state called ${name} any more.` };
  if (value === null) {
    if (state.uses) return { error: `${name} is used in ${state.uses} ${state.uses > 1 ? "places" : "place"}. Take those away first.` };
    const from = code.lastIndexOf("\n", state.statement.start! - 1);
    return [{ code: removeImportIfUnused(code.slice(0, from) + code.slice(state.statement.end!), file, "useState") }];
  }
  if (state.start === undefined || !state.init || typeof state.start !== typeof value) return { error: `What ${name} starts as is worked out in code, so change it there.` };
  return [{ code: insertAll(code, [{ at: state.init.start!, text: written(value, code.slice(state.init.start!, state.init.end!)), drop: state.init.end! - state.init.start! }]) }];
}

// ── Opening and closing other parts ──────────────────────────────────────────

type Show = Extract<Action, { kind: "show" }>;
const OPENS = /^(?:open|opened|isOpen|visible|shown?|expanded)$/;
/** How a component says it wants to close, for the ones it has. The type check says which fits. */
const CLOSERS: { prop: string; code: (setter: string) => string }[] = [
  { prop: "onOpenChange", code: (s) => s },
  { prop: "onOpenChange", code: (s) => `(to) => ${s}(to.open)` },
  ...["onClose", "onCancel", "onDismiss", "onHide", "onRequestClose"].map((prop) => ({ prop, code: (s: string) => `() => ${s}(false)` })),
];
/** `onClose={() => {}}` closes nothing. */
const doesNothing = (tag: t.JSXOpeningElement, name: string) => {
  const value = valueOf(attr(tag, name));
  return isFn(value) && value.body.type === "BlockStatement" && !value.body.body.length;
};

const camel = (s: string) => s.replace(/[^\w ]/g, " ").trim().replace(/\s+(\w)/g, (_, c: string) => c.toUpperCase()).replace(/^\w/, (c) => c.toLowerCase());
function calledAs({ tag, name }: Here): string {
  const own = [textAt(tag, "data-layer"), /[A-Z]/.test(name) ? name.split(".")[0] : undefined, textAt(tag, "aria-label"), textAt(tag, "id")].map((s) => s && camel(s)).find((s) => s && NAME.test(s) && s.length <= 24);
  return own ?? (name === "dialog" ? "dialog" : "");
}

/** The state a part shows by: the one it has, or a new one with the condition around the part. */
function openBy(change: Change, target: Here, show: Show, source: Here | undefined, nth: number, tailwind: boolean): { statement: string; state: string; dialog: boolean; more?: boolean; note?: string } | Fail {
  const { code, states } = target;
  const does = ({ setter }: { setter: string }) => (show.how === "toggle" ? `${setter}((now) => !now)` : `${setter}(${show.how === "open"})`);
  const now = conditionOf(target);
  if (now) {
    const test = now === "other" ? undefined : bare(now.test);
    const state = test?.type === "Identifier" ? states.find((s) => s.name === test.name && s.kind === "boolean") : undefined;
    if (!state) return { error: "It shows on a condition written in code already. Change that value, or set it to always show first." };
    return { statement: does(state), state: state.name, dialog: false };
  }
  const label = calledAs(target);
  const base = !label ? "open" : /open$/i.test(label) ? label : `${label}Open`;
  const hidden = show.how !== "close";
  const settings = /^[A-Z]/.test(target.name) && !show.dialog ? readSettings(target.root, { code, file: target.file, at: { line: target.tag.loc!.start.line, column: target.tag.loc!.start.column + 1 } }) : undefined;
  const opens = settings && !("error" in settings) ? settings.settings.find((s) => OPENS.test(s.name) && (s.kind === "boolean" || s.code)) : undefined;
  if (opens?.code) {
    const state = states.find((s) => s.name === opens.code && s.kind === "boolean");
    if (!state) return { error: `Whether it's open is worked out in code (${opens.code}), so change it there.` };
    return { statement: does(state), state: state.name, dialog: true };
  }
  if (opens) {
    const state = change.state(free(base, code), String(!hidden));
    change.give(target.tag, opens.name, `${opens.name}={${state.name}}`);
    const { events } = reachOf(target.root, target.file, code, target.path, target.component, target.tag.start!);
    const closers = events ? CLOSERS.filter((c) => events.some((e) => e.name === c.prop)) : CLOSERS;
    const done = { statement: does(state), state: state.name, dialog: true };
    const own = closers.find((c) => attr(target.tag, c.prop) && !doesNothing(target.tag, c.prop));
    if (own) return { ...done, note: `Its ${own.prop} does something in code already. Check that it also turns ${state.name} off.` };
    const closer = closers.at(nth);
    if (closer) change.give(target.tag, closer.prop, `${closer.prop}={${closer.code(state.setter)}}`);
    return { ...done, more: Boolean(closer), ...(!closer && { note: "Nothing says when it wants to close, so add a button that closes it." }) };
  }
  const stopped = cantHide(target);
  if (stopped) return { error: stopped };
  // Both in one item of a list: only that item's opens, so it's kept which one is.
  const list = source && listAround(target.path);
  const same = list && source.path.findParent((p) => p === list.fn) ? list : undefined;
  let test: string;
  let statement: string;
  let shut: string;
  let state: State;
  if (same) {
    const body = same.fn.node.body.type === "BlockStatement" ? undefined : bare(same.fn.node.body);
    const key = body?.type === "JSXElement" ? valueOf(attr(body.openingElement, "key")) : undefined;
    if (!key) return { error: "The list's items have no key to tell them apart, so it can't open for only one. Add one in the code." };
    const item = code.slice(key.start!, key.end!);
    if (isTs(target.file)) change.imports.push({ name: "Key", line: 'import type { Key } from "react";' });
    state = change.state(free(base, code), "null", "<Key | null>");
    test = `${state.name} === ${item}`;
    shut = `${state.setter}(null)`;
    statement = show.how === "toggle" ? `${state.setter}((now) => (now === ${item} ? null : ${item}))` : show.how === "open" ? `${state.setter}(${item})` : shut;
  } else {
    state = change.state(free(base, code), String(!hidden));
    test = state.name;
    shut = `${state.setter}(false)`;
    statement = does(state);
  }
  const { inJsx, tag } = target;
  const modal = "ref={(d) => {\nINNER  if (d && !d.open) d.showModal();\nINNER}}";
  if (target.name === "dialog") {
    if (attr(tag, "ref") || attr(tag, "open")) return { error: "How this dialog opens is written in code already, so change it there." };
    const deep = `${indentAt(code, tag.start!)}`;
    change.give(tag, "ref", modal.replaceAll("INNER", deep));
    if (!attr(tag, "onClose")) change.give(tag, "onClose", `onClose={() => ${shut}}`);
  }
  if (show.dialog && target.name !== "dialog") {
    const said = calledAs(target);
    const words = said ? upper(said.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase()) : "Dialog";
    const wrap = condition(inJsx, test);
    change.wrap = {
      element: target.element,
      whole: target.element,
      build: (part, indent) => {
        const i = `${indent}  `;
        const inner = part.replace(/\n/g, "\n  ");
        return wrap(
          [
            "<dialog",
            `${i}  aria-label="${words}"`,
            `${i}  ${modal.replaceAll("INNER", `${i}  `)}`,
            `${i}  onClose={() => ${shut}}`,
            ...(tailwind ? [`${i}  className="m-auto rounded-xl bg-white p-6 backdrop:bg-black/50"`] : []),
            `${i}>`,
            `${i}  ${inner}`,
            `${i}  <button type="button" onClick={() => ${shut}}${tailwind ? ' className="mt-4 rounded-md border px-3 py-1.5 text-sm"' : ""}>`,
            `${i}    Close`,
            `${i}  </button>`,
            `${i}</dialog>`,
          ].join("\n"),
          indent,
        );
      },
    };
  } else change.wrap = { element: target.element, whole: target.element, build: condition(inJsx, test) };
  return { statement, state: test, dialog: Boolean(show.dialog) || target.name === "dialog" };
}

const noted = (...notes: (string | undefined)[]): { note?: string } => (notes.some(Boolean) ? { note: notes.filter(Boolean).join(" ") } : {});

export type Shown = { files: { file: string; after: string }[]; note?: string };
/**
 * Opens, closes or toggles a part from another one. Written in two
 * components, the state goes where both are used and a handler is passed down.
 */
export function showPart(root: string, spots: { source: Spot; owner?: Spot; target: Spot }, event: string, show: Show, tailwind: boolean): Shown[] | Fail {
  const { source: from, owner, target: at } = spots;
  if (!/^(?:open|close|toggle)$/.test(show.how)) return { error: "Pick whether it opens, closes or toggles." };
  const source = find(root, from);
  if ("error" in source) return source;
  const stopped = cantKeep(source);
  if (stopped) return { error: stopped };
  const { reach, events: typed } = reachOf(root, from.file, from.code, source.path, source.component, source.tag.start!);
  if (!eventsOf(source, typed).includes(event)) return { error: `${/^[a-z]/.test(source.name) ? `A <${source.name}>` : source.name} has no ${event} to use.` };
  const near = from.file === at.file ? find(root, at, source.ast) : undefined;
  if (near && "error" in near) return near;
  const out: Shown[] = [];
  let problem: Fail | undefined;
  const same = near && near.component.path.node === source.component.path.node ? near : undefined;
  if (same?.element === source.element) return { error: "That's the part itself. Pick another one to open." };
  if (same && show.how !== "close" && source.path.findParent((p) => p === same.path)) return { error: "It holds the button that would open it, so once closed it couldn't be opened again." };
  for (let nth = 0; nth <= CLOSERS.length; nth++) {
    if (same) {
      const change = new Change(same);
      const blocked = around(new Change(source), event);
      if (blocked) return blocked;
      const opened = openBy(change, same, show, source, nth, tailwind);
      if ("error" in opened) {
        problem ??= opened;
        break;
      }
      const own = new Change(source);
      const failed = around(own, event) ?? addStep(own, event, () => opened.statement, { reach });
      if (failed) return failed;
      if (show.how !== "open" && !opened.dialog && source.name === "button" && !attr(source.tag, "aria-expanded")) own.give(source.tag, "aria-expanded", `aria-expanded={${opened.state}}`);
      change.edits.push(...own.edits);
      change.attributes.push(...own.attributes);
      const done = change.finish();
      if ("error" in done) return done;
      out.push({ files: [{ file: from.file, after: done.code }], ...noted(own.note, opened.note) });
      if (!opened.more) break;
      continue;
    }
    const FAR = "These two are too far apart in the code: no component uses both. Move one next to the other, or ask the AI.";
    if (!owner) return { error: FAR };
    const target = find(root, at);
    if ("error" in target) return target;
    const use = owner.file === at.file ? find(root, owner, target.ast) : undefined;
    if (!use || "error" in use || use.component.path.node !== target.component.path.node) return { error: FAR };
    if (use.element === target.element) return { error: "It holds the button that would open it, so once closed it couldn't be opened again." };
    const kept = cantKeep(target);
    if (kept) return { error: kept };
    const change = new Change(target);
    const opened = openBy(change, target, show, undefined, nth, tailwind);
    if ("error" in opened) {
      problem ??= opened;
      break;
    }
    const prop = `on${upper(show.how)}${upper(calledAs(target) || "part")}`;
    if (new RegExp(`(?<![\\w$])${prop}(?![\\w$])`).test(from.code)) return { error: `${source.component.name} has something called ${prop} already. Connect them in the code.` };
    const passed = passDown(source, prop);
    if ("error" in passed) return passed;
    const own = new Change(from.file === at.file ? { ...source, ast: target.ast } : source);
    const failed = around(own, event) ?? addStep(own, event, () => `${passed.name}?.()`, { reach });
    if (failed) return failed;
    own.edits.push(...passed.edits);
    change.give(use.tag, prop, `${prop}={() => ${opened.statement}}`);
    if (from.file === at.file) {
      change.edits.push(...own.edits);
      change.attributes.push(...own.attributes);
      const done = change.finish();
      if ("error" in done) return done;
      out.push({ files: [{ file: at.file, after: done.code }], ...noted(own.note, opened.note) });
    } else {
      const [parent, child] = [change.finish(), own.finish()];
      if ("error" in parent) return parent;
      if ("error" in child) return child;
      out.push({ files: [{ file: from.file, after: child.code }, { file: at.file, after: parent.code }], ...noted(own.note, opened.note) });
    }
    if (!opened.more) break;
  }
  return out.length ? out : (problem ?? { error: "Couldn't write that." });
}

/** Lets a component take a handler, without needing one. */
function passDown(here: Here, name: string): { name: string; edits: Insertion[] } | Fail {
  const { code, ast, file, component } = here;
  const fn = component.path.node;
  const first = fn.params[0];
  const param = first?.type === "AssignmentPattern" ? first.left : first;
  const ts = isTs(file);
  const edits: Insertion[] = [];
  if (!param) {
    const open = code.indexOf("(", (fn.typeParameters?.end ?? (fn.type === "FunctionDeclaration" || fn.type === "FunctionExpression" ? fn.id?.end : undefined) ?? fn.start)!);
    return { name, edits: [{ at: open + 1, text: `{ ${name} }${ts ? `: { ${name}?: () => void }` : ""}` }] };
  }
  if (param.type !== "ObjectPattern" && param.type !== "Identifier") return { error: `Couldn't read what ${component.name} is given in the code.` };
  if (param.type === "ObjectPattern") {
    const last = param.properties.at(-1);
    if (last?.type === "RestElement") edits.push({ at: last.start!, text: `${name}, ` });
    else if (last) edits.push({ at: last.end!, text: `,${/\n[ \t]*$/.exec(code.slice(0, last.start!))?.[0] ?? " "}${name}` });
    else edits.push({ at: param.start! + 1, text: ` ${name} ` });
  }
  const annotation = param.typeAnnotation?.type === "TSTypeAnnotation" ? param.typeAnnotation : undefined;
  if (ts && annotation) {
    const type = membersOf(ast, annotation);
    const last = type?.members.at(-1);
    if (last) {
      const line = /\n[ \t]*$/.exec(code.slice(0, last.start!))?.[0];
      const ends = /[;,]$/.test(code.slice(last.start!, last.end!));
      edits.push({ at: last.end!, text: `${ends ? "" : ";"}${line ?? " "}${name}?: () => void${line ? ";" : ""}` });
    } else if (type) edits.push({ at: type.holder.start! + 1, text: ` ${name}?: () => void ` });
    else edits.push({ at: annotation.typeAnnotation.end!, text: ` & { ${name}?: () => void }` });
  }
  return { name: param.type === "Identifier" ? `${param.name}.${name}` : name, edits };
}
