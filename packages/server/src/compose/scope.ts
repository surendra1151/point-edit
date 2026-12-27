import path from "node:path";
import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import type * as TS from "typescript";
import type { InReach, SettingValue } from "@point-edit/core";
import { fileOpener, parseCode, projectRequire } from "../code/checks.js";
import { projectGraph } from "../graph/graph.js";
import { sharedWays } from "../graph/ways.js";
import { listAround } from "./lists.js";
import { bare, literalOf } from "./literals.js";
import { importLine, importPath, type Insertion } from "./place.js";

/**
 * What the code around a part can reach: the component it's written in, that
 * component's state, the values and functions it has, and those the project
 * shares through its hooks and stores.
 */

export type Component = { path: NodePath<t.Function>; name: string };
const PASSES = /^(?:memo|forwardRef|observer)$/;
const calledName = (n: t.Node | null | undefined): string | undefined =>
  n?.type === "Identifier" ? n.name : n?.type === "MemberExpression" && n.property.type === "Identifier" ? n.property.name : undefined;

/** The component an element is written in, past callbacks and helpers inside it. */
export function componentOf(at: NodePath): Component | undefined {
  for (let fn = at.getFunctionParent(); fn; fn = fn.getFunctionParent()) {
    const own = fn.node.type === "FunctionDeclaration" || fn.node.type === "FunctionExpression" ? fn.node.id?.name : undefined;
    let up = fn.parentPath;
    while (up?.isCallExpression() && PASSES.test(calledName(up.node.callee) ?? "")) up = up.parentPath;
    const held = up?.isVariableDeclarator() && up.node.id.type === "Identifier" ? up.node.id.name : undefined;
    const name = held ?? own;
    if (name ? /^[A-Z]/.test(name) : up?.isExportDefaultDeclaration()) return { path: fn, name: name ?? "this component" };
  }
  return undefined;
}

/** The statements of a component's own body; none when it only returns JSX. */
export const bodyOf = (fn: t.Function): t.Statement[] => (fn.body.type === "BlockStatement" ? fn.body.body : []);

export type State = {
  name: string;
  setter: string;
  kind: InReach["kind"] | "item";
  start?: SettingValue;
  code?: string;
  uses: number;
  statement: t.VariableDeclaration;
  init?: t.Node;
  /** What only sets it isn't a use of its value. */
  reads: number;
};
const kindOf = (v: SettingValue): "boolean" | "number" | "text" => (typeof v === "boolean" ? "boolean" : typeof v === "number" ? "number" : "text");

/** The `useState`s of a component. */
export function statesOf(code: string, component: Component): State[] {
  return bodyOf(component.path.node).flatMap((s): State[] => {
    if (s.type !== "VariableDeclaration" || s.declarations.length !== 1) return [];
    const [d] = s.declarations;
    const call = bare(d.init);
    if (call?.type !== "CallExpression" || calledName(call.callee) !== "useState" || d.id.type !== "ArrayPattern") return [];
    const [value, setter] = d.id.elements;
    if (value?.type !== "Identifier" || setter?.type !== "Identifier") return [];
    const init = call.arguments[0];
    const start = literalOf(bare(init as t.Expression));
    const type = call.typeParameters?.type === "TSTypeParameterInstantiation" ? code.slice(call.typeParameters.params[0].start!, call.typeParameters.params[0].end!) : "";
    const refs = (name: string) => component.path.scope.getBinding(name)?.referencePaths.length ?? 0;
    const kind = /\bKey \| null$/.test(type) ? "item" : start !== undefined ? kindOf(start) : init?.type === "ArrayExpression" ? "list" : "other";
    return [{
      name: value.name, setter: setter.name, kind, uses: refs(value.name) + refs(setter.name), reads: refs(value.name), statement: s,
      ...(start !== undefined ? { start } : init && { code: code.slice(init.start!, init.end!).replace(/\s+/g, " ").slice(0, 60) }),
      ...(init && { init }),
    }];
  });
}

// ── What types say ───────────────────────────────────────────────────────────

export type Param = { name: string; text: string; optional: boolean };
export type Known = Pick<InReach, "kind" | "choices"> & { /** It can be missing. */ maybe?: boolean; params?: Param[]; fields?: (Known & { name: string })[] };

