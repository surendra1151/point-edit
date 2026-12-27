import path from "node:path";
import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import type * as TS from "typescript";
import type { SettingValue } from "@point-edit/core";
import { fileOpener, parseCode, projectRequire, walk } from "../code/checks.js";
import { listAround } from "./lists.js";
import { attribute, attributeName, attributesOf, setAttribute, tagName, written } from "./literals.js";
import { importFor, list, locate, reads, type Spot } from "./move.js";
import { addImport, importLine, importPath, insertAll, removeImportIfUnused, type Insertion } from "./place.js";
import { membersOf } from "./settings.js";
import { indentAt, shift } from "./several.js";
import { inPlaceOf, leavesOf, nameLeaves, type Leaf } from "./template.js";

/**
 * Code that stands in one place made into something to use again: a list
 * from a part, a component from a part, a setting from a text. The code
 * itself stays as it was; only what differs is filled in from outside.
 */

type Done = { code: string } | { error: string };
type Hit = { path: NodePath; element: t.JSXElement };
const UNREADABLE = "That file doesn't parse right now. Fix it, then try again.";
const isJsx = (n: t.Node | null | undefined): n is t.JSXElement | t.JSXFragment => n?.type === "JSXElement" || n?.type === "JSXFragment";
const isTs = (file: string) => file.endsWith(".tsx");
const typeOf = (v: SettingValue) => typeof v;

function findAll(spots: Spot[]): { ast: t.File; hits: Hit[] } | { error: string } {
  let ast: t.File;
  try {
    ast = parseCode(spots[0].code, spots[0].file);
  } catch {
    return { error: UNREADABLE };
  }
  const hits: Hit[] = [];
  for (const spot of spots) {
    const hit = locate(ast, spot);
    if ("error" in hit) return hit;
    if (!hits.some((h) => h.path.node === hit.path.node)) hits.push({ path: hit.path, element: hit.path.node as t.JSXElement });
  }
  hits.sort((a, b) => a.element.start! - b.element.start!);
  for (const [i, h] of hits.entries()) if (hits[i + 1] && h.element.end! > hits[i + 1].element.start!) return { error: "One of them is inside another. Select parts that stand beside each other." };
  return { ast, hits };
}

/** The attribute at the start of a tag, taken out. */
const without = (element: t.JSXElement, name: string, code: string): Insertion[] => {
  const a = attributesOf(element.openingElement).find((x) => attributeName(x) === name);
  if (!a) return [];
  const from = a.start! - /\s*$/.exec(code.slice(0, a.start!))![0].length;
  return [{ at: from, text: "", drop: a.end! - from }];
};
const attributeCode = (element: t.JSXElement, name: string, code: string) => {
  const a = attributesOf(element.openingElement).find((x) => attributeName(x) === name);
  return a && code.slice(a.start!, a.end!);
};

/** Edits inside one element, as its new text. */
const edited = (code: string, element: t.JSXElement, edits: Insertion[]) =>
  insertAll(
    code.slice(element.start!, element.end!),
    edits.map((e) => ({ ...e, at: e.at - element.start! })),
  );

/** Which texts and values differ between parts that are otherwise the same. */
function compare(code: string, hits: Hit[]): { all: Leaf[][]; differ: number[] } | { error: string } {
  const own = hits.map((h) => leavesOf(code, h.element));
  // A key is each one's own.
  const strip = (h: Hit, rest: string) => rest.replace(attributeCode(h.element, "key", code)?.replace(/\s+/g, " ") ?? "\0key", "").replace(/\s+/g, " ").replace(/\s+(?=\/?>)/g, "");
  if (own.some((o, i) => strip(hits[i], o.rest) !== strip(hits[0], own[0].rest) || o.leaves.length !== own[0].leaves.length))
    return { error: "They differ in more than their texts and values, so one can't stand for all of them. Pick parts that are built the same way." };
  const differ = own[0].leaves.flatMap((_, i) => (own.some((o) => o.leaves[i].value !== own[0].leaves[i].value) ? [i] : []));
  if (differ.some((i) => new Set(own.map((o) => typeof o.leaves[i].value)).size > 1)) return { error: "A value is text in one of them and a number in another, so one can't stand for all of them." };
  return { all: own.map((o) => o.leaves), differ };
}

