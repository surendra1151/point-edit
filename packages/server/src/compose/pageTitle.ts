import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import type { PageTitle } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { perFile, projectGraph, type ProjectGraph } from "../graph/graph.js";
import { attribute, bare, tagName, written } from "./literals.js";
import { addImport, importPath, insertAll, type Insertion } from "./place.js";
import { readRoutes, textOf, type Route } from "./routes.js";

/**
 * The browser tab's title of a page, set the way the app sets it: `<title>`,
 * on its own or in what the app puts it in, a hook, `document.title`, a
 * component that takes it, or the page's own route file. React 19 can show a
 * `<title>` from anywhere, so that's what an app without a way of its own gets.
 */

type Way =
  /** `outer` is what it's in, when that's only there for it: `<Helmet>`. */
  | { kind: "element"; outer?: t.JSXElement }
  | { kind: "hook"; name: string }
  | { kind: "document"; effect: string }
  /** `leaf`: it's there for the title only, with nothing in it: `<Seo title="About" />`. */
  | { kind: "component"; name: string; setting: string; leaf: boolean }
  | { kind: "head" };
type Set = { way: Way; /** Where its words are, when they're only words. */ words?: t.Node; text?: string; line: number };
type Shows = Route["shows"];

const keyOf = (n: t.Node) => (n.type === "Identifier" || n.type === "JSXIdentifier" ? n.name : n.type === "StringLiteral" ? n.value : "");
const HOOK = /^use[A-Z\w]*Title$|^useTitle$/;
const FN = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;

