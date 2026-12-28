import path from "node:path";
import type * as t from "@babel/types";
import type { AppPage, AppPages, PageMenu, PagePlace } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { perFile, projectGraph, type ProjectGraph, type SourceFile } from "../graph/graph.js";
import { leadsTo, projectPages } from "../graph/ways.js";
import { tagName } from "./literals.js";
import { pageTitle } from "./pageTitle.js";

/**
 * An app's routes as its own code sets them up: written as elements, as a
 * list of objects, or one per file. Told by how they're built, not by the
 * router's name, and always with the text they're written in: a new one is a
 * copy of the one next to it.
 */

type Props = Map<string, t.Node | true>;
type Entry = { node: t.JSXElement | t.ObjectExpression; props: Props; above: Entry[] };
/** Where a route's component comes from. `inside`: the route loads it itself. */
export type Binding = { kind: "import" | "lazy" | "own" | "inside"; from?: string; name: string; statement?: t.Statement };
export type Route = {
  file: string;
  /** What it's written as. A route with a file of its own has none. */
  node?: Entry["node"];
  props: Props;
  /** The whole address, with `:id` for the parts that change. */
  address: string;
  shows?: { name: string; tag?: t.JSXOpeningElement; binding?: Binding; file?: string; def?: string };
  kind: "page" | "layout" | "catch" | "redirect" | "group";
  /** What's around the component in the route itself: `RequireAuth`. */
  around: string[];
  /** `/_app/search`, for a route with a file of its own. */
  id?: string;
};
export type Group = PagePlace & {
  file: string;
  holds: "jsx" | "object" | "files";
  routes: Route[];
  /** Inside another route, so its addresses go on from that one's. */
  nested?: boolean;
  node?: t.Node;
};

const keyOf = (n: t.Node) => (n.type === "Identifier" || n.type === "JSXIdentifier" ? n.name : n.type === "StringLiteral" ? n.value : "");
const bare = (n: t.Node): t.Node => (/^(?:TSAsExpression|TSSatisfiesExpression|ParenthesizedExpression|TSNonNullExpression)$/.test(n.type) ? bare((n as t.TSAsExpression).expression) : n);
export const textOf = (n: t.Node | true | undefined): string | undefined => {
  if (!n || n === true) return undefined;
  const at = bare(n);
  return at.type === "StringLiteral" ? at.value : at.type === "TemplateLiteral" && !at.expressions.length ? (at.quasis[0].value.cooked ?? undefined) : undefined;
};
const SHOWN = ["element", "component", "Component", "render", "lazy"];
const ROUTER = /(?:Router|^useRoutes)$/;
const REDIRECT = /^(?:Navigate|Redirect)$/;

function propsOf(n: t.Node): Props | undefined {
  if (n.type === "JSXElement") {
    if (!/Route$/.test(tagName(n.openingElement.name))) return;
    return new Map(n.openingElement.attributes.flatMap((a): [string, t.Node | true][] => (a.type === "JSXAttribute" ? [[keyOf(a.name), !a.value ? true : a.value.type === "JSXExpressionContainer" ? a.value.expression : a.value]] : [])));
  }
  if (n.type !== "ObjectExpression") return;
  return new Map(n.properties.flatMap((p): [string, t.Node | true][] => (p.type === "ObjectProperty" ? [[keyOf(p.key), p.value]] : p.type === "ObjectMethod" ? [[keyOf(p.key), p.body]] : [])));
}
const isRouteObject = (p: Props | undefined): boolean => {
  if (!p) return false;
  if (SHOWN.some((k) => p.has(k)) && (p.has("path") || p.has("index") || p.has("children"))) return true;
  const inner = p.get("children");
  return p.has("path") && inner !== undefined && inner !== true && inner.type === "ArrayExpression" && inner.elements.some((e) => e && isRouteObject(propsOf(e)));
};