const plural = (word: string) => (/(?:s|x|ch|sh)$/.test(word) ? `${word}es` : /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`);
const lowerFirst = (s: string) => s[0].toLowerCase() + s.slice(1);
const free = (name: string, code: string) => {
  let out = name;
  for (let i = 2; new RegExp(`(?<![\\w$])${out.replace(/\$/g, "\\$")}(?![\\w$])`).test(code); i++) out = `${name}${i}`;
  return out;
};
const hasRef = (element: t.JSXElement) => {
  let ref = false;
  walk(element, (n) => {
    if (n.type === "JSXAttribute" && attributeName(n) === "ref") ref = true;
  });
  return ref;
};

const MOST_ITEMS = 50;

/** One part shown several times, or several alike, as a list with its data beside the component. */
export function repeatParts(spots: Spot[], count = 3): Done {
  const found = findAll(spots);
  if ("error" in found) return found;
  const { ast, hits } = found;
  const { code, file } = spots[0];
  const [first] = hits;
  const parent = first.path.parent;
  if (hits.some((h) => listAround(h.path) && !isJsx(h.path.parent))) return { error: "It's one of a list already. Duplicate it to add an item." };
  if (!isJsx(parent) && !first.path.parentPath?.isLogicalExpression() && !first.path.parentPath?.isConditionalExpression())
    return { error: "It's the outer element of its component. Repeat what's inside it, or the component where it's used." };
  if (hits.some((h) => hasRef(h.element))) return { error: "Code holds on to this one element (a ref), so there can't be more of it. Change it in the code." };
  if (hits.length > 1) {
    if (hits.some((h) => h.path.parent !== parent) || !isJsx(parent)) return { error: "Only parts that sit side by side can become one list." };
    const at = (h: Hit) => parent.children.indexOf(h.element);
    const between = parent.children.slice(at(hits[0]), at(hits.at(-1)!) + 1).filter((c) => !hits.some((h) => h.element === c));
    if (between.some((c) => c.type !== "JSXText" || c.value.trim())) return { error: "There's something else between them. Select parts that follow each other." };
  }
  const same = compare(code, hits);
  if ("error" in same) return same;
  const [leaves] = same.all;
  // Of one part, what it says becomes data; of several, what differs does.
  const picked = hits.length > 1 ? same.differ : leaves.flatMap((l, i) => (l.content || l.id ? [i] : []));
  const names = nameLeaves(picked.map((i) => leaves[i]), new Set(["id"]));
  const tag = tagName(first.element.openingElement.name);
  const layer = attributesOf(first.element.openingElement).find((a) => attributeName(a) === "data-layer")?.value;
  const called = layer?.type === "StringLiteral" ? layer.value.replace(/[^\w ]/g, "").trim().replace(/\s+(\w)/g, (_, c: string) => c.toUpperCase()) : /^[A-Z]\w*$/.test(tag) ? tag : "";
  const one = /^[A-Za-z]/.test(called) ? lowerFirst(called) : "item";
  const item = free(one, code);
  const data = free(plural(one), code);
  const total = hits.length > 1 ? hits.length : Math.min(MOST_ITEMS, Math.max(1, Math.round(Number(count)) || 3));
  const like = /from '/.test(code) ? "'" : "";
  const rows = Array.from({ length: total }, (_, n) => {
    const own = same.all[hits.length > 1 ? n : 0];
    const values = picked.map((leaf, i) => {
      const { value, id } = own[leaf];
      return `${names[i]}: ${written(id && n && hits.length === 1 ? `${value}-${n + 1}` : value, like)}`;
    });
    return `  { ${[`id: ${n + 1}`, ...values].join(", ")} },`;
  });

  const edits = [
    ...without(first.element, "key", code),
    { at: (first.element.openingElement.typeArguments ?? first.element.openingElement.typeParameters)?.end ?? first.element.openingElement.name.end!, text: ` key={${item}.id}` },
    ...picked.map((leaf, i) => ({ at: leaves[leaf].start, text: inPlaceOf(leaves[leaf], `${item}.${names[i]}`), drop: leaves[leaf].end - leaves[leaf].start })),
  ];
  const { start } = first.element as { start: number };
  const end = hits.at(-1)!.element.end!;
  const body = edited(code, first.element, edits);
  const draft = code.slice(0, start) + body + code.slice(end);
  const indent = indentAt(code, start);
  const deeper = shift(draft, file, start, start + body.length, (line) => `  ${line}`);
  const map = `${data}.map((${item}) => (\n${indent}  ${deeper}\n${indent}))`;
  const shown = isJsx(parent) ? `{${map}}` : map;
  const top = ast.program.body.find((s) => s.start! <= start && s.end! >= end)!;
  const above = (top.leadingComments ?? []).filter((c) => c.start! > (ast.program.body[ast.program.body.indexOf(top) - 1]?.end ?? -1) && c.loc!.end.line >= top.loc!.start.line - 1)[0];
  const place = above?.start ?? top.start!;
  return { code: `${code.slice(0, place)}const ${data} = [\n${rows.join("\n")}\n];\n\n${code.slice(place, start)}${shown}${code.slice(end)}` };
}

// ── A component of its own ───────────────────────────────────────────────────

type Named = { name: string; from: string | "here" | null };
/** The types of some names, as text, and what those texts need imported. */
function typesAt(root: string, file: string, code: string, wanted: { name: string; at: number }[]): Map<string, { text: string; names: Named[] }> | null {
  try {
    const ts = projectRequire(root)("typescript") as typeof TS;
    if (typeof ts.createProgram !== "function") return null;
    const absolute = path.resolve(root, file);
    const { program, source } = fileOpener(ts, absolute).open(code);
    if (!source) return null;
    const checker = program.getTypeChecker();
    const tokenAt = (at: number): TS.Node | undefined => {
      let hit: TS.Node | undefined;
      const find = (node: TS.Node): void => {
        if (node.getStart(source) > at || node.end <= at) return;
        hit = node;
        ts.forEachChild(node, find);
      };
      find(source);
      return hit;
    };
    const out = new Map<string, { text: string; names: Named[] }>();
    for (const { name, at } of wanted) {
      const node = tokenAt(at);
      if (!node) return null;
      let type = checker.getTypeAtLocation(node);
      // `const size = "lg"` is text to whoever gets it.
      if (type.isLiteral()) type = checker.getBaseTypeOfLiteralType(type);
      const text = checker.typeToString(type, node, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope);
      const symbols = new Map<string, TS.Symbol>();
      const seen = new Set<TS.Type>();
      const collect = (one: TS.Type, depth: number): void => {
        if (seen.has(one) || depth > 6) return;
        seen.add(one);
        if (one.aliasSymbol) symbols.set(one.aliasSymbol.name, one.aliasSymbol);
        one.aliasTypeArguments?.forEach((x) => collect(x, depth + 1));
        if (one.symbol && !/^__/.test(one.symbol.name)) symbols.set(one.symbol.name, one.symbol);
        if (one.isUnionOrIntersection()) one.types.forEach((x) => collect(x, depth + 1));
        const reference = one as TS.TypeReference;
        if (reference.target) checker.getTypeArguments(reference).forEach((x) => collect(x, depth + 1));
        for (const s of one.getCallSignatures()) {
          s.parameters.forEach((p) => collect(checker.getTypeOfSymbolAtLocation(p, node), depth + 1));
          collect(s.getReturnType(), depth + 1);
        }
        if (one.symbol?.name === "__type") for (const p of one.getProperties()) collect(checker.getTypeOfSymbolAtLocation(p, node), depth + 1);
      };
      collect(type, 0);
      const said = new Set(text.replace(/"(?:[^"\\]|\\.)*"/g, "").match(/(?<![\w$.])[A-Z][\w$]*/g) ?? []);
      const names = [...said].flatMap((n): Named[] => {
        const from = symbols.get(n)?.declarations?.[0]?.getSourceFile().fileName;
        if (!from || /\/typescript\/lib\//.test(from)) return [];
        if (/\/@types\/react\//.test(from)) return [{ name: n, from: "react" }];
        const pkg = /.*\/node_modules\/(?:@types\/)?((?:@[^/]+\/)?[^/]+)\//.exec(from)?.[1];
        if (pkg) return [{ name: n, from: pkg }];
        if (path.normalize(from) === absolute) return [{ name: n, from: "here" }];
        return [{ name: n, from: path.relative(root, from).split(path.sep).join("/") }];
      });
      out.set(name, { text, names });
    }
    return out;
  } catch {
    return null;
  }
}

/** Something outside JSX and functions that can't come along. */
function stuck(p: NodePath): string | undefined {
  let why: string | undefined;
  p.traverse({
    ThisExpression: () => void (why ??= "It uses this, which only its class has."),
    AwaitExpression: (x) => void (!within(x, p) && (why ??= "It waits for something (await), so it can't move on its own.")),
    AssignmentExpression: (x) => check(x.get("left") as NodePath),
    UpdateExpression: (x) => check(x.get("argument") as NodePath),
  });
  function check(target: NodePath) {
    if (!target.isIdentifier()) return;
    const binding = target.scope.getBinding(target.node.name);
    if (binding && !binding.path.findParent((up) => up === p)) why ??= `It changes ${target.node.name}, which belongs to the component it's in.`;
  }
  return why;
}
const within = (x: NodePath, top: NodePath) => {
  const fn = x.getFunctionParent();
  return Boolean(fn && fn.findParent((up) => up === top));
};