/** The function that is the page, in its file. */
function pageOf(ast: t.File, def: string | undefined): t.Function | undefined {
  const fnIn = (n: t.Node | null | undefined): t.Function | undefined => {
    if (!n) return;
    if (FN.test(n.type)) return n as t.Function;
    // `memo(function About() { … })`
    if (n.type === "CallExpression") return n.arguments.map((a) => fnIn(a)).find(Boolean);
  };
  const named = (name: string): t.Function | undefined => {
    for (const s of ast.program.body) {
      const d = (s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration") && s.declaration ? s.declaration : s;
      if (d.type === "FunctionDeclaration" && d.id?.name === name) return d;
      if (d.type === "VariableDeclaration") for (const x of d.declarations) if (x.id.type === "Identifier" && x.id.name === name) return fnIn(x.init);
    }
  };
  for (const s of ast.program.body) {
    if (s.type === "ExportDefaultDeclaration" && def === "default") return s.declaration.type === "Identifier" ? named(s.declaration.name) : (fnIn(s.declaration) ?? (s.declaration.type === "CallExpression" ? s.declaration.arguments.flatMap((a) => (a.type === "Identifier" ? (named(a.name) ?? []) : []))[0] : undefined));
    if (s.type === "ExportNamedDeclaration") for (const x of s.specifiers) if (x.type === "ExportSpecifier" && keyOf(x.exported) === def) return named(x.local.name);
  }
  return def ? named(def) : undefined;
}

/** The setting a file's component puts in the tab, when it does. */
const givenIn = perFile(({ file, code }): string | undefined => {
  if (!/title/i.test(code)) return;
  const sets = /<title>\s*\{([^<]*)<\/title>|<Helmet\s[^>]*?\btitle=\{([^>]*)>|document\.title\s*=([^;\n]*)|\buse\w*Title\(([^)]*)\)/g;
  // Only what it's given: `function Page({ title })`.
  const given = new Set<string>();
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return;
  }
  walk(ast, (n) => {
    if (!FN.test(n.type)) return;
    const [props] = (n as t.Function).params;
    if (props?.type === "ObjectPattern") for (const p of props.properties) if (p.type === "ObjectProperty") given.add(keyOf(p.key));
  });
  for (const m of code.matchAll(sets)) {
    const said = (m[1] ?? m[2] ?? m[3] ?? m[4]).replace(/(["'])(?:(?!\1).)*\1/g, "");
    const own = said.match(/(?<![.\w$])[a-z]\w*/g)?.find((x) => given.has(x)) ?? /\bprops\.(\w+)/.exec(said)?.[1];
    if (own) return own;
  }
});
/** Which setting of a component goes in the tab: `title`, most of the time. */
function titleOf(root: string, file: string, name: string): string | undefined {
  const graph = projectGraph(root);
  const own = graph.files.get(file);
  const from = own?.facts.imports.get(name);
  if (from && !from.from.startsWith(".") && /^(?:Helmet|Head|Title|Seo|SEO)$/.test(name) && graph.lead(file, from)?.startsWith("pkg:")) return "title";
  const id = from ? graph.lead(file, from) : own?.facts.defines.has(name) ? `${file}#${name}` : undefined;
  const source = id && !id.startsWith("pkg:") ? graph.files.get(id.split("#")[0]) : undefined;
  return source && givenIn(source);
}

/** How a page's file sets its title now. */
function setIn(root: string, file: string, code: string, def: string | undefined): Set | undefined {
  if (!/title/i.test(code)) return;
  const ast = parseCode(code, file);
  const page = pageOf(ast, def);
  let found: Set | undefined;
  const words = (n: t.Node | null | undefined): Pick<Set, "words" | "text"> => {
    const at = bare(n);
    const text = at ? textOf(at) : undefined;
    return at && text !== undefined ? { words: at, text } : {};
  };
  walk(ast, (n, up) => {
    if (found) return;
    const line = n.loc?.start.line ?? 0;
    // `head: () => ({ meta: [{ title: "About" }] })`
    if (n.type === "ObjectProperty" && keyOf(n.key) === "title" && up.some((u) => u.type === "ObjectProperty" && keyOf(u.key) === "meta") && up.some((u) => (u.type === "ObjectProperty" || u.type === "ObjectMethod") && keyOf(u.key) === "head")) found = { way: { kind: "head" }, line, ...words(n.value) };
    if (page && !(n.start! >= page.start! && n.end! <= page.end!)) return;
    if (n.type === "JSXElement") {
      const name = tagName(n.openingElement.name);
      if (name === "title" && !up.some((u) => u.type === "JSXElement" && tagName(u.openingElement.name) === "svg")) {
        const over = up.at(-1);
        const outer = over?.type === "JSXElement" && /^[A-Z]/.test(tagName(over.openingElement.name)) && over.children.filter((c) => c.type !== "JSXText" || c.value.trim()).every((c) => c.type === "JSXElement" && /^(?:title|meta|link)$/.test(tagName(c.openingElement.name))) ? over : undefined;
        const inner = n.children.filter((c) => c.type !== "JSXText" || c.value.trim());
        const [only] = inner;
        const has = inner.length !== 1 ? {} : only.type === "JSXText" ? { words: only, text: only.value.trim() } : only.type === "JSXExpressionContainer" ? words(only.expression) : {};
        found = { way: { kind: "element", ...(outer && { outer }) }, line, ...has };
      } else if (/^[A-Z]/.test(name)) {
        const setting = n.openingElement.attributes.length ? titleOf(root, file, name) : undefined;
        const own = setting && n.openingElement.attributes.find((a): a is t.JSXAttribute => a.type === "JSXAttribute" && keyOf(a.name) === setting);
        if (own) found = { way: { kind: "component", name, setting: setting!, leaf: n.openingElement.selfClosing && up.some((u) => u.type === "JSXElement" || u.type === "JSXFragment") }, line, ...words(own.value) };
      }
    }
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && HOOK.test(n.callee.name) && n.arguments.length) found = { way: { kind: "hook", name: n.callee.name }, line, ...words(n.arguments[0]) };
    if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && keyOf(n.left.property) === "title" && keyOf(n.left.object) === "document") found = { way: { kind: "document", effect: "useEffect" }, line, ...words(n.right) };
  });
  return found;
}

function reactMajor(root: string): number {
  const json = (file: string) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as { version?: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    } catch {
      return {};
    }
  };
  const own = json(path.join(root, "package.json"));
  const asked = /^[\^~]?(\d+)(?:\.|$)/.exec((own.dependencies ?? own.devDependencies)?.react ?? "")?.[1];
  if (asked) return Number(asked);
  // `catalog:`, `latest`: the installed one, here or in a folder above.
  for (let dir = root; ; dir = path.dirname(dir)) {
    const { version } = json(path.join(dir, "node_modules/react/package.json"));
    if (version) return Number.parseInt(version, 10);
    if (dir === path.dirname(dir)) return 0;
  }
}

type Way_ = { file: string; code: string; set: Set } | undefined;
const kept = new WeakMap<ProjectGraph, Map<boolean, Usual>>();
type Usual = { way: Way_; like?: string; /** Set for all pages at once, in this file: that would win over a page's own. */ central?: string };
/** How the app's pages do it: the way most of them have. */
function usual(root: string, files: boolean): Usual {
  const graph = projectGraph(root);
  const before = kept.get(graph) ?? new Map<boolean, Usual>();
  kept.set(graph, before);
  if (!before.has(files)) before.set(files, usualIn(root, graph, files));
  return before.get(files)!;
}
function usualIn(root: string, graph: ProjectGraph, files: boolean): Usual {
  const seen = new Map<string, { file: string; code: string; set: Set }[]>();
  const looked = new Set<string>();
  for (const r of readRoutes(root).groups.flatMap((g) => g.routes)) {
    const own = r.shows?.file && graph.files.get(r.shows.file);
    if (!own || looked.has(own.file)) continue;
    looked.add(own.file);
    try {
      const set = setIn(root, own.file, own.code, r.shows!.def);
      if (!set || (set.way.kind === "head" && !files)) continue;
      const key = `${set.way.kind} ${"name" in set.way ? set.way.name : ""}`;
      seen.set(key, [...(seen.get(key) ?? []), { ...own, set }]);
    } catch {
      // Half typed.
    }
  }
  const [most] = [...seen.values()].sort((a, b) => b.length - a.length);
  // A component with the page in it is its frame: that isn't put around another page here.
  const way = most?.find((m) => m.set.way.kind !== "component" || m.set.way.leaf);
  const like = [...seen.values()].flat().find((m) => m.set.text)?.set.text;
  if (way) return { way, ...(like && { like }) };
  // Around the pages: `<Helmet>` there gives way to one further in, anything else doesn't.
  let central: string | undefined;
  for (const own of graph.files.values()) {
    if (looked.has(own.file) || givenIn(own) || !/\.[jt]sx?$/.test(own.file) || !/<title|document\.title|Title\(/.test(own.code)) continue;
    let set: Set | undefined;
    try {
      set = setIn(root, own.file, own.code, undefined);
    } catch {
      continue;
    }
    if (!set || set.way.kind === "component" || set.way.kind === "head") continue;
    if (set.way.kind === "element" && set.way.outer) return { way: { ...own, set }, ...(like && { like }) };
    // The app's own hook for it isn't a use of it.
    if (!/\bfunction use\w*Title\b|\bconst use\w*Title\b/.test(own.code)) central ??= own.file;
  }
  return { way: undefined, ...(like && { like }), ...(central && { central }) };
}
const elsewhere = (file: string) => `This app sets its tab titles in ${file}. Change it there.`;

const NO_WAY = "Setting the browser tab's title needs React 19, or a way of the app's own on another page. Set it in the code.";

/** What a page's title is, and whether it can be set. `shows` is left out for a page that's still to be made. */
export function pageTitle(root: string, shows?: Shows): PageTitle {
  const own = shows?.file ? projectGraph(root).files.get(shows.file) : undefined;
  const { way, like, central } = usual(root, !!own && /FileRoute\(/.test(own.code));
  if (shows && !own) return { why: "This page's own code can't be found, so its title can't be set here." };
  if (own) {
    let set: Set | undefined;
    try {
      set = setIn(root, own.file, own.code, shows!.def);
    } catch {
      return { why: `${own.file} doesn't parse right now.` };
    }
    if (set) return set.words ? { text: set.text } : { why: `Its title is worked out in ${own.file}, line ${set.line}. Change it there.` };
  }
  return { ...(like && { like }), ...(central ? { why: elsewhere(central) } : !way && reactMajor(root) < 19 && { why: NO_WAY }) };
}

/** The page's code with `title` as its browser tab's title. */
export function withTitle(root: string, { file, code, def }: { file: string; code: string; def?: string }, title: string): { code: string } | { error: string } {
  const text = title.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!text) return { error: "A title can't be empty." };
  const quote = (code.match(/'/g)?.length ?? 0) > (code.match(/"/g)?.length ?? 0) ? "'" : "";
  const inside = /[<>{}&]/.test(text) ? `{${written(text, quote)}}` : text;
  const set = setIn(root, file, code, def);
  if (set) {
    const { words, line } = set;
    if (!words) return { error: `Its title is worked out in ${file}, line ${line}. Change it there.` };
    const was = code.slice(words.start!, words.end!);
    const now = words.type === "JSXText" ? was.replace(/\S(?:[\s\S]*\S)?/, () => inside) : attributeText(code, words, text) ?? written(text, was);
    return { code: insertAll(code, [{ at: words.start!, drop: words.end! - words.start!, text: now }]) };
  }
  const ast = parseCode(code, file);
  const page = pageOf(ast, def);
  if (!page) return { error: `The page in ${file} is written in a way that can't be read here. Set its title in the code.` };
  const files = /FileRoute\(/.test(code);
  const { way, central } = usual(root, files);
  if (central) return { error: elsewhere(central) };
  if (!way && reactMajor(root) < 19) return { error: NO_WAY };
  const kind = way?.set.way.kind ?? "element";

  if (kind === "head") {
    let options: t.ObjectExpression | undefined;
    walk(ast, (n) => {
      if (n.type === "CallExpression" && n.callee.type === "CallExpression" && /FileRoute$/.test(keyOf(n.callee.callee)) && n.arguments[0]?.type === "ObjectExpression") options ??= n.arguments[0];
    });
    const first = options?.properties[0];
    if (!options || !first || options.properties.some((p) => "key" in p && keyOf(p.key) === "head")) return { error: `The route in ${file} has a head of its own. Set the title there in the code.` };
    return { code: insertAll(code, [{ at: first.start!, text: `head: () => ({ meta: [{ title: ${written(text, quote)} }] }),\n${indentOf(code, first.start!)}` }]) };
  }
  if (kind === "hook" || kind === "document") {
    if (page.body.type !== "BlockStatement") return { error: `The page in ${file} is one expression. Set its title in the code.` };
    const at = page.body.body[0]?.start ?? page.body.end! - 1;
    const semi = /;[ \t]*$/m.test(code) ? ";" : "";
    const name = kind === "hook" ? (way!.set.way as { name: string }).name : "useEffect";
    const line = kind === "hook" ? `${name}(${written(text, quote)})${semi}` : `useEffect(() => {\n${indentOf(code, at)}  document.title = ${written(text, quote)}${semi}\n${indentOf(code, at)}}, [])${semi}`;
    return brought(insertAll(code, [{ at, text: `${line}\n${indentOf(code, at)}` }]), kind === "hook" ? [name] : [], kind === "document");
  }
  // `<title>`, in what the others have it in.
  const outer = way?.set.way.kind === "element" ? way.set.way.outer : undefined;
  const tag = outer && tagName(outer.openingElement.name);
  const seo = way?.set.way.kind === "component" ? way.set.way : undefined;
  const element = seo ? `<${seo.name} ${attribute(seo.setting, text)} />` : tag ? `<${tag}>\n  <title>${inside}</title>\n</${tag}>` : `<title>${inside}</title>`;
  let shown: t.Node | undefined;
  const lands = (n: t.Node | null | undefined) => {
    const at = bare(n);
    if (at?.type === "JSXElement" || at?.type === "JSXFragment") shown = at;
  };
  if (page.body.type !== "BlockStatement") lands(page.body);
  // The last one: the ones before it are for while it waits.
  else for (const s of page.body.body) if (s.type === "ReturnStatement") lands(s.argument);
  if (!shown) return { error: `The page in ${file} is written in a way that can't be read here. Set its title in the code.` };
  const top = shown as t.JSXElement | t.JSXFragment;
  const holds = top.type === "JSXFragment" || (/^[a-z]/.test(tagName(top.openingElement.name)) && !top.openingElement.selfClosing && !/^(?:svg|ul|ol|table|select|textarea|button|p)$/.test(tagName(top.openingElement.name)));
  const pad = indentOf(code, top.start!);
  const lines = (by: string) => element.split("\n").map((l) => `${by}${l}`).join("\n");
  let changes: Insertion[];
  if (holds) {
    const from = top.type === "JSXFragment" ? top.openingFragment.end! : top.openingElement.end!;
    const own = top.children.find((c) => c.type !== "JSXText" || c.value.trim());
    const next = /^\s*\n([ \t]*)/.exec(code.slice(from));
    changes = [{ at: from, text: next && own ? `\n${lines(next[1])}` : `\n${lines(`${pad}  `)}\n${pad}${own ? "  " : ""}` }];
  } else {
    const was = code.slice(top.start!, top.end!).split("\n").map((l, i) => (i && l ? `  ${l}` : l)).join("\n");
    changes = [{ at: top.start!, drop: top.end! - top.start!, text: `<>\n${lines(`${pad}  `)}\n${pad}  ${was}\n${pad}</>` }];
  }
  const from = tag ?? seo?.name;
  return brought(insertAll(code, changes), from ? [from.split(".")[0]] : [], false);

  /** With the imports the other page has for it. */
  function brought(next: string, names: string[], effect: boolean): { code: string } | { error: string } {
    const semi = /^import .*;$/m.test(next) || !/^import /m.test(next) ? ";" : "";
    const theirs = way && projectGraph(root).files.get(way.file);
    const lines = effect ? [["useEffect", "react", "useEffect"] as const] : names.flatMap((name) => {
      const from = theirs?.facts.imports.get(name);
      if (!from) return [];
      const to = from.from.startsWith(".") ? projectGraph(root).lead(way!.file, from)?.split("#")[0] : undefined;
      return [[name, to ? importPath(file, to.replace(/\/index\.\w+$/, "")) : from.from, from.name] as const];
    });
    if (names.length && lines.length < names.length) return { error: `The other pages set theirs with ${names[0]}, which can't be brought here. Set it in the code.` };
    for (const [name, from, as] of lines) {
      const line = `import ${as === "default" ? name : `{ ${as === name ? name : `${as} as ${name}`} }`} from "${from}";`;
      const done = addImport(next, file, name, line);
      if ("error" in done) return done;
      next = done.code.replace(line, () => `import ${line.slice(7, -(from.length + 3))}${written(from, quote)}${semi}`);
    }
    return { code: next };
  }
}

const indentOf = (code: string, at: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf("\n", at - 1) + 1))![0];
/** Words between an attribute's quotes, which can't hold escapes. */
const attributeText = (code: string, words: t.Node, text: string): string | undefined => {
  if (code[words.start! - 1] !== "=" || words.type !== "StringLiteral") return;
  return /["&\\]/.test(text) ? `{${written(text)}}` : `"${text}"`;
};
