import path from "node:path";
import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import type * as TS from "typescript";
import type { PartSettings, Setting, SettingValue } from "@point-edit/core";
import { fileOpener, parseCode, projectRequire, walk } from "../code/checks.js";
import { projectGraph, type Edge } from "../graph/graph.js";
import { attributeName, attributesOf, literalOf, setAttribute, tagName } from "./literals.js";
import { optionsIn } from "./choices.js";
import { locate, type Spot } from "./move.js";
import { insertAll } from "./place.js";

/**
 * What a component can be told where it's used. Read from the project: its
 * types (its own components' and a library's alike), the component's code for
 * defaults, and the tag for what's set. Nothing here knows a library by name.
 */

const MOST = 30;
const MOST_CHOICES = 40;
/** Not a setting: behaviour, React's own, and the look, which has its own tools. */
const NOT_ONE = /^(?:on[A-Z].*|children|key|ref|className|classNames|style|styles|sx|css|dangerously.*|suppress.*|data-.*)$/;

/** The ones worth offering on a plain element. The rest of what HTML takes would bury them. */
const HTML: Record<string, string[]> = {
  a: ["href", "target", "title"],
  img: ["src", "alt", "loading"],
  button: ["type", "disabled", "title"],
  input: ["type", "placeholder", "name", "required", "disabled"],
  textarea: ["placeholder", "name", "rows", "required", "disabled"],
  select: ["name", "required", "disabled"],
  label: ["htmlFor"],
  form: ["action"],
  iframe: ["src", "title"],
  video: ["src", "controls", "loop", "muted"],
  ol: ["start"],
};
const HTML_KINDS: Record<string, Pick<Setting, "kind" | "choices">> = {
  ...Object.fromEntries(["disabled", "required", "controls", "loop", "muted"].map((n) => [n, { kind: "boolean" as const }])),
  ...Object.fromEntries(["rows", "start"].map((n) => [n, { kind: "number" as const }])),
};

/** The kind of control for a type; undefined for what can only be written as code. */
function kindOf(ts: typeof TS, checker: TS.TypeChecker, type: TS.Type): Pick<Setting, "kind" | "choices"> | undefined {
  const choices = new Set<SettingValue>();
  let text = false;
  let number = false;
  let more = false;
  const look = (one: TS.Type): void => {
    if (one.isUnion()) return one.types.forEach(look);
    if (one.isStringLiteral() || one.isNumberLiteral()) return void choices.add(one.value);
    if (one.flags & ts.TypeFlags.BooleanLiteral) return void choices.add(checker.typeToString(one) === "true");
    if (one.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) return;
    // `string & {}` keeps an editor's suggestions: it's any text.
    if (one.flags & ts.TypeFlags.StringLike || (one.isIntersection() && one.types.some((x) => x.flags & ts.TypeFlags.StringLike))) text = true;
    else if (one.flags & ts.TypeFlags.NumberLike) number = true;
    else more = true;
  };
  look(type);
  const named = [...choices];
  if (text) {
    const suggested = named.filter((c) => typeof c === "string").slice(0, MOST_CHOICES);
    return { kind: "text", ...(suggested.length && { choices: suggested }) };
  }
  if (number) return { kind: "number" };
  if (!named.length) return undefined;
  if (named.every((c) => typeof c === "boolean")) return { kind: "boolean" };
  // A choice of one, beside an object, is no choice.
  return named.length > 1 || !more ? { kind: "choice", choices: named.slice(0, MOST_CHOICES) } : undefined;
}

type Row = Omit<Setting, "value" | "code">;
type At = { file: string; line: number; column: number };