export type Extracted = { error: string } | { file: string; created: string; code: string; props: string[]; places: number };

/** Moves parts that are alike to a component `name` in `to`, and uses it in their place. */
export function extractComponent(root: string, spots: Spot[], name: string, to: string): Extracted {
  const found = findAll(spots);
  if ("error" in found) return found;
  const { ast, hits } = found;
  const { file } = spots[0];
  let { code } = spots[0];
  const [first] = hits;
  const { element, path: at } = first;
  const typed = isTs(to);
  for (const h of hits) {
    if (/^[A-Z]\w*$/.test(tagName(h.element.openingElement.name)) && !h.element.children.some((c) => c.type !== "JSXText" || c.value.trim())) return { error: `It's ${tagName(h.element.openingElement.name)}, a component already.` };
    if (!isJsx(h.path.parent) && !listAround(h.path) && !h.path.parentPath?.isLogicalExpression() && !h.path.parentPath?.isConditionalExpression() && !h.path.findParent((p) => p.isJSXAttribute()))
      return { error: "It's the outer element of its component, so it's all of a component already. Pick a part inside it." };
    const why = stuck(h.path);
    if (why) return { error: why };
  }
  const same = compare(code, hits);
  if ("error" in same) return same;

  // What it reads from around it: imports come along, the rest is passed in.
  const imports: { name: string; line: string }[] = [];
  const locals: string[] = [];
  const needed = reads(at, false);
  const key = attributesOf(element.openingElement).find((a) => attributeName(a) === "key");
  /** Where each is first read. The part's own key stays with the use, so what only that reads does too. */
  const offsets = new Map<string, number>();
  at.traverse({
    ReferencedIdentifier(p: NodePath<t.Identifier | t.JSXIdentifier>) {
      if (key && p.node.start! >= key.start! && p.node.end! <= key.end!) return;
      if (!offsets.has(p.node.name)) offsets.set(p.node.name, p.node.start!);
    },
  });
  for (const [n, binding] of needed) {
    if (!binding || !offsets.has(n)) continue;
    const line = importFor(binding, n, file, to);
    if (line) imports.push({ name: n, line });
    else if (/^[A-Z]/.test(n) && usedAsTag(element, n)) return { error: `It uses ${n}, which only exists in ${path.posix.basename(file)}. Give ${n} a file of its own first.` };
    else if (/^(?:key|ref|children)$/.test(n)) return { error: `It uses something called ${n}, which React keeps for itself. Rename it in the code first.` };
    else locals.push(n);
  }

  const types = typed && locals.length ? typesAt(root, file, code, locals.map((n) => ({ name: n, at: offsets.get(n)! }))) : null;
  if (typed && locals.length && !types) return { error: `It uses ${list(locals)} from around it, and this project's TypeScript can't say what ${locals.length > 1 ? "those are" : "that is"} here. Make it in the code, or ask the AI.` };

  const { differ, all } = same;
  const [leaves] = all;
  const names = nameLeaves(differ.map((i) => leaves[i]), new Set([...needed.keys(), ...locals]));
  const body = edited(code, element, [
    ...without(element, "key", code),
    ...differ.map((leaf, i) => ({ at: leaves[leaf].start, text: inPlaceOf(leaves[leaf], names[i]), drop: leaves[leaf].end - leaves[leaf].start })),
  ]);
  const old = indentAt(code, element.start!);
  const moved = shift(code.slice(0, element.start!) + body + code.slice(element.end!), file, element.start!, element.start! + body.length, (line) => (line.startsWith(old) ? `    ${line.slice(old.length)}` : `    ${line.trimStart()}`));

  // Types that are written in the part itself, or that its values have.
  const typeNames = new Map<string, string>();
  const exportHere = new Set<string>();
  const asked: Named[] = [...(types?.values() ?? [])].flatMap((x) => x.names);
  at.traverse({
    TSTypeReference(p) {
      const n = p.node.typeName;
      if (n.type !== "Identifier" || asked.some((a) => a.name === n.name)) return;
      const binding = p.scope.getBinding(n.name);
      if (binding?.path.parent.type === "ImportDeclaration") {
        const line = importFor(binding.path, n.name, file, to);
        if (line) typeNames.set(n.name, line.replace(/^import /, "import type "));
      } else if (ast.program.body.some((s) => declares(s, n.name))) asked.push({ name: n.name, from: "here" });
    },
  });
  for (const { name: n, from } of asked) {
    if (imports.some((i) => i.name === n) || typeNames.has(n)) continue;
    if (from === "here") {
      const own = ast.program.body.find((s) => declares(s, n));
      const brought = ast.program.body.some((s) => s.type === "ImportDeclaration" && s.specifiers.some((x) => x.local.name === n));
      if (!own && !brought) return { error: `It uses the type ${n}, which only exists inside the component. Move the type to the top of ${path.posix.basename(file)} first.` };
      if (own && own.type !== "ExportNamedDeclaration") exportHere.add(n);
      typeNames.set(n, `import type { ${n} } from "${importPath(to, file)}";`);
    } else if (from) typeNames.set(n, `import type { ${n} } from "${/\.[cm]?[jt]sx?$/.test(from) ? importPath(to, from).replace(/\.d$/, "") : from}";`);
  }

  const props = [...names.map((n, i) => ({ name: n, type: typeOf(leaves[differ[i]].value) as string })), ...locals.map((n) => ({ name: n, type: types?.get(n)?.text ?? "unknown" }))];
  const oneLine = `{ ${props.map((p) => p.name).join(", ")} }`;
  const taken = oneLine.length > 70 ? `{\n${props.map((p) => `  ${p.name},`).join("\n")}\n}` : oneLine;
  const params = props.length ? (typed ? `${taken}: ${name}Props` : taken) : "";
  const propsType = typed && props.length ? `type ${name}Props = {\n${props.map((p) => `  ${p.name}: ${p.type};`).join("\n")}\n};\n\n` : "";
  const client = ast.program.directives.some((d) => d.value.value === "use client") ? '"use client";\n\n' : "";
  let head = "";
  for (const { name: n, line } of [...imports, ...[...typeNames].map(([k, line]) => ({ name: k, line }))]) {
    const added = head ? addImport(head, to, n, line) : { code: `${line}\n` };
    if ("error" in added) return added;
    head = added.code;
  }
  const created = `${client}${head}${head ? "\n" : ""}${propsType}export default function ${name}(${params}) {\n  return (\n    ${moved}\n  );\n}\n`;

  const uses = hits.map((h, n): Insertion => {
    const key = attributeCode(h.element, "key", code);
    const values = differ.map((leaf, i) => attribute(names[i], all[n][leaf].value));
    const passed = locals.map((l) => `${l}={${l}}`);
    const list = [key, ...values, ...passed].filter(Boolean) as string[];
    const line = `<${name}${list.map((a) => ` ${a}`).join("")} />`;
    const own = indentAt(code, h.element.start!);
    const text = line.length + own.length > 110 ? `<${name}\n${list.map((a) => `${own}  ${a}\n`).join("")}${own}/>` : line;
    return { at: h.element.start!, text, drop: h.element.end! - h.element.start! };
  });
  const shared = [...exportHere].map((n): Insertion => ({ at: ast.program.body.find((s) => declares(s, n))!.start!, text: "export " }));
  code = insertAll(code, [...uses, ...shared]);
  const added = addImport(code, file, name, importLine(name, "default", importPath(file, to)));
  if ("error" in added) return added;
  code = added.code;
  for (const n of [...imports.map((i) => i.name), ...typeNames.keys()]) code = removeImportIfUnused(code, file, n);
  return { file: to, created, code, props: props.map((p) => p.name), places: hits.length };
}