/** Loads something with `import("…")`: from where, and which of its exports. */
function loads(node: t.Node): { from: string; name: string } | undefined {
  let from = "";
  let name = "default";
  walk(node, (n) => {
    if (n.type === "CallExpression" && n.callee.type === "Import") from ||= textOf(n.arguments[0]) ?? "";
    if (n.type === "ImportExpression") from ||= textOf(n.source) ?? "";
    if (n.type === "ObjectProperty" && keyOf(n.key) === "default" && n.value.type === "MemberExpression") name = keyOf(n.value.property);
  });
  return from ? { from, name } : undefined;
}

export function bindingOf(ast: t.File, name: string): Binding | undefined {
  for (const statement of ast.program.body) {
    if (statement.type === "ImportDeclaration") {
      const s = statement.specifiers.find((x) => x.local.name === name);
      if (s && statement.importKind !== "type") return { kind: "import", from: statement.source.value, name: s.type === "ImportSpecifier" ? keyOf(s.imported) : s.type === "ImportDefaultSpecifier" ? "default" : "*", statement };
      continue;
    }
    const d = (statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration") && statement.declaration ? statement.declaration : statement;
    if (d.type === "VariableDeclaration") {
      const own = d.declarations.find((x) => x.id.type === "Identifier" && x.id.name === name);
      if (!own) continue;
      const from = own.init && loads(own.init);
      return from ? { kind: "lazy", ...from, statement } : { kind: "own", name, statement };
    }
    if ((d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") && d.id?.name === name) return { kind: "own", name, statement };
  }
  return undefined;
}

/** The components around the one a route shows, without those that only wait or catch errors. */
function aroundIn(value: t.Node | undefined, shown?: string): string[] {
  const names: string[] = [];
  if (value && shown)
    walk(value, (n) => {
      if (n.type === "JSXElement" && tagName(n.openingElement.name) !== shown && n.children.some((c) => c.type === "JSXElement")) names.push(tagName(n.openingElement.name));
    });
  return names.filter((n) => /^[A-Z]/.test(n) && !/Suspense|Fragment|Boundary|Router?$/.test(n));
}

/** The component a route is for: the innermost one, inside what guards or waits for it. */
function shownBy(value: t.Node): { name: string; tag?: t.JSXOpeningElement } | undefined {
  const at = bare(value);
  if (at.type === "Identifier") return { name: at.name };
  if (at.type === "JSXElement" || at.type === "JSXFragment") {
    const inner = at.children.filter((c) => c.type === "JSXElement" || c.type === "JSXFragment");
    if (inner.length === 1) return shownBy(inner[0]);
    return at.type === "JSXElement" && !inner.length ? { name: tagName(at.openingElement.name), tag: at.openingElement } : undefined;
  }
  // `() => <Page />`, `async lazy() { … return { element: <Page /> } }`
  let found: ReturnType<typeof shownBy>;
  if (/^(?:ArrowFunctionExpression|FunctionExpression|BlockStatement)$/.test(at.type))
    walk(at, (n, up) => {
      if (found) return;
      if (n.type === "JSXElement" && !up.some((u) => u.type === "JSXElement")) found = shownBy(n);
      if (n.type === "ObjectProperty" && /^(?:Component|component)$/.test(keyOf(n.key)) && n.value.type === "Identifier") found = { name: n.value.name };
    });
  return found;
}

const join = (above: string, own: string) => (own.startsWith("/") ? own : `${above}/${own}`).replace(/\/{2,}/g, "/").replace(/(.)\/$/, "$1") || "/";
const params = (address: string) => address.split("/").flatMap((p) => (/^[:$]\w/.test(p) ? [p.slice(1).replace(/\W.*$/, "")] : []));
export const samePlace = (a: string, b: string) => {
  const plain = (x: string) => x.toLowerCase().replace(/[:$][^/]+/g, ":");
  return plain(a) === plain(b);
};

type Read = { groups: { group: Omit<Group, "id" | "address" | "inside" | "pages">; above: Entry[]; spot: Entry | undefined; name?: string; sure: boolean; nodes: Entry[] }[]; ast: t.File };
/** The routes one file has, as written. */
const inFile = perFile(({ file, code }): Read | null => {
  if (!/\.[jt]sx?$/.test(file) || !/Route|\bpath\b|useRoutes/.test(code)) return null;
  const ast = parseCode(code, file);
  const groups: Read["groups"] = [];
  const entries = new Map<t.Node, Entry>();
  // Lists named elsewhere in the file: `children: docsRoutes`, `...docsRoutes`.
  const named = new Map<string, Entry>();
  const spread = new Map<string, t.Node>();
  const used = new Set<string>();
  const entry = (n: t.Node, up: t.Node[]): Entry | undefined => {
    const had = entries.get(n);
    if (had) return had;
    const props = propsOf(n);
    if (!props || (n.type === "ObjectExpression" ? !isRouteObject(props) : !["path", "index", "exact", ...SHOWN].some((k) => props.has(k)) && n.type === "JSXElement" && !n.children.length)) return;
    const made: Entry = { node: n as Entry["node"], props, above: up.flatMap((u) => entries.get(u) ?? []) };
    entries.set(n, made);
    return made;
  };
  walk(ast, (n, up) => {
    if (n.type === "CallExpression" && ROUTER.test(keyOf(n.callee.type === "MemberExpression" ? n.callee.property : n.callee)) && n.arguments[0]?.type === "Identifier") used.add(n.arguments[0].name);
    const list = n.type === "ArrayExpression" ? n.elements : n.type === "JSXElement" || n.type === "JSXFragment" ? n.children : undefined;
    if (!list) return;
    const above = up.concat(n).flatMap((u) => entries.get(u) ?? []);
    const nodes = list.flatMap((c) => (c && (c.type === "ObjectExpression" || c.type === "JSXElement") && (n.type === "ArrayExpression") === (c.type === "ObjectExpression") ? (entry(c, up.concat(n)) ?? []) : []));
    if (!nodes.length) return;
    for (const e of nodes) {
      const inner = e.props.get("children");
      if (inner && inner !== true && inner.type === "Identifier") named.set(inner.name, e);
    }
    if (n.type === "ArrayExpression") for (const c of n.elements) if (c?.type === "SpreadElement" && c.argument.type === "Identifier") spread.set(c.argument.name, n);
    const holder = up.at(-1);
    const outer = [...up].reverse().find((u) => u.type === "VariableDeclarator");
    const call = [...up].reverse().find((u) => u.type === "CallExpression" && ROUTER.test(keyOf(u.callee.type === "MemberExpression" ? u.callee.property : u.callee)));
    const name = !above.length && n.type === "ArrayExpression" && outer?.type === "VariableDeclarator" && outer.id.type === "Identifier" ? outer.id.name : undefined;
    const sure = above.length > 0 || !!call || (n.type === "JSXElement" && /(?:Routes|Switch|Router)$/.test(tagName(n.openingElement.name))) || !holder;
    groups.push({ group: { file, holds: n.type === "ArrayExpression" ? "object" : "jsx", routes: [], node: n }, above, spot: above.at(-1), ...(name && { name }), sure, nodes });
  });
  for (const g of groups) {
    if (!g.name || g.sure) continue;
    const under = named.get(g.name);
    const beside = spread.get(g.name) && groups.find((x) => x.group.node === spread.get(g.name!));
    if (under) Object.assign(g, { above: [...under.above, under], sure: true });
    else if (beside && beside !== g) Object.assign(g, { above: beside.above, sure: beside.sure });
    else if (used.has(g.name)) g.sure = true;
  }
  return { groups, ast };
});

const FILE_ROUTE = /\bcreate\w*FileRoute\(\s*(["'`])(\/[^"'`]*)\1/;
/** `/_app/(shop)/about/` is `/about`. */
const addressOf = (id: string) => `/${id.split("/").filter((s) => s && !/^_|^\(.*\)$|^index$/.test(s)).map((s) => s.replace(/_$/, "").replace(/^\$(?=\w)/, ":")).join("/")}`;

const nameFrom = (from: string) => (from.replace(/\/index$/, "").split("/").at(-1) ?? "").replace(/\.\w+$/, "").replace(/(?:^|[-_.])(\w)/g, (_, c: string) => c.toUpperCase());
const whose = (graph: ProjectGraph, ast: t.File, file: string, shown: { name: string; tag?: t.JSXOpeningElement } | undefined, entry?: t.Node): Route["shows"] => {
  if (!shown) {
    // `lazy: () => import("./About")`: what the file offers as `Component`.
    const own = entry && loads(entry);
    const at = own && graph.lead(file, { from: own.from, name: "Component" })?.split("#");
    return at && at[0] && !at[0].startsWith("pkg:") ? { name: nameFrom(own.from), binding: { kind: "inside", from: own.from, name: "Component" }, file: at[0], def: at[1] } : undefined;
  }
  let binding = bindingOf(ast, shown.name);
  if (!binding && entry) {
    const from = loads(entry);
    if (from) binding = { kind: "inside", from: from.from, name: shown.name };
  }
  const to = binding && (binding.from ? graph.lead(file, { from: binding.from, name: binding.name }) : `${file}#${binding.name}`);
  const [at, def] = to && !to.startsWith("pkg:") ? to.split("#") : [];
  return { ...shown, ...(binding && { binding }), ...(at && { file: at, def }) };
};

export type Routes = { groups: Group[]; hash: boolean; base?: string; /** Files with routes that couldn't all be read. */ unread: string[] };
const kept = new WeakMap<ProjectGraph, Routes>();
export function readRoutes(root: string): Routes {
  const graph = projectGraph(root);
  const before = kept.get(graph);
  if (before) return before;
  const safely = (f: SourceFile) => {
    try {
      return inFile(f);
    } catch {
      return null;
    }
  };
  const out: Routes = { groups: [], hash: false, unread: [] };
  const read = [...graph.files.values()].flatMap((f) => {
    const found = safely(f);
    return found ? [{ f, ...found }] : [];
  });
  const code = [...graph.files.values()].map((f) => f.code).join("\n");
  const splats: { address: string; file: string }[] = [];
  for (const { f, groups, ast } of read) {
    for (const [i, g] of groups.entries()) {
      let sure = g.sure || (g.name !== undefined && new RegExp(`(?:Router|useRoutes)\\(\\s*${g.name.replace(/\$/g, "\\$")}\\b`).test(code));
      let prefix = "/";
      for (const e of g.above) {
        const own = e.props.get("path");
        if (own === undefined) continue;
        const text = textOf(own);
        if (text === undefined) sure = false;
        else prefix = join(prefix, text.replace(/\/?\*$/, ""));
      }
      const paths = g.nodes.map((e) => e.props.get("path")).filter((p) => p !== undefined);
      if (!sure && paths.length && paths.every((p) => textOf(p)?.startsWith("/"))) sure = true;
      const inside = g.above.flatMap((e) => {
        const value = SHOWN.map((k) => e.props.get(k)).find((v) => v && v !== true) as t.Node | undefined;
        const name = value && shownBy(value)?.name;
        return name && /^[A-Z]/.test(name) && name !== "Outlet" ? [name] : [];
      });
      const routes = g.nodes.map((e): Route => {
        const own = e.props.get("path");
        const text = textOf(own);
        const value = SHOWN.map((k) => e.props.get(k)).find((v) => v && v !== true) as t.Node | undefined;
        const nested = e.node.type === "JSXElement" ? e.node.children.filter((c): c is t.JSXElement => c.type === "JSXElement") : [];
        // `<Route path="/a"><Page /></Route>`
        const shown = value ? shownBy(value) : nested.length === 1 && !propsOf(nested[0]) ? shownBy(nested[0]) : undefined;
        const holds = e.props.has("children") || nested.some((c) => propsOf(c));
        const address = own === undefined ? prefix : join(prefix, text ?? "?").replace(/(.)\/\*$/, "$1");
        const catches = text === "*" || text === "/*" || (own === undefined && !e.props.has("index") && !holds);
        const kind = shown && REDIRECT.test(shown.name) ? "redirect" : catches ? "catch" : holds ? (own !== undefined && !value ? "group" : "layout") : own !== undefined && text === undefined ? "group" : "page";
        const shows = whose(graph, ast, f.file, shown, e.node);
        if (text && /[^*]\*$/.test(text) && shows?.file) splats.push({ address, file: shows.file });
        return { file: f.file, node: e.node, props: e.props, address, kind, around: aroundIn(value ?? nested[0], shown?.name), ...(shows && { shows }) };
      });
      if (!sure) {
        out.unread.push(f.file);
        continue;
      }
      out.groups.push({ ...g.group, id: `${f.file}#${i}`, address: prefix, inside, pages: [], routes, nested: g.above.length > 0 });
    }
    for (const m of f.code.matchAll(/\bbase(?:name|path)?\s*[:=]\s*\{?\s*["'](\/[^"']+)["']/g)) if (/Router/.test(f.code)) out.base ??= m[1].replace(/\/$/, "");
    if (/Router/.test(f.code) && /\bbase(?:name|path)?\s*[:=]\s*\{?\s*import\.meta\.env\.BASE_URL/.test(f.code)) out.base ??= "vite";
  }
  // `/docs/*` hands the rest of the address to routes in the component it shows.
  for (const g of out.groups) {
    const above = splats.find((s) => s.file === g.file);
    if (!above || g.routes.some((r) => textOf(r.props.get("path"))?.startsWith("/"))) continue;
    g.address = join(above.address, g.address.slice(1));
    for (const r of g.routes) r.address = join(above.address, r.address.slice(1));
  }

  // One route per file, named by its place.
  const own = [...graph.files.values()].flatMap((f) => {
    const id = FILE_ROUTE.exec(f.code)?.[2];
    if (!id) return [];
    let ast: t.File;
    try {
      ast = parseCode(f.code, f.file);
    } catch {
      return [];
    }
    let shown: ReturnType<typeof shownBy>;
    walk(ast, (n) => {
      if (n.type === "ObjectProperty" && keyOf(n.key) === "component") shown ??= shownBy(n.value);
    });
    const shows = whose(graph, ast, f.file, shown);
    return [{ f, id, shows }];
  });
  const folders = new Map<string, Group>();
  for (const { f, id, shows } of own) {
    const parts = id.replace(/(.)\/$/, "$1").split("/").slice(1);
    const layouts = own.filter((o) => o.id !== id && o.id !== "/" && `${id}/`.startsWith(`${o.id}/`));
    const parent = layouts.sort((a, b) => b.id.length - a.id.length)[0]?.id ?? "";
    const isLayout = own.some((o) => o.id !== id && id !== "/" && o.id.startsWith(`${id}/`));
    const group: Group = folders.get(parent) ?? { id: `files#${parent}`, file: f.file, holds: "files", address: addressOf(parent), inside: layouts.reverse().flatMap((l) => l.shows?.name ?? []), pages: [], routes: [] };
    folders.set(parent, group);
    group.routes.push({ file: f.file, props: new Map(), around: [], address: addressOf(id), id, kind: isLayout ? "layout" : parts.at(-1) === "$" ? "catch" : "page", ...(shows && { shows }) });
  }
  out.groups.push(...folders.values());
  for (const g of out.groups) g.pages = g.routes.filter((r) => r.kind === "page").map((r) => r.address);
  out.hash = /\b(?:create)?Hash\w*Router\b|\bcreateHashHistory\b|\buseHashLocation\b/.test(code);
  out.unread = [...new Set(out.unread)];
  kept.set(graph, out);
  return out;
}

// ── Menus ────────────────────────────────────────────────────────────────────

export type Menu = PageMenu & {
  /** The items, in the order they're written, with the address and the words of each. */
  items: { node: t.Node; address: t.Node; to: string; words: t.Node; says: string }[];
};
const WORDS = /^(?:label|title|name|text|children|caption)$/;

const menusIn = perFile(({ file, code }): Omit<Menu, "id" | "links">[] => {
  if (!/\.[jt]sx?$/.test(file) || !/["'`]\/?\w*["'`]/.test(code)) return [];
  const ast = parseCode(code, file);
  const out: Omit<Menu, "id" | "links">[] = [];
  const taken = new Set<t.Node>();
  const linkIn = (item: t.JSXElement) => {
    const links: { address: t.Node; to: string }[] = [];
    walk(item, (n) => {
      if (n.type !== "JSXOpeningElement") return;
      for (const a of n.attributes) {
        if (a.type !== "JSXAttribute" || !/^(?:to|href)$/.test(keyOf(a.name)) || !a.value) continue;
        const value = a.value.type === "JSXExpressionContainer" ? a.value.expression : a.value;
        const to = textOf(value);
        if (to !== undefined) links.push({ address: value, to: keyOf(a.name) === "to" && /^\w/.test(to) && !/:/.test(to) ? `/${to}` : to });
      }
    });
    return links.length === 1 ? links[0] : undefined;
  };
  const wordsIn = (item: t.JSXElement) => {
    const texts: { words: t.Node; says: string }[] = [];
    walk(item, (n) => {
      if (n.type === "JSXText" && /\S/.test(n.value)) texts.push({ words: n, says: n.value.trim() });
      if (n.type === "JSXAttribute" && /^label$/.test(keyOf(n.name)) && n.value?.type === "StringLiteral") texts.push({ words: n.value, says: n.value.value });
    });
    return texts.length === 1 ? texts[0] : undefined;
  };
  const owner = (up: t.Node[]) => {
    for (const u of [...up].reverse()) {
      if (u.type === "FunctionDeclaration" && u.id && /^[A-Z]/.test(u.id.name)) return u.id.name;
      if (u.type === "VariableDeclarator" && u.id.type === "Identifier") return u.id.name;
    }
    return path.posix.basename(file).replace(/\.\w+$/, "");
  };
  walk(ast, (n, up) => {
    if (n.type === "JSXElement" || n.type === "JSXFragment") {
      const items = n.children.flatMap((c) => {
        if (c.type !== "JSXElement" || taken.has(c)) return [];
        const link = linkIn(c);
        const words = link && wordsIn(c);
        return link && words ? [{ node: c, ...link, ...words }] : [];
      });
      if (items.length < 2) return;
      items.forEach((i) => walk(i.node, (x) => void taken.add(x)));
      out.push({ name: owner(up), file, items });
    }
    if (n.type === "ArrayExpression") {
      const items = n.elements.flatMap((o) => {
        if (o?.type !== "ObjectExpression") return [];
        const props = propsOf(o)!;
        if (SHOWN.some((k) => k !== "component" && props.has(k)) || isRouteObject(props)) return [];
        const texts = [...props].flatMap(([k, v]) => (textOf(v) === undefined ? [] : [{ k, node: v as t.Node, text: textOf(v)! }]));
        const to = texts.filter((x) => /^\/(?!\/)/.test(x.text));
        const words = texts.find((x) => WORDS.test(x.k) && x !== to[0]);
        // `nav.home` is looked up in a translation.
        return to.length === 1 && words && !/^[\w-]+(?:\.[\w-]+)+$/.test(words.text) ? [{ node: o, address: to[0].node, to: to[0].text, words: words.node, says: words.text }] : [];
      });
      if (items.length > 1) out.push({ name: owner(up), file, items });
    }
  });
  return out;
});

/** The menus of links to the app's pages, the ones with the most first. */
export function readMenus(root: string, addresses: string[]): Menu[] {
  const out: Menu[] = [];
  for (const f of projectGraph(root).files.values()) {
    let found: ReturnType<typeof menusIn>;
    try {
      found = menusIn(f);
    } catch {
      continue;
    }
    for (const [i, m] of found.entries()) {
      const items = m.items.filter((x) => leadsTo(addresses, x.to));
      if (items.length > 1 && items.length >= m.items.length / 2) out.push({ ...m, items, id: `${f.file}#${i}`, links: items.map((x) => x.says) });
    }
  }
  const likely = (m: Menu) => (/nav|header|side|menu|top/i.test(`${m.file} ${m.name}`) ? 0 : /foot/i.test(`${m.file} ${m.name}`) ? 2 : 1);
  return out.sort((a, b) => likely(a) - likely(b) || b.items.length - a.items.length || (a.id < b.id ? -1 : 1));
}

/** One place for each way the pages there are wrapped: behind a login, or not. */
const ways = (g: Group): PagePlace[] => {
  const kinds = new Map<string, Route[]>();
  for (const r of g.routes) if (r.kind === "page") kinds.set(r.around.join(">"), [...(kinds.get(r.around.join(">")) ?? []), r]);
  if (!kinds.size) return [{ id: g.id, address: g.address, inside: g.inside, pages: [] }];
  return [...kinds].map(([key, routes]) => ({ id: `${g.id}@${key}`, address: g.address, inside: [...g.inside, ...routes[0].around], pages: routes.map((r) => r.address) }));
};

/** The app's pages, where a new one can go, and the menus that could link to it. */
export function readPages(root: string): AppPages {
  const { groups, hash, base, unread } = readRoutes(root);
  const pages: AppPage[] = [];
  for (const g of groups)
    for (const r of g.routes) {
      if (r.kind !== "page" || r.address.includes("?") || pages.some((p) => p.address === r.address)) continue;
      const names = params(r.address);
      pages.push({
        address: r.address,
        name: r.shows?.name ?? r.address,
        ...(r.shows?.file && { file: r.shows.file }),
        inside: [...g.inside, ...r.around],
        params: names,
        ...(r.shows?.file && !names.length && (g.holds === "files" ? r.shows.file === r.file : r.shows.file !== r.file) && /\.[jt]sx$/.test(r.shows.file) && { copy: true as const }),
      });
    }
  // Set up in a way that isn't read here, but with addresses that can be.
  for (const address of projectPages(root).paths) if (!/\*/.test(address) && !groups.some((g) => g.routes.some((r) => samePlace(r.address, address)))) pages.push({ address, name: address, inside: [], params: params(address) });
  pages.sort((a, b) => (a.address < b.address ? -1 : 1));
  const places = groups.filter((g) => g.pages.length || g.routes.some((r) => r.kind !== "redirect")).sort((a, b) => b.pages.length - a.pages.length);
  const why = places.length
    ? undefined
    : unread.length
      ? `Routes are set up in ${unread[0]} in a way that can't be read here. Add the page there in the code.`
      : pages.length
        ? "This app's routes are set up in a way that can't be read here. Add the page in the code."
        : "This app has no routes yet, so it's one page. Add a router in the code first; then pages can be added here.";
  return {
    pages,
    places: places.flatMap(ways).sort((a, b) => b.pages.length - a.pages.length),
    menus: readMenus(root, pages.map((p) => p.address)).map(({ id, name, file, links }) => ({ id, name, file, links })),
    ...(hash && { hash: true as const }),
    ...(base && { base }),
    ...(why && { why }),
    title: pageTitle(root),
  };
}
