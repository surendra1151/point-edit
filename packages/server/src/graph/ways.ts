import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import { parseCode, walk } from "../code/checks.js";
import { usesNextApp } from "../code/context.js";
import { perFile, projectGraph, type NodeId, type ProjectGraph } from "./graph.js";

/**
 * How a project gets at its data and state, and which pages it has: the hooks
 * and stores its files share, the functions that make its requests, and its
 * routes. All of it as the project's own code shows it, so it's the same for
 * any library behind it.
 */

type Fn = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;
const isFn = (n: t.Node | null | undefined): n is Fn => !!n && /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(n.type);
const keyOf = (n: t.Node) => (n.type === "Identifier" ? n.name : n.type === "StringLiteral" ? n.value : "");
const textOf = (n: t.Node | null | undefined) => (n?.type === "StringLiteral" ? n.value : undefined);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const REQUEST = /^(?:fetch|XMLHttpRequest|WebSocket|EventSource)$/;

/** One call of a hook: what is taken from it, and the statement as written. */
type Use = { name: string; fields: string[]; text: string };
/** What the code of a hook or function says about itself. */
type Maker = { params: string; members: Map<string, string>; context: boolean; requests: boolean };

const usesIn = perFile(({ file, code }): Use[] => {
  if (!/\buse[A-Z]/.test(code)) return [];
  const uses: Use[] = [];
  const held = new Map<string, Use>();
  const ast = parseCode(code, file);
  walk(ast, (node, up) => {
    if (node.type !== "CallExpression" || node.callee.type !== "Identifier" || !/^use[A-Z\d]/.test(node.callee.name)) return;
    const use: Use = { name: node.callee.name, fields: [], text: "" };
    const parent = up.at(-1);
    if (parent?.type === "VariableDeclarator") {
      const statement = up.at(-2)!;
      use.text = oneLine(code.slice(statement.start!, statement.end!));
      if (parent.id.type === "ObjectPattern") use.fields.push(...parent.id.properties.flatMap((p) => (p.type === "ObjectProperty" ? [keyOf(p.key)] : [])));
      if (parent.id.type === "Identifier" && !node.arguments.length) held.set(parent.id.name, use);
    }
    if (parent?.type === "MemberExpression" && parent.object === node && !parent.computed) use.fields.push(keyOf(parent.property));
    // `useStore((s) => s.notes)`, also inside a helper around the selector.
    walk(node.arguments, (n) => {
      if (!isFn(n) || n.params[0]?.type !== "Identifier" || use.fields.length) return;
      const from = n.params[0].name;
      walk(n.body, (m) => {
        if (m.type === "MemberExpression" && m.object.type === "Identifier" && m.object.name === from && !m.computed) use.fields.push(keyOf(m.property));
      });
    });
    uses.push(use);
  });
  // `const auth = useAuth()`, then `auth.user`.
  if (held.size) walk(ast, (n) => {
    if (n.type === "MemberExpression" && n.object.type === "Identifier" && !n.computed) held.get(n.object.name)?.fields.push(keyOf(n.property));
  });
  for (const u of uses) u.fields = [...new Set(u.fields.filter(Boolean))];
  return uses;
});