const declares = (s: t.Statement, name: string): boolean => {
  const d = s.type === "ExportNamedDeclaration" ? s.declaration : s;
  return (d?.type === "TSInterfaceDeclaration" || d?.type === "TSTypeAliasDeclaration" || d?.type === "TSEnumDeclaration") && d.id.name === name;
};
function usedAsTag(element: t.JSXElement, name: string): boolean {
  let used = false;
  walk(element, (n) => {
    if (n.type === "JSXOpeningElement" && tagName(n.name).split(".")[0] === name) used = true;
  });
  return used;
}

// ── A text of its own in one place ───────────────────────────────────────────

/**
 * Text written in a component shows wherever it's used. For one place to say
 * something else it becomes a setting: what it said stays for the others.
 */
export function textAsSetting(component: Spot, use: Spot, from: string, to: string): { name: string; files: { file: string; after: string }[] } | { error: string } {
  const found = findAll([component]);
  if ("error" in found) return found;
  const { ast, hits } = found;
  const { code, file } = component;
  const [{ element, path: at }] = hits;
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  const leaf = leavesOf(code, element).leaves.filter((l) => l.content && typeof l.value === "string" && squash(l.value) === squash(from));
  if (leaf.length !== 1) return { error: leaf.length ? "It says that more than once, so it isn't clear which one this is. Change it in the code." : "This text isn't written in the component, so change it where it's set." };

  let fn: NodePath | undefined;
  for (let up: NodePath | null = at; up; up = up.parentPath) if (up.isFunction()) fn = up;
  if (!fn?.isFunction()) return { error: "Couldn't find the component's props in the code." };
  const node = fn.node;
  const first = node.params[0];
  const param = first?.type === "AssignmentPattern" ? first.left : first;
  if (param && param.type !== "ObjectPattern" && param.type !== "Identifier") return { error: "Couldn't read the component's props in the code." };
  const annotation = param?.typeAnnotation?.type === "TSTypeAnnotation" ? param.typeAnnotation : undefined;
  const type = membersOf(ast, annotation);
  const taken = new Set<string>();
  const keyOf = (k: t.Node) => (k.type === "Identifier" ? k.name : k.type === "StringLiteral" ? k.value : "");
  for (const m of type?.members ?? []) if (m.type === "TSPropertySignature") taken.add(keyOf(m.key));
  if (param?.type === "ObjectPattern") for (const p of param.properties) if (p.type === "ObjectProperty") taken.add(keyOf(p.key));
  const bound = nameLeaves(leaf, taken)[0];
  let name = bound;
  for (let i = 2; at.scope.hasBinding(name) || taken.has(name); i++) name = `${bound}${i}`;

  const old = written(leaf[0].value, /from '/.test(code) ? "'" : "");
  const edits: Insertion[] = [];
  const ts = isTs(file);
  let expression = name;
  if (!param) {
    const open = code.indexOf("(", (node.typeParameters?.end ?? (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" ? node.id?.end : undefined) ?? node.start)!);
    edits.push({ at: open + 1, text: `{ ${name} = ${old} }${ts ? `: { ${name}?: string }` : ""}` });
  } else {
    if (param.type === "Identifier") expression = `${param.name}.${name} ?? ${old}`;
    else {
      const rest = param.properties.at(-1);
      if (rest?.type === "RestElement") edits.push({ at: rest.start!, text: `${name} = ${old}, ` });
      else if (rest) edits.push({ at: rest.end!, text: `,${/\n[ \t]*$/.exec(code.slice(0, rest.start!))?.[0] ?? " "}${name} = ${old}` });
      else edits.push({ at: param.start! + 1, text: ` ${name} = ${old} ` });
    }
    if (ts && annotation) {
      const last = type?.members.at(-1);
      if (last) {
        const line = /\n[ \t]*$/.exec(code.slice(0, last.start!))?.[0];
        const ends = /[;,]$/.test(code.slice(last.start!, last.end!));
        edits.push({ at: last.end!, text: line ? `${ends ? "" : ";"}${line}${name}?: string;` : `${ends ? "" : ";"} ${name}?: string` });
      } else if (type) edits.push({ at: type.holder.start! + 1, text: ` ${name}?: string ` });
      else edits.push({ at: annotation.typeAnnotation.end!, text: ` & { ${name}?: string }` });
    }
  }
  edits.push({ at: leaf[0].start, text: inPlaceOf(leaf[0], expression), drop: leaf[0].end - leaf[0].start });

  const parent = findAll([use]);
  if ("error" in parent) return parent;
  const given = setAttribute(use.code, parent.hits[0].element.openingElement, name, to);
  if ("error" in given) return given;
  if (use.file === file) return { name, files: [{ file, after: insertAll(code, [...edits, ...given]) }] };
  return { name, files: [{ file, after: insertAll(code, edits) }, { file: use.file, after: insertAll(use.code, given) }] };
}