type Asked = { name: string; at: number };
/** What the names at some places in the code are; null when the project's types can't be read. */
export function describeAt(root: string, file: string, code: string, asked: Asked[], events?: { tag: number }): { names: Map<string, Known>; events?: { name: string; own: boolean }[] } | null {
  try {
    const ts = projectRequire(root)("typescript") as typeof TS;
    if (typeof ts.createProgram !== "function") return null;
    const { program, source } = fileOpener(ts, path.resolve(root, file)).open(code);
    if (!source) return null;
    const checker = program.getTypeChecker();
    const nodeAt = (at: number, fits: (n: TS.Node) => boolean = () => true): TS.Node | undefined => {
      let hit: TS.Node | undefined;
      const find = (node: TS.Node): void => {
        if (node.getStart(source) > at || node.end <= at) return;
        if (fits(node)) hit = node;
        ts.forEachChild(node, find);
      };
      find(source);
      return hit;
    };
    const describe = (type: TS.Type, node: TS.Node, deep: boolean): Known => {
      const missing = (x: TS.Type) => Boolean(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null));
      const parts = (type.isUnion() ? type.types : [type]).filter((x) => !missing(x));
      const maybe = type.isUnion() && type.types.some(missing) ? { maybe: true } : {};
      const all = (fits: (x: TS.Type) => boolean) => parts.length > 0 && parts.every(fits);
      if (all((x) => Boolean(x.flags & ts.TypeFlags.BooleanLike))) return { kind: "boolean", ...maybe };
      if (all((x) => x.isStringLiteral())) return { kind: "choice", choices: parts.map((x) => (x as TS.StringLiteralType).value), ...maybe };
      if (all((x) => Boolean(x.flags & ts.TypeFlags.StringLike))) return { kind: "text", ...maybe };
      if (all((x) => Boolean(x.flags & ts.TypeFlags.NumberLike))) return { kind: "number", ...maybe };
      if (all((x) => /^(?:Readonly)?Array$/.test(x.symbol?.name ?? "") || checker.typeToString(x).startsWith("["))) return { kind: "list", ...maybe };
      const calls = parts.flatMap((x) => x.getCallSignatures());
      if (calls.length) {
        const params = calls[0].parameters.map((p): Param => {
          const d = p.valueDeclaration;
          return {
            name: p.name,
            text: checker.typeToString(checker.getTypeOfSymbolAtLocation(p, node)),
            optional: Boolean(d && ts.isParameter(d) && (d.questionToken || d.initializer || d.dotDotDotToken)),
          };
        });
        return { kind: "other", params, ...maybe };
      }
      const named = parts.length === 1 && parts[0].flags & ts.TypeFlags.Object && deep
        ? parts[0].getProperties().slice(0, 20).filter((p) => /^[A-Za-z_$][\w$]*$/.test(p.name)).map((p) => ({ name: p.name, ...describe(checker.getTypeOfSymbolAtLocation(p, node), node, false) }))
        : undefined;
      return { kind: "other", ...maybe, ...(named && { fields: named }) };
    };
    const names = new Map<string, Known>();
    for (const { name, at } of asked) {
      const node = nodeAt(at);
      if (node) names.set(name, describe(checker.getTypeAtLocation(node), node, true));
    }
    if (!events) return { names };
    const tag = nodeAt(events.tag, (n) => (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.getStart(source) === events.tag) as TS.JsxOpeningLikeElement | undefined;
    const props = tag && checker.getContextualType(tag.attributes);
    const found = !tag || !props || props.flags & ts.TypeFlags.Any ? undefined : checker.getPropertiesOfType(checker.getApparentType(props)).flatMap((p) => {
      if (!/^on[A-Z]\w*$/.test(p.name)) return [];
      const type = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(p, tag));
      return type.getCallSignatures().length ? [{ name: p.name, own: !/@types\/react\//.test(p.declarations?.[0]?.getSourceFile().fileName ?? "") }] : [];
    });
    return { names, events: found };
  } catch {
    return null;
  }
}

/** Every name a pattern makes, with where it's written. */
function namesIn(pattern: t.Node | null | undefined): t.Identifier[] {
  if (!pattern) return [];
  if (pattern.type === "Identifier") return [pattern];
  if (pattern.type === "AssignmentPattern") return namesIn(pattern.left);
  if (pattern.type === "RestElement") return [];
  if (pattern.type === "ObjectPattern") return pattern.properties.flatMap((p) => (p.type === "ObjectProperty" ? namesIn(p.value) : []));
  if (pattern.type === "ArrayPattern") return pattern.elements.flatMap(namesIn);
  return [];
}
const isFn = (n: t.Node | null | undefined): n is t.ArrowFunctionExpression | t.FunctionExpression => n?.type === "ArrowFunctionExpression" || n?.type === "FunctionExpression";
const fromCode = (code: string, params: t.Node[]): Param[] =>
  params.map((p, i) => ({ name: namesIn(p)[0]?.name ?? `value${i + 1}`, text: code.slice(p.start!, p.end!), optional: p.type === "AssignmentPattern" || p.type === "RestElement" || (p.type === "Identifier" && Boolean(p.optional)) }));

export type Reach = Known & { name: string; item?: boolean; /** Passed in, so it may not be there. */ prop?: boolean; waits?: boolean };
/** The names code in the component can use at a part: what's passed in, what it works out, and the list item it's in. */
export function reachOf(root: string, file: string, code: string, at: NodePath, component: Component, tag?: number): { reach: Reach[]; events?: { name: string; own: boolean }[]; typed: boolean } {
  const fn = component.path.node;
  const own = new Map<string, { at: number; prop?: boolean; item?: boolean; node?: t.Node | null }>();
  for (const p of fn.params) for (const id of namesIn(p)) own.set(id.name, { at: id.start!, prop: true });
  for (const s of bodyOf(fn)) {
    if (s.type === "FunctionDeclaration" && s.id) own.set(s.id.name, { at: s.id.start!, node: s });
    if (s.type === "VariableDeclaration") for (const d of s.declarations) for (const id of namesIn(d.id)) own.set(id.name, { at: id.start!, node: d.id.type === "Identifier" ? bare(d.init) : null });
  }
  for (let up: NodePath | null = at; up; ) {
    const list = listAround(up);
    if (!list || !list.fn.findParent((p) => p === component.path)) break;
    for (const id of list.fn.node.params.flatMap((p) => namesIn(p))) own.set(id.name, { at: id.start!, item: true });
    up = list.fn.parentPath;
  }
  // Something closer with the same name hides it.
  for (const [name, o] of own) if (at.scope.getBinding(name)?.identifier.start !== o.at) own.delete(name);
  const types = describeAt(root, file, code, [...own].map(([name, o]) => ({ name, at: o.at })), tag === undefined ? undefined : { tag });
  const states = statesOf(code, component);
  const setters = new Set(states.map((s) => s.setter));
  const reach = [...own].flatMap(([name, o]): Reach[] => {
    if (setters.has(name)) return [];
    const state = states.find((s) => s.name === name);
    let known = types?.names.get(name);
    if (!known) {
      const value = literalOf(o.node);
      const body = o.node?.type === "FunctionDeclaration" || isFn(o.node) ? o.node : undefined;
      known = state ? { kind: state.kind === "item" ? "other" : state.kind } : value !== undefined ? { kind: kindOf(value) } : body ? { kind: "other", params: fromCode(code, body.params) } : { kind: "other" };
    }
    const waits = (o.node?.type === "FunctionDeclaration" || isFn(o.node)) && Boolean(o.node.async);
    const base = { ...(o.item && { item: true }), ...(o.prop && { prop: true }), ...(waits && { waits }) };
    const fields = (known.fields ?? []).filter((f) => f.kind !== "other" || f.params).map((f) => ({ ...f, ...base, name: `${name}${known.maybe ? "?" : ""}.${f.name}`, maybe: f.maybe || known.maybe }));
    return [{ ...known, ...base, name }, ...fields];
  });
  return { reach, typed: Boolean(types), ...(types?.events && { events: types.events }) };
}

// ── Functions the project shares ─────────────────────────────────────────────

export type SharedRun = { id: string; name: string; from: string; params: Param[]; bring: (file: string) => { statement: string; import: { name: string; line: string }; hook: string; selector: boolean } };
const MOST = 40;
/** Functions the project's hooks and stores give, such as `addToCart` of `useCart`. */
export function sharedRuns(root: string): SharedRun[] {
  const out: SharedRun[] = [];
  for (const w of sharedWays(root)) {
    if (w.kind !== "hook" || out.length >= MOST) continue;
    const selector = w.examples.some((e) => new RegExp(`\\b${w.name}\\(\\s*\\(?\\w+\\)?\\s*=>`).test(e));
    // One that has to be told something can't be called blindly.
    if (!selector && w.params.split(/,(?![^<({]*[>)}])/).some((p) => p.trim() && !/^\w+\?|=(?!>)|^\.\.\./.test(p.trim()))) continue;
    for (const f of w.fields) {
      let params: Param[] | undefined;
      try {
        const text = `type X = { ${f.text} };`;
        const s = parseCode(text, "x.ts").program.body[0];
        const m = s.type === "TSTypeAliasDeclaration" && s.typeAnnotation.type === "TSTypeLiteral" ? s.typeAnnotation.members[0] : undefined;
        const type = m?.type === "TSPropertySignature" ? m.typeAnnotation?.typeAnnotation : undefined;
        const list = m?.type === "TSMethodSignature" ? m.parameters : type?.type === "TSFunctionType" ? type.parameters : undefined;
        params = list && fromCode(text, list);
      } catch { /* a name with no type says nothing about being a function */ }
      if (!params) continue;
      out.push({
        id: `${w.id}.${f.name}`, name: f.name, from: w.name, params,
        bring: (file) => ({
          statement: selector ? `const ${f.name} = ${w.as.name}((s) => s.${f.name});` : `const { ${f.name} } = ${w.as.name}();`,
          import: { name: w.as.name, line: importLine(w.as.name, w.as.kind, importPath(file, w.file)) },
          hook: w.as.name,
          selector,
        }),
      });
    }
  }
  return out.slice(0, MOST);
}

/** How the app goes to a page from code, as it does elsewhere. The best guess first; the last works in any app. */
export type Way = { hook?: { name: string; from: string; as: string }; go: (held: string, to: string) => string; reloads?: true };
export function waysToGo(root: string, link: { from?: string } | undefined, next: boolean, typed: boolean): Way[] {
  const ways: Way[] = [];
  for (const f of projectGraph(root).files.values()) {
    const held = /\bconst (\w+) = (use[A-Z]\w*)\(\)/g;
    for (const [, name, hook] of f.code.matchAll(held)) {
      const from = f.facts.imports.get(hook)?.from;
      const call = new RegExp(`(?<![\\w.$])${name}(\\.(?:push|navigate))?\\(\\s*(\\{\\s*to:\\s*)?["'\`]/`).exec(f.code);
      if (!from || from.startsWith(".") || !call) continue;
      const [, method = "", object] = call;
      if (!ways.some((w) => w.hook?.name === hook)) ways.push({ hook: { name: hook, from, as: name }, go: (h, to) => `${h}${method}(${object ? `{ to: ${to} }` : to})` });
    }
    if (ways.length) break;
  }
  if (!ways.length && next) ways.push({ hook: { name: "useRouter", from: "next/navigation", as: "router" }, go: (h, to) => `${h}.push(${to})` });
  // The package its links come from likely has a hook too. The type check says whether it does.
  if (!ways.length && typed && link?.from) {
    const hook = { name: "useNavigate", from: link.from, as: "navigate" };
    ways.push({ hook, go: (h, to) => `${h}(${to})` }, { hook, go: (h, to) => `${h}({ to: ${to} })` });
  }
  return [...ways, { go: (_, to) => `window.location.assign(${to})`, reloads: true }];
}

// ── Adding to a component ────────────────────────────────────────────────────

/** Puts statements at the top level of a component, after the hooks it has. */
export function addToBody(code: string, component: Component, lines: string[]): Insertion[] {
  if (!lines.length) return [];
  const fn = component.path.node;
  const line = code.lastIndexOf("\n", fn.start! - 1) + 1;
  const indent = `${/^[ \t]*/.exec(code.slice(line))![0]}  `;
  if (fn.body.type !== "BlockStatement") {
    // `() => (<div />)` gets a body.
    const arrow = code.lastIndexOf("=>", fn.body.start!) + 2;
    const gap = /^\s*/.exec(code.slice(arrow))![0].length;
    return [
      { at: arrow, text: ` {\n${lines.map((l) => `${indent}${l}\n`).join("")}${indent}return `, drop: gap },
      { at: fn.end!, text: `;\n${indent.slice(2)}}` },
    ];
  }
  const block = fn.body;
  let after: t.Node | undefined;
  for (const s of block.body) {
    const call = s.type === "ExpressionStatement" ? s.expression : s.type === "VariableDeclaration" ? bare(s.declarations.at(-1)?.init) : undefined;
    if (call?.type === "CallExpression" && /^use(?:[A-Z]|$)/.test(calledName(call.callee) ?? "")) after = s;
    if (s.type === "IfStatement" || s.type === "ReturnStatement") break;
  }
  const at = after?.end ?? block.directives.at(-1)?.end ?? block.start! + 1;
  const rest = /^[^\n]*/.exec(code.slice(at))![0].trim();
  // Anything else on that line moves to its own, but a comment stays with what it's about.
  const comment = after && /^\s*\/\/[^\n]*/.exec(code.slice(at))?.[0].length;
  return [{ at: at + (comment || 0), text: `${lines.map((l) => `\n${indent}${l}`).join("")}${rest && !comment ? `\n${indent}` : ""}` }];
}

/** Where some code moved to, once insertions before it are in. */
export const movedBy = (at: number, edits: Insertion[], end = false) =>
  at + edits.reduce((sum, e) => (e.at < at || (!end && e.at === at) ? sum + e.text.length - (e.drop ?? 0) : sum), 0);