const makersIn = perFile(({ file, code, facts }): Map<string, Maker> => {
  const out = new Map<string, Maker>();
  if (![...facts.defines.values()].some((d) => d.kind === "hook") && !/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b/.test(code)) return out;
  const types = new Map<string, Map<string, string>>();
  const values = new Map<string, t.Node>();
  const membersOf = (list: t.TSTypeElement[]) => new Map(list.flatMap((m): [string, string][] => {
    if ((m.type !== "TSPropertySignature" && m.type !== "TSMethodSignature") || !keyOf(m.key)) return [];
    return [[keyOf(m.key), oneLine(code.slice(m.start!, m.end!)).replace(/[;,]$/, "")]];
  }));
  for (const s of parseCode(code, file).program.body) {
    const d = (s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration") && s.declaration ? s.declaration : s;
    if (d.type === "TSInterfaceDeclaration") types.set(d.id.name, membersOf(d.body.body));
    if (d.type === "TSTypeAliasDeclaration" && d.typeAnnotation.type === "TSTypeLiteral") types.set(d.id.name, membersOf(d.typeAnnotation.members));
    if (d.type === "FunctionDeclaration" && d.id) values.set(d.id.name, d);
    if (d.type === "VariableDeclaration") for (const v of d.declarations) if (v.id.type === "Identifier" && v.init) values.set(v.id.name, v.init);
  }
  /** The members of the types named in a type. */
  const named = (node: t.Node | null | undefined, into: Map<string, string>) => node && walk(node, (n, up) => {
    // Written out in place: `(): { user: User }`.
    if (n.type === "TSTypeLiteral" && !up.some((u) => u.type === "TSTypeLiteral")) for (const [k, v] of membersOf(n.members)) into.set(k, v);
    if (n.type === "TSTypeReference" && n.typeName.type === "Identifier") for (const [k, v] of types.get(n.typeName.name) ?? []) into.set(k, v);
  });
  for (const [name, value] of values) {
    const members = new Map<string, string>();
    let context = false;
    let requests = false;
    walk(value, (n) => {
      if (n.type !== "CallExpression" && n.type !== "NewExpression") return;
      const called = n.callee.type === "Identifier" ? n.callee.name : n.callee.type === "MemberExpression" ? keyOf(n.callee.property) : "";
      if (REQUEST.test(called)) requests = true;
      if (called === "useContext" || called === "use") {
        context = true;
        const given = n.arguments[0]?.type === "Identifier" ? values.get(n.arguments[0].name) : undefined;
        if (given?.type === "CallExpression") named(given.typeParameters, members);
      }
    });
    if (isFn(value)) {
      named(value.returnType, members);
      const last = value.body.type === "BlockStatement" ? value.body.body.find((s) => s.type === "ReturnStatement") : undefined;
      const given = last?.type === "ReturnStatement" ? last.argument : value.body;
      if (!members.size && given?.type === "ObjectExpression") {
        // `const [user, setUser] = useState<User>()` says what `user` is.
        const kinds = new Map<string, string>();
        walk(value.body, (n) => {
          if (n.type !== "VariableDeclarator" || n.id.type !== "ArrayPattern" || n.id.elements[0]?.type !== "Identifier" || n.init?.type !== "CallExpression") return;
          const type = n.init.typeParameters?.type === "TSTypeParameterInstantiation" ? n.init.typeParameters.params[0] : undefined;
          if (type) kinds.set(n.id.elements[0].name, oneLine(code.slice(type.start!, type.end!)));
        });
        for (const p of given.properties) {
          if (p.type === "SpreadElement" || !keyOf(p.key)) continue;
          const type = p.type === "ObjectProperty" && p.value.type === "Identifier" ? kinds.get(p.value.name) : undefined;
          members.set(keyOf(p.key), type ? `${keyOf(p.key)}: ${type}` : keyOf(p.key));
        }
      }
    } else {
      // `create<State>()(…)`: the state is named where it's called.
      for (let at: t.Node = value; at.type === "CallExpression"; at = at.callee) named(at.typeParameters, members);
    }
    const params = isFn(value) ? value.params.map((p) => oneLine(code.slice(p.start!, p.end!))).join(", ") : "";
    out.set(name, { params, members, context, requests });
  }
  return out;
});

/** The types a file writes out, as written. */
const typesIn = perFile(({ file, code }): Map<string, string> => {
  const out = new Map<string, string>();
  if (!/\b(?:interface|type)\s+[A-Z]/.test(code)) return out;
  for (const s of parseCode(code, file).program.body) {
    const d = s.type === "ExportNamedDeclaration" && s.declaration ? s.declaration : s;
    const body = d.type === "TSInterfaceDeclaration" ? d.body : d.type === "TSTypeAliasDeclaration" ? d.typeAnnotation : undefined;
    if (body) out.set((d as t.TSInterfaceDeclaration).id.name, oneLine(code.slice(body.start!, body.end!).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
  }
  return out;
});

const keptTypes = new WeakMap<ProjectGraph, Map<string, Map<string, string>>>();
/** What a type of the project holds: the file's own, else the only one of that name. */
export function typeText(root: string, name: string, file: string): string | undefined {
  const graph = projectGraph(root);
  let all = keptTypes.get(graph);
  if (!all) {
    all = new Map<string, Map<string, string>>();
    for (const source of graph.files.values()) {
      try {
        for (const [n, text] of typesIn(source)) all.set(n, (all.get(n) ?? new Map<string, string>()).set(source.file, text));
      } catch { /* a file being edited may be incomplete */ }
    }
    keptTypes.set(graph, all);
  }
  const found = all.get(name);
  return found?.get(file) ?? (found?.size === 1 ? [...found.values()][0] : undefined);
}

/** A hook, store or request function files of the project share. */
export type Shared = {
  id: NodeId;
  name: string;
  file: string;
  /** How it's exported. */
  as: { name: string; kind: "default" | "named" };
  kind: "hook" | "request";
  /** Files that use it. */
  files: number;
  params: string;
  /** What it gives, the most used first, with the type where the file says it. */
  fields: { name: string; text: string; uses: number }[];
  examples: string[];
  /** Works on its own: no provider around it, no requests, nothing of a package that could need either. */
  alone: boolean;
};

const kept = new WeakMap<ProjectGraph, Shared[]>();

/** What the project's files share to get at data and state, the most used first. */
export function sharedWays(root: string): Shared[] {
  const graph = projectGraph(root);
  const before = kept.get(graph);
  if (before) return before;
  const safely = <T>(read: () => T, none: T) => {
    try { return read(); } catch { return none; }
  };
  const used = new Map<NodeId, { files: Set<string>; uses: Use[] }>();
  const leads = new Map<string, Map<string, NodeId>>();
  for (const e of graph.edges) if (e.kind === "uses" && e.to) leads.set(e.file, (leads.get(e.file) ?? new Map<string, NodeId>()).set(e.name, e.to));
  for (const source of graph.files.values()) {
    const to = leads.get(source.file);
    if (!to) continue;
    for (const use of safely(() => usesIn(source), [])) {
      const id = to.get(use.name);
      if (!id || id.startsWith("pkg:") || id.startsWith(`${source.file}#`)) continue;
      const all = used.get(id) ?? { files: new Set(), uses: [] };
      all.files.add(source.file);
      all.uses.push(use);
      used.set(id, all);
    }
  }
  const alone = (id: NodeId, seen = new Set<NodeId>()): boolean => {
    if (seen.has(id)) return true;
    seen.add(id);
    const [file, name] = id.split("#");
    const source = graph.files.get(file);
    const maker = source && safely(() => makersIn(source), new Map<string, Maker>()).get(name);
    if (!maker || maker.context || maker.requests) return false;
    return (graph.out.get(id) ?? []).every((e) => e.kind !== "uses" || (e.to && (e.to.startsWith("pkg:react#") || (!e.to.startsWith("pkg:") && alone(e.to, seen)))));
  };
  const exportOf = (file: string, name: string): Shared["as"] | undefined => {
    const [as] = [...graph.files.get(file)!.facts.exports].find(([, e]) => "local" in e && e.local === name) ?? [];
    return as ? { name: as === "default" ? name : as, kind: as === "default" ? "default" : "named" } : undefined;
  };
  const out: Shared[] = [];
  for (const [id, { files, uses }] of used) {
    const [file, name] = id.split("#");
    const source = graph.files.get(file);
    const as = source && exportOf(file, name);
    if (!as || files.size < 2) continue;
    const maker = safely(() => makersIn(source), new Map<string, Maker>()).get(name);
    const count = new Map<string, number>([...(maker?.members.keys() ?? [])].map((k) => [k, 0]));
    for (const f of uses.flatMap((u) => u.fields)) count.set(f, (count.get(f) ?? 0) + 1);
    out.push({
      id, name, file, as, kind: "hook", files: files.size, params: maker?.params ?? "", alone: alone(id),
      fields: [...count].map(([f, n]) => ({ name: f, text: maker?.members.get(f) ?? f, uses: n })).sort((a, b) => b.uses - a.uses),
      examples: [...new Set(uses.map((u) => u.text).filter((x) => x && x.length <= 180))].sort((a, b) => a.length - b.length),
    });
  }
  // Functions that make requests, for projects that load without a hook.
  for (const source of graph.files.values()) {
    for (const [name, maker] of safely(() => makersIn(source), new Map<string, Maker>())) {
      if (!maker.requests || /^(?:use[A-Z\d]|[A-Z])/.test(name)) continue;
      const as = exportOf(source.file, name);
      const files = as && [...graph.imports].filter(([, list]) => list.some((i) => i.to === source.file && (i.name === as.name || (as.kind === "default" && i.name === "default")))).length;
      if (as && files) out.push({ id: `${source.file}#${name}`, name, file: source.file, as, kind: "request", files, params: maker.params, fields: [], examples: [], alone: false });
    }
  }
  out.sort((a, b) => b.files - a.files || (a.id < b.id ? -1 : 1));
  kept.set(graph, out);
  return out;
}

// ── Pages ────────────────────────────────────────────────────────────────────

type Link = { to: string; line: number; tag: string; prop: string; text: string };
const GOES = /^(?:navigate|redirect)$/;
/** `router.push("/a")`, not `text.replace("/a", "")`. */
const goes = (callee: t.Node) =>
  callee.type === "Identifier" ? GOES.test(callee.name)
  : callee.type === "MemberExpression" && /^(?:navigate|push|replace)$/.test(keyOf(callee.property)) && /rout|hist|navig/i.test(keyOf(callee.object));

/** Links to the app's own addresses, written out in full. */
export function linksIn(ast: t.File, code: string): Link[] {
  const out: Link[] = [];
  const own = (to: string | undefined): to is string => !!to && /^\/(?!\/)/.test(to) && !/\.\w{2,5}(?:[?#]|$)/.test(to);
  walk(ast, (node) => {
    if (node.type === "JSXOpeningElement" && node.name.type === "JSXIdentifier") for (const a of node.attributes) {
      if (a.type !== "JSXAttribute" || !/^(?:to|href)$/.test(String(a.name.name))) continue;
      const to = textOf(a.value?.type === "JSXExpressionContainer" ? a.value.expression : a.value);
      if (own(to)) out.push({ to, line: a.loc!.start.line, tag: node.name.name, prop: String(a.name.name), text: oneLine(code.slice(node.start!, node.end!)) });
    }
    if (node.type === "CallExpression") {
      const to = goes(node.callee) ? textOf(node.arguments[0]) : undefined;
      if (own(to)) out.push({ to, line: node.loc!.start.line, tag: "", prop: "", text: oneLine(code.slice(node.start!, node.end!)) });
    }
  });
  return out;
}
const linksOf = perFile(({ file, code }) => (/\.[jt]sx?$/.test(file) && /["'`]\//.test(code) ? linksIn(parseCode(code, file), code) : []));

const SHOWS = /^(?:element|component|Component|render|lazy|children|index)$/;
/** The addresses a file sets up. `unsure` when one isn't written out. */
const routesIn = perFile(({ file, code }): { paths: string[]; unsure: boolean } => {
  const paths: string[] = [];
  let unsure = false;
  if (!/\bpath\b|Route\b/.test(code)) return { paths, unsure };
  const pathOf = (n: t.Node): string | null | undefined => {
    const props = n.type === "JSXElement"
      ? n.openingElement.attributes.flatMap((a) => (a.type === "JSXAttribute" ? [[String(a.name.name), a.value?.type === "JSXExpressionContainer" ? a.value.expression : a.value] as const] : []))
      : n.type === "ObjectExpression" ? n.properties.flatMap((p) => (p.type === "ObjectProperty" ? [[keyOf(p.key), p.value] as const] : [])) : [];
    const at = props.find(([k]) => k === "path");
    if (!at || !(props.some(([k]) => SHOWS.test(k)) || (n.type === "JSXElement" && n.openingElement.name.type === "JSXIdentifier" && /Route$/.test(n.openingElement.name.name)))) return;
    if (props.some(([k]) => k === "getParentRoute")) return null;
    return textOf(at[1]) ?? null;
  };
  walk(parseCode(code, file), (node, up) => {
    if (node.type === "CallExpression") {
      const maker = node.callee.type === "Identifier" ? node.callee.name : "";
      const to = /^create\w*Route$/.test(maker) ? textOf(node.arguments[0]) : undefined;
      // `/_layout/about`: the first part has no address of its own.
      if (to?.startsWith("/")) paths.push(to.split("/").filter((s) => !s.startsWith("_") && s !== "index").join("/") || "/");
    }
    if (node.type !== "JSXElement" && node.type !== "ObjectExpression") return;
    const own = pathOf(node);
    if (own === undefined) return;
    if (own === null) {
      unsure = true;
      return;
    }
    const above = up.map(pathOf).filter((p) => p !== undefined);
    if (above.includes(null)) unsure = true;
    else paths.push(own.startsWith("/") ? own : ["", ...(above as string[]), own].join("/").replace(/\/\*?\/+/g, "/"));
  });
  return { paths, unsure };
});

export type Pages = {
  paths: string[];
  /** Every page is known: the links the project already has all lead to one. */
  sure: boolean;
  /** How it links to a page, and how it goes to one from code. */
  link?: { tag: string; prop: string; text: string; from?: string };
  go?: string;
};

const clean = (address: string) => address.replace(/[?#].*$/, "").replace(/(.)\/+$/, "$1");
/** Whether an address leads to one of the pages. */
export function leadsTo(paths: string[], address: string): boolean {
  const parts = clean(address).split("/");
  return paths.some((p) => {
    // Its `?` says a part can be left out.
    const page = p.replace(/(.)\/+$/, "$1").split("/");
    for (let i = 0; i < Math.max(page.length, parts.length); i++) {
      if (/^(?:\*|\$$)/.test(page[i] ?? "")) return i > 1;
      if (page[i] === undefined) return false;
      const free = /^[:$[]/.test(page[i]);
      if (parts[i] === undefined ? !/\?$/.test(page[i]) : !free && page[i] !== parts[i]) return false;
    }
    return true;
  });
}

const keptPages = new WeakMap<ProjectGraph, Pages>();
export function projectPages(root: string): Pages {
  const graph = projectGraph(root);
  const before = keptPages.get(graph);
  if (before) return before;
  const paths = new Set<string>();
  const links: (Link & { file: string })[] = [];
  let unsure = false;
  const next = usesNextApp(root);
  for (const source of graph.files.values()) {
    try {
      const found = routesIn(source);
      found.paths.forEach((p) => paths.add(p.replace(/(.)\/+$/, "$1") || "/"));
      unsure ||= found.unsure;
      links.push(...linksOf(source).map((l) => ({ ...l, file: source.file })));
    } catch { /* a file being edited may be incomplete */ }
    const page = next && /^(?:src\/)?app\/(?:(.*)\/)?page\.[jt]sx?$/.exec(source.file);
    if (page) paths.add(`/${(page[1] ?? "").split("/").filter((s) => s && !/^[(@]/.test(s)).map((s) => (/^\[+\.\.\./.test(s) ? "*" : s.replace(/^\[(.*)\]$/, ":$1"))).join("/")}`);
  }
  paths.delete("*");
  paths.delete("/*");
  const list = [...paths].filter((p) => p.startsWith("/")).sort();
  const tags = new Map<string, (typeof links)[number][]>();
  for (const l of links) if (l.tag && !/^(?:Navigate|Redirect)$/.test(l.tag)) tags.set(l.tag, [...(tags.get(l.tag) ?? []), l]);
  const [tag] = [...tags.values()].sort((a, b) => b.length - a.length);
  const example = tag && [...tag].sort((a, b) => a.text.length - b.text.length)[0];
  const from = example && graph.files.get(example.file)!.facts.imports.get(example.tag)?.from;
  const pages: Pages = {
    paths: list,
    sure: !unsure && list.length > 1 && links.length > 2 && links.filter((l) => !leadsTo(list, l.to)).length <= links.length / 10,
    ...(example && { link: { tag: example.tag, prop: example.prop, text: example.text, ...(from && !from.startsWith(".") && { from }) } }),
    ...((go) => go && { go: go.text })(links.filter((l) => !l.tag).sort((a, b) => a.text.length - b.text.length)[0]),
  };
  keptPages.set(graph, pages);
  return pages;
}

/** A file the app serves as it is. */
export const isServed = (root: string, address: string) => fs.existsSync(path.join(root, "public", clean(address)));