/** From the types; null when the project has none that can be read. */
function typed(root: string, code: string, at: At, tag: string, set: Set<string>): Row[] | null {
  try {
    const ts = projectRequire(root)("typescript") as typeof TS;
    if (typeof ts.createProgram !== "function") return null;
    const { program, source } = fileOpener(ts, path.resolve(root, at.file)).open(code);
    if (!source) return null;
    const checker = program.getTypeChecker();
    const start = source.getPositionOfLineAndCharacter(at.line - 1, at.column - 1);
    let found: TS.JsxOpeningLikeElement | undefined;
    const find = (node: TS.Node): void => {
      if (found || node.end < start || node.pos > start) return;
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.getStart(source) === start) found = node;
      else ts.forEachChild(node, find);
    };
    find(source);
    const type = found && checker.getContextualType(found.attributes);
    if (!found || !type || type.flags & ts.TypeFlags.Any) return null;
    const html = HTML[tag];
    const plain = /^[a-z]/.test(tag) && !tag.includes(".");
    const rows = checker.getPropertiesOfType(checker.getApparentType(type)).flatMap((prop) => {
      const { name } = prop;
      if (NOT_ONE.test(name) || !/^[A-Za-z][\w:-]*$/.test(name)) return [];
      const file = prop.declarations?.[0]?.getSourceFile().fileName ?? "";
      if (plain ? !html?.includes(name) && !set.has(name) : /@types\/react|\/typescript\/lib\//.test(file) && !set.has(name)) return [];
      if (prop.getJsDocTags(checker).some((d) => d.name === "deprecated") && !set.has(name)) return [];
      const kind = kindOf(ts, checker, checker.getTypeOfSymbolAtLocation(prop, found!));
      if (!kind && !set.has(name)) return [];
      const said = ts.displayPartsToString(prop.getDocumentationComment(checker)).replace(/\s+/g, " ").trim();
      const own = !/\/node_modules\//.test(file);
      const row: Row = { name, ...(kind ?? { kind: "code" }), ...(!plain && !(prop.flags & ts.SymbolFlags.Optional) && { required: true }), ...(said && !plain && { note: said.slice(0, 160) }) };
      const said1 = prop.getJsDocTags(checker).find((d) => d.name === "default" || d.name === "defaultValue");
      const standard = said1 && ts.displayPartsToString(said1.text).trim().replace(/^['"`]|['"`]$/g, "");
      const fits = standard && row.choices?.find((c) => String(c) === standard);
      if (fits !== undefined && fits !== "") row.default = fits;
      return [{ row, own, near: set.has(name) || row.required }];
    });
    // The project's own come whole, in their order. A library's can be hundreds: what's set and needed, then named choices.
    const order = (r: (typeof rows)[number]) => (r.near ? 0 : r.own ? 1 : r.row.kind === "choice" ? 2 : r.row.kind === "boolean" ? 3 : 4);
    if (plain) rows.sort((a, b) => (html ?? []).indexOf(a.row.name) - (html ?? []).indexOf(b.row.name));
    else if (rows.length > MOST || rows.some((r) => !r.own)) rows.sort((a, b) => order(a) - order(b));
    return rows.slice(0, MOST).map((r) => r.row);
  } catch {
    return null;
  }
}

/** The function a definition is, through memo() and forwardRef(). */
function functionOf(node: t.Node | null | undefined): t.Function | undefined {
  if (!node) return undefined;
  if (/^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node.type)) return node as t.Function;
  if (node.type === "ExportDefaultDeclaration" || node.type === "ExportNamedDeclaration") return functionOf(node.declaration);
  if (node.type === "VariableDeclaration") return functionOf(node.declarations[0]?.init);
  if (node.type === "CallExpression") return functionOf(node.arguments[0]);
  return undefined;
}

/** The members of a props type written in the same file: a literal, an interface, or an alias of one. */
export function membersOf(ast: t.File, type: t.Node | null | undefined): { holder: t.TSTypeLiteral | t.TSInterfaceBody; members: t.TSTypeElement[] } | undefined {
  if (!type) return undefined;
  if (type.type === "TSTypeAnnotation") return membersOf(ast, type.typeAnnotation);
  if (type.type === "TSTypeLiteral") return { holder: type, members: type.members };
  if (type.type === "TSIntersectionType") {
    for (const one of type.types) {
      const hit = membersOf(ast, one);
      if (hit) return hit;
    }
  }
  if (type.type !== "TSTypeReference" || type.typeName.type !== "Identifier" || type.typeParameters) return undefined;
  const { name } = type.typeName;
  for (const s of ast.program.body) {
    const d = s.type === "ExportNamedDeclaration" ? s.declaration : s;
    if (d?.type === "TSInterfaceDeclaration" && d.id.name === name) return { holder: d.body, members: d.body.body };
    if (d?.type === "TSTypeAliasDeclaration" && d.id.name === name) return membersOf(ast, d.typeAnnotation);
  }
  return undefined;
}

const fromAnnotation = (type: t.Node | null | undefined): Pick<Setting, "kind" | "choices"> | undefined => {
  if (type?.type === "TSStringKeyword") return { kind: "text" };
  if (type?.type === "TSNumberKeyword") return { kind: "number" };
  if (type?.type === "TSBooleanKeyword") return { kind: "boolean" };
  const all = type?.type === "TSUnionType" ? type.types : type ? [type] : [];
  const choices = all.map((x) => (x.type === "TSLiteralType" ? literalOf(x.literal) : undefined));
  if (choices.length && choices.every((c) => c !== undefined)) return { kind: "choice", choices: choices as SettingValue[] };
  return undefined;
};
const kindOfValue = (v: SettingValue): Setting["kind"] => (typeof v === "string" ? "text" : typeof v === "number" ? "number" : "boolean");
const keyName = (key: t.Node) => (key.type === "Identifier" ? key.name : key.type === "StringLiteral" ? key.value : undefined);

/** From the component's own code: what it takes apart from its props, with the defaults. */
function declared(root: string, to: string): Row[] {
  const [file, name] = to.split("#");
  const known = projectGraph(root).files.get(file);
  const def = known?.facts.defines.get(name);
  if (!known || !def) return [];
  let fn: t.Function | undefined;
  let ast: t.File;
  try {
    ast = parseCode(known.code, file);
    walk(ast, (n) => {
      if (!fn && n.start === def.start && n.end === def.end) fn = functionOf(n);
    });
    for (const s of ast.program.body) if (!fn && s.start! <= def.start && s.end! >= def.end) fn = functionOf(s);
  } catch {
    return [];
  }
  const first = fn?.params[0];
  const param = first?.type === "AssignmentPattern" ? first.left : first;
  if (!param || (param.type !== "ObjectPattern" && param.type !== "Identifier")) return [];
  const rows = new Map<string, Row>();
  for (const m of membersOf(ast, param.typeAnnotation)?.members ?? []) {
    if (m.type !== "TSPropertySignature") continue;
    const prop = keyName(m.key);
    const kind = fromAnnotation(m.typeAnnotation?.typeAnnotation);
    if (prop && kind && !NOT_ONE.test(prop)) rows.set(prop, { name: prop, ...kind, ...(!m.optional && { required: true }) });
  }
  if (param.type === "ObjectPattern")
    for (const p of param.properties) {
      const prop = p.type === "ObjectProperty" && !p.computed ? keyName(p.key) : undefined;
      if (!prop || NOT_ONE.test(prop)) continue;
      const standard = p.type === "ObjectProperty" && p.value.type === "AssignmentPattern" ? literalOf(p.value.right) : undefined;
      const row = rows.get(prop) ?? (standard === undefined ? { name: prop, kind: "text" as const } : { name: prop, kind: kindOfValue(standard) });
      rows.set(prop, { ...row, ...(standard !== undefined && { default: standard, required: undefined }) });
    }
  return [...rows.values()];
}

/** Every place in the project's code that uses the component a tag stands for. */
export function usesOfTag(root: string, file: string, tag: string): { to: string; edges: Edge[] } | undefined {
  const { edges, into } = projectGraph(root);
  const to = edges.find((e) => e.file === file && e.kind === "renders" && e.name === tag && e.to)?.to;
  return to ? { to, edges: (into.get(to) ?? []).filter((e) => e.kind === "renders") } : undefined;
}

/** The tag at a spot, and everything that can be set on it. */
export function readSettings(root: string, spot: Spot): { of: string; settings: Setting[]; places: number; options?: PartSettings["options"]; path: NodePath; tag: t.JSXOpeningElement } | { error: string } {
  let hit: ReturnType<typeof locate>;
  try {
    hit = locate(parseCode(spot.code, spot.file), spot);
  } catch {
    return { error: "That file doesn't parse right now. Fix it, then try again." };
  }
  if ("error" in hit) return hit;
  const tag = (hit.path.node as t.JSXElement).openingElement;
  const of = tagName(tag.name);
  const { line, column } = tag.loc!.start;
  const attributes = new Map(attributesOf(tag).map((a) => [attributeName(a), a]));
  const uses = /^[a-z]/.test(of) ? undefined : usesOfTag(root, spot.file, of);
  const own = uses && !uses.to.startsWith("pkg:") ? declared(root, uses.to) : [];
  let rows = typed(root, spot.code, { file: spot.file, line, column: column + 1 }, of, new Set(attributes.keys()));
  if (rows) rows = rows.map((r) => ({ ...r, default: own.find((o) => o.name === r.name)?.default ?? r.default }));
  else rows = own.length ? own : (HTML[of] ?? []).map((name) => ({ name, ...(HTML_KINDS[name] ?? { kind: "text" }) }));
  for (const [name, a] of attributes) {
    if (NOT_ONE.test(name) || rows.some((r) => r.name === name)) continue;
    const value = a.value ? literalOf(a.value) : true;
    if (value !== undefined) rows.push({ name, kind: kindOfValue(value) });
  }
  const spread = tag.attributes.some((a) => a.type === "JSXSpreadAttribute");
  const settings = rows.flatMap((row): Setting[] => {
    const a = attributes.get(row.name);
    const value = a ? (a.value ? literalOf(a.value) : true) : undefined;
    const clean = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as Row;
    if (a && value === undefined) return [{ ...clean, kind: "code", choices: undefined, code: spot.code.slice(a.value!.start!, a.value!.end!).replace(/^\{|\}$/g, "").replace(/\s+/g, " ").trim().slice(0, 80) }];
    if (row.kind === "code") return [];
    return [{ ...clean, ...(value !== undefined ? { value } : spread && { note: "May be set by what's passed on with {...} here." }) }];
  });
  return { of, settings, places: uses?.edges.length ?? 1, options: optionsIn(hit.path.node as t.JSXElement), path: hit.path, tag };
}

/** Why a value can't be given to a setting. */
export function refuses(settings: Setting[], name: string, value: SettingValue | null): string | undefined {
  const known = settings.find((s) => s.name === name);
  if (!known) return `There's no setting called ${name} there.`;
  if (known.kind === "code") return `${name} is worked out in code here, so change it there.`;
  if (value === null) return known.required ? `${name} is needed, so it can't be empty.` : undefined;
  if (typeof value === "number" && !Number.isFinite(value)) return `${name} has to be a number.`;
  if (known.kind === "choice" && !known.choices?.includes(value)) return `${name} can only be ${known.choices?.map((c) => JSON.stringify(c)).join(", ")}.`;
  if ((known.kind === "number" && typeof value !== "number") || (known.kind === "boolean" && typeof value !== "boolean") || !/^(?:string|number|boolean)$/.test(typeof value))
    return `${name} has to be ${known.kind === "number" ? "a number" : known.kind === "boolean" ? "on or off" : "text"}.`;
  return undefined;
}

export function changeSetting(root: string, spot: Spot, name: string, value: SettingValue | null): { code: string } | { error: string } {
  const now = readSettings(root, spot);
  if ("error" in now) return now;
  const why = refuses(now.settings, name, value);
  if (why) return { error: why };
  const edits = setAttribute(spot.code, now.tag, name, value);
  return "error" in edits ? edits : { code: insertAll(spot.code, edits) };
}

/** The same setting in every place that uses the component. Places that work it out in code keep doing so. */
export function settingEverywhere(
  root: string,
  spot: Spot,
  name: string,
  value: SettingValue | null,
): { of: string; places: number; skipped: number; files: { file: string; before: string; after: string }[] } | { error: string } {
  const now = readSettings(root, spot);
  if ("error" in now) return now;
  const why = refuses(now.settings, name, value);
  if (why) return { error: why };
  const uses = usesOfTag(root, spot.file, now.of);
  if (!uses) return { error: `Couldn't find where else ${now.of} is used.` };
  let places = 0;
  let skipped = 0;
  const files = [...new Set(uses.edges.map((e) => e.file))].flatMap((file) => {
    const before = projectGraph(root).files.get(file)!.code;
    const mine = uses.edges.filter((e) => e.file === file);
    const edits = new Map<number, ReturnType<typeof insertAll>>();
    const all: { at: number; text: string; drop?: number }[] = [];
    walk(parseCode(before, file), (n) => {
      if (n.type !== "JSXOpeningElement" || edits.has(n.start!)) return;
      const tag = tagName(n.name);
      if (!mine.some((e) => e.name === tag && e.line === n.loc!.start.line)) return;
      edits.set(n.start!, "");
      const change = setAttribute(before, n, name, value);
      if ("error" in change) return void skipped++;
      places++;
      all.push(...change);
    });
    const after = insertAll(before, all);
    return after === before ? [] : [{ file, before, after }];
  });
  return files.length ? { of: now.of, places, skipped, files } : { error: `It's like that everywhere already${skipped ? ", or worked out in code" : ""}.` };
}
