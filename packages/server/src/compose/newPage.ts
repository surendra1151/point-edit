import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import type { ElementKind, NewPage, PageItem } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { usesTailwind } from "../code/context.js";
import { projectGraph } from "../graph/graph.js";
import { appLink, fillItem, itemMarks, itemOf, linkItems } from "./itemPage.js";
import { ELEMENT_TEMPLATES, elementJsx, elementText } from "./elements.js";
import { RESERVED } from "./actions.js";
import { tagName, written } from "./literals.js";
import { ownPart } from "./ownPart.js";
import { addImport, exportKind, importLine, importPath, insertAll, type Insertion } from "./place.js";
import { bindingOf, readMenus, readPages, readRoutes, samePlace, textOf, type Group, type Route } from "./routes.js";

/**
 * A new page: its file, its route and a link to it. All three are copies of
 * what the app has: the file goes where its pages are, the route is written
 * like the one next to it and the link like the others in that menu.
 */

/** `like` is the code a copy started from: what's in there already isn't new to the app. */
export type PageFile = { file: string; after: string; create?: true; check?: true; like?: string };
export type PageWay = { files: PageFile[]; main: string; before: string; note?: string; /** The route loads the new file itself, with `import()`. */ loads?: true };

const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").split(/[^A-Za-z\d]+/).filter(Boolean);
const pascal = (name: string) => words(name).map((w) => w[0].toUpperCase() + w.slice(1)).join("");
const kebab = (name: string) => words(name).join("-").toLowerCase();
const KIND = /(Page|View|Screen|Route)$/;
/** `name` written the way `like` is: `about-us`, `aboutUs`, `AboutUs`. */
const styled = (name: string, like: string) => {
  if (/^[A-Z]/.test(like)) return name;
  const plain = kebab(name);
  if (/_/.test(like)) return plain.replace(/-/g, "_");
  return /[A-Z]/.test(like) ? name[0].toLowerCase() + name.slice(1) : plain;
};
const noExt = (file: string) => file.replace(/\.[cm]?[jt]sx?$/, "");
const indentOf = (code: string, at: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf("\n", at - 1) + 1))![0];
const startsLine = (code: string, at: number) => !code.slice(code.lastIndexOf("\n", at - 1) + 1, at).trim();
const quoted = (value: string, code: string) => written(value, (code.match(/'/g)?.length ?? 0) > (code.match(/"/g)?.length ?? 0) ? "'" : "");

/** Changes inside one node of `code`, as the node's own text. */
function rewritten(code: string, node: t.Node, changes: Insertion[]): string {
  const from = node.start!;
  return insertAll(code.slice(from, node.end!), changes.map((c) => ({ ...c, at: c.at - from })));
}
const swap = (node: t.Node, text: string): Insertion => ({ at: node.start!, drop: node.end! - node.start!, text });

/** Renames what `from` names, leaving texts, keys and other things' members alone. */
function renames(node: t.Node, from: string, to: string, /** What another file offers has the new name too. */ offered = false): Insertion[] {
  const out = new Map<number, Insertion>();
  walk(node, (n, up) => {
    if ((n.type !== "Identifier" && n.type !== "JSXIdentifier") || n.name !== from) return;
    const parent = up.at(-1);
    if (parent?.type === "JSXAttribute") return;
    if (parent?.type === "MemberExpression" && parent.property === n && !parent.computed) return;
    if (parent?.type === "ObjectProperty" && parent.key === n && !parent.shorthand && !offered) return;
    out.set(n.start!, { at: n.start!, drop: from.length, text: parent?.type === "ObjectProperty" && parent.shorthand && !offered ? `${from}: ${to}` : to });
  });
  return [...out.values()];
}

/** How the app would import `file`, going by how it imports `like` from `from`. */
function sourceFor(from: string, like: string, file: string, fromFile: string): string {
  const ext = /\.[cm]?[jt]sx?$/.exec(from)?.[0] ?? "";
  const clean = noExt(from);
  const to = noExt(file);
  const last = clean.split("/").at(-1);
  for (let at = noExt(like); at !== "." && at !== "/"; at = path.posix.dirname(at)) {
    if (path.posix.basename(at) !== last) continue;
    const rel = path.posix.relative(path.posix.dirname(at), to);
    if (rel.startsWith("..")) break;
    return `${clean.slice(0, clean.length - last!.length)}${/\/index$/.test(clean) ? rel : rel.replace(/\/index$/, "")}${ext}`;
  }
  return importPath(fromFile, file.replace(/\/index\.\w+$/, ""));
}

/** The app's own container for a page, when its pages share one. */
function container(root: string, group: Group, tailwind: boolean): { tag: string; attrs: string } {
  const seen = new Map<string, { tag: string; attrs: string; count: number }>();
  const { files } = projectGraph(root);
  for (const r of group.routes) {
    const own = r.kind === "page" && r.shows?.file && files.get(r.shows.file);
    if (!own) continue;
    const def = own.facts.defines.get(r.shows!.def === "default" ? (own.facts.exports.get("default") as { local?: string })?.local ?? "default" : r.shows!.def!);
    if (!def) continue;
    let top: t.JSXElement | undefined;
    walk(parseCode(own.code, own.file), (n, up) => {
      if (!top && n.type === "JSXElement" && n.start! >= def.start && n.end! <= def.end && up.at(-1)?.type === "ReturnStatement") top = n;
    });
    const tag = top && tagName(top.openingElement.name);
    if (!top || !tag || !/^(?:div|main|section|article)$/.test(tag)) continue;
    const look = top.openingElement.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === "className");
    const text = look?.type === "JSXAttribute" && look.value?.type === "StringLiteral" ? look.value.value : undefined;
    if (!text || /\b(?:grid|flex-row|fixed|absolute|items-center|justify-center)\b/.test(text)) continue;
    const key = `${tag} ${text}`;
    seen.set(key, { tag, attrs: ` className="${text}"`, count: (seen.get(key)?.count ?? 0) + 1 });
  }
  const best = [...seen.values()].sort((a, b) => b.count - a.count)[0];
  if (best && best.count > 1) return best;
  return { tag: "div", attrs: tailwind ? ' className="mx-auto flex min-h-60 w-full max-w-5xl flex-col gap-6 p-6"' : ' style={{ display: "flex", flexDirection: "column", gap: 24, maxWidth: 1024, minHeight: 240, margin: "0 auto", padding: 24 }}' };
}

/** What goes in the page, as lines, with the imports it needs. `own` uses the app's components where it has them. */
function content(root: string, file: string, title: string, start: NewPage["start"], group: Group, own: boolean, samples: Map<string, string>, item?: PageItem) {
  const tailwind = usesTailwind(root);
  const box = container(root, group, tailwind);
  const imports: string[] = [];
  // Looks like the headings, texts and buttons the app has.
  const plain = (kind: ElementKind, text: string, tag: string = ELEMENT_TEMPLATES[kind].tag) => {
    const sample = tailwind ? samples.get(tag) : undefined;
    const look = sample && !/\b(?:hidden|absolute|fixed|invisible|sticky)\b/.test(sample) ? sample : tag === "h1" && tailwind ? "text-3xl font-semibold text-slate-900" : undefined;
    return elementJsx({ kind, text, tag, ...(look && { className: look }) }, tailwind);
  };
  const section = tailwind ? '<section className="flex flex-col items-start gap-4">' : '<section style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 16 }}>';
  const part = (kind: ElementKind, text: string) => {
    const mine = own ? ownPart(root, kind, file, text) : null;
    if (!mine) return plain(kind, text);
    if (mine.importText) imports.push(mine.importText);
    return mine.jsx[0];
  };
  /** The item's own values go where these say. */
  const itemParts = (chosen: PageItem) =>
    itemMarks(chosen).map(([p, at]) =>
      p === "picture"
        ? `<img src="${at}" alt="PEALTPE"${tailwind ? ' className="w-full max-w-md rounded-lg object-cover"' : ' style={{ width: "100%", maxWidth: 448, borderRadius: 8 }}'} />`
        : p === "title" ? plain("heading", at, "h1") : part("text", at),
    );
  const lines =
    item ? itemParts(item)
    : start === "empty"
      ? []
      : [
          section,
          // The page's own title is its one h1, whatever a Heading of the app makes.
          `  ${plain("heading", title, "h1")}`,
          `  ${part("text", "Say what this page is about.")}`,
          `  ${part("button", "New button")}`,
          "</section>",
          tailwind && !/\b(?:gap|space-y)-/.test(box.attrs) ? section.replace("gap-4", "gap-4 pt-10") : section,
          `  ${part("heading", "New section")}`,
          `  ${part("text", "New text. Say what this part is about.")}`,
          "</section>",
        ];
  return { imports: [...new Set(imports)], box, plain, jsx: [`<${box.tag}${box.attrs}>`, ...lines.map((l) => `  ${l}`), `</${box.tag}>`] };
}

/** The new file's imports that lead to other files, seen from where it is now. */
export function moved(code: string, file: string, to: string): Insertion[] {
  if (path.posix.dirname(file) === path.posix.dirname(to)) return [];
  const out: Insertion[] = [];
  const change = (n: t.Node | null | undefined) => {
    if (n?.type !== "StringLiteral" || !/^\.\.?(?:\/|$)/.test(n.value)) return;
    const rel = path.posix.relative(path.posix.dirname(to), path.posix.join(path.posix.dirname(file), n.value)) || ".";
    out.push(swap(n, written(rel.startsWith(".") ? rel : `./${rel}`, code.slice(n.start!, n.end!))));
  };
  walk(parseCode(code, file), (n) => {
    if (n.type === "ImportDeclaration" || n.type === "ExportAllDeclaration" || n.type === "ExportNamedDeclaration") change(n.source);
    if (n.type === "CallExpression" && n.callee.type === "Import") change(n.arguments[0]);
    if (n.type === "ImportExpression") change(n.source);
  });
  return out;
}

const NEEDS = "This needs a name and an address, such as About and /about.";

export function newPage(root: string, page: NewPage, /** What the app's own headings, texts and buttons look like, by tag. */ samples = new Map<string, string>()): PageWay[] | { error: string } {
  const title = elementText({ kind: "text", text: String(page.name ?? "").trim().slice(0, 60) });
  if (!String(page.name ?? "").trim() || typeof page.address !== "string") return { error: NEEDS };
  const routes = readRoutes(root);
  const now = readPages(root);
  if (now.why) return { error: now.why };
  const [groupId, wrapped] = String(page.place).split("@");
  const group = routes.groups.find((g) => g.id === groupId);
  if (!group || !now.places.some((p) => p.id === page.place)) return { error: "The app's routes changed meanwhile. Open New page again." };

  let address = `/${page.address.trim().replace(/^[#/]+|\/+$/g, "")}`;
  if (routes.base && routes.base !== "vite" && address.startsWith(`${routes.base}/`)) address = address.slice(routes.base.length);
  const start = group.address === "/" ? "/" : `${group.address}/`;
  if (address !== group.address && !address.startsWith(start)) return { error: `Pages there start with ${group.address}. Pick another address, or show the page somewhere else.` };
  let own = address.slice(start.length);
  const item = page.start === "item" ? itemOf(page.item) : undefined;
  if (page.start === "item" && !item) return { error: "Pick the data this page shows one of." };
  const files_ = group.holds === "files";
  let param = "";
  if (item) {
    const parts = own.split("/").filter((p) => /^[:$]/.test(p));
    if (parts.length !== 1 || !/^[:$][A-Za-z_]\w*$/.test(parts[0]) || /[:$*]/.test(group.address)) return { error: "The address needs one part that says which item, such as /products/:id." };
    param = parts[0].slice(1);
    if (RESERVED.test(param)) return { error: `${param} can't be used in code. Call that part something else, such as :id.` };
    // As the app's own routes write it.
    own = own.replace(/[:$](?=\w+)/, files_ ? "$" : ":");
    address = `${start}${own}`;
  } else if (/[:$*?]/.test(own)) return { error: "An address with a part that changes, such as :id, is for a page that shows one of many. Pick “A page for each item”." };
  if (own && !/^[\w.~-]+(?:\/[\w.~-]+)*$/.test(item ? own.replace(/[:$]/, "") : own)) return { error: "An address can have letters, numbers and dashes, such as /about-us." };
  const taken = routes.groups.flatMap((g) => g.routes).find((r) => (r.kind === "page" || r.kind === "redirect") && samePlace(r.address, address) && !/\?/.test(r.address));
  if (taken) return { error: taken.kind === "redirect" ? `${address} sends people to another page already. Pick another address.` : `${address} is a page already. Pick another address.` };

  const { files } = projectGraph(root);
  const usable = (r: Route) => r.kind === "page" && !!r.shows?.file && !!r.shows.binding && r.shows.binding.kind !== "own" && r.shows.binding.name !== "*" && r.shows.file !== r.file;
  const same = group.routes.filter((r) => usable(r) && r.around.join(">") === (wrapped ?? ""));
  const others = routes.groups.filter((g) => g.holds === group.holds).flatMap((g) => g.routes).filter(usable);
  /** The one most like the rest: from the folder most of the pages are in. */
  const typical = (from: Route[]) => {
    // Most are waited for in the same way; one may be wrapped in something of its own.
    const wraps = (r: Route) => {
      const text = files.get(r.file)!.code.slice(r.node!.start!, r.node!.end!);
      return (text.match(/<[A-Z][\w.]*(?:\s[^<>]*)?>/g) ?? []).filter((x) => !/Route\b/.test(x) && !x.endsWith("/>")).join("");
    };
    const folder = (r: Route) => path.posix.dirname(r.shows!.file!).replace(new RegExp(`/${r.shows!.name}$`), "");
    const score = (r: Route) => from.filter((x) => folder(x) === folder(r)).length * 4 + (r.node ? from.filter((x) => x.node && wraps(x) === wraps(r)).length * 4 : 0) + (r.address.includes(":") ? 0 : 2) + (r.props.has("index") || r.address === "/" ? 0 : 1);
    return [...from].sort((a, b) => score(b) - score(a))[0];
  };
  const like = typical(same) ?? (wrapped ? undefined : typical(others));
  if (wrapped && !like) return { error: `Pages there are shown inside ${wrapped.replace(/>/g, ", ")} in a way that can't be copied. Add the page in the code.` };

  const copied = page.start === "copy" ? routes.groups.flatMap((g) => g.routes).find((r) => r.kind === "page" && r.address === page.copy) : undefined;
  if (page.start === "copy" && !now.pages.some((p) => p.copy && p.address === page.copy)) return { error: "That page can't be copied. Pick another one to start from." };

  // ── The name and the file ──
  let name = pascal(String(page.name));
  if (!/^[A-Z]/.test(name)) name = pascal(own);
  if (!/^[A-Z]/.test(name)) return { error: "Start the name with a letter from A to Z, such as About." };
  const suffix = like && KIND.exec(like.shows!.name)?.[1];
  if (suffix && !KIND.test(name)) name += suffix;
  const homes = group.holds === "files" ? undefined : like;
  const model = homes?.shows?.file;
  const here = files.get(group.file)!;
  const fileFor = (n: string) => {
    if (!model) {
      const folder = ["src/pages", "src/views", "src/screens", "pages"].find((f) => fs.existsSync(path.join(root, f))) ?? path.posix.join(path.posix.dirname(group.file), "pages");
      return `${folder}/${n}${/\.[jt]sx$/.exec(group.file)?.[0] ?? (/\.ts$/.test(group.file) ? ".tsx" : ".jsx")}`;
    }
    const ext = path.posix.extname(model);
    const dir = path.posix.dirname(model);
    const stem = path.posix.basename(model, ext);
    const plain = (x: string) => x.replace(/[-_.]/g, "").toLowerCase();
    const shown = homes!.shows!.name;
    const says = (x: string) => plain(x) === plain(shown) || plain(x) === plain(shown.replace(KIND, ""));
    const as = (x: string) => {
      const bare = n.replace(KIND, "");
      const dotted = /\.(page|view|screen|route)$/i.exec(x)?.[0];
      return dotted ? styled(bare, x.slice(0, -dotted.length)) + dotted : styled(/(?:page|view|screen|route)$/i.test(x) || !suffix ? n : bare, x);
    };
    const parent = path.posix.basename(dir);
    // A folder for each page: `About/index.tsx`, `About/About.tsx`.
    if (stem === "index" || (parent && plain(parent) === plain(stem) && says(parent))) return `${path.posix.dirname(dir)}/${as(parent)}/${stem === "index" ? "index" : as(stem)}${ext}`;
    return `${dir}/${as(stem)}${ext}`;
  };
  const exists = (file: string) => {
    if (fs.existsSync(path.join(root, file))) return true;
    const lower = file.toLowerCase();
    return [...files.keys()].some((f) => f.toLowerCase() === lower);
  };
  const named = (n: string) => new RegExp(`(?<![\\w$."'\`/-])${n}(?![\\w$-])`).test(here.code) && (!!bindingOf(parseCode(here.code, here.file), n) || here.facts.imports.has(n));
  let file = "";
  if (group.holds !== "files") {
    const free = [name, ...(KIND.test(name) ? [] : [`${name}Page`])].find((n) => !named(n) && !exists(fileFor(n)));
    if (!free) return { error: `There's a ${name} already. Pick another name.` };
    name = free;
    file = fileFor(name);
  }

  // ── The page ──
  const source = copied?.shows?.file ? files.get(copied.shows.file)! : undefined;
  // Its exports are its own: a copy doesn't take them away from anyone.
  const unexported = source?.code.replace(/^export (?:default )?/gm, "") ?? "";
  const loaded = like?.shows?.binding;
  // What the route will ask the file for.
  const offers: "default" | "named" | "Component" =
    loaded && like?.file === group.file && loaded.kind !== "import"
      ? loaded.name === "default" ? "default" : loaded.kind === "inside" && loaded.name === "Component" ? "Component" : "named"
      : like ? (exportKind(files.get(like.shows!.file!)!.code, like.shows!.file!, like.shows!.def === "default" ? like.shows!.name : like.shows!.def!) ?? "default") : "default";
  const madeCopy = (to: string, more: (ast: t.File) => Insertion[] = () => []): string | { error: string } => {
    const from = source!;
    const ast = parseCode(from.code, from.file);
    const exported = from.facts.exports.get(copied!.shows!.def ?? "default");
    const was = exported && "local" in exported ? exported.local : copied!.shows!.def!;
    if (was !== "default" && new RegExp(`\\b${name}\\b`).test(from.code)) return { error: `${from.file} uses the name ${name} for something else. Pick another name.` };
    const changes = [...(was === "default" ? [] : renames(ast.program, was, name)), ...moved(from.code, from.file, to), ...more(ast)];
    let code = insertAll(from.code, changes);
    const has = exportKind(code, to, name) ?? (was === "default" ? "default" : null);
    if (offers === "named" && has === "default") code = code.replace(/export default (?=(?:async )?function|class)/, "export ").replace(new RegExp(`\\n*export default ${name};?`), `\n\nexport { ${name} };`);
    if (offers === "default" && has === "named") code = `${code.trimEnd()}\n\nexport default ${name};\n`;
    if (offers === "Component" && !/\bComponent\b/.test(code)) code = `${code.trimEnd()}\n\nexport { ${name} as Component };\n`;
    return code;
  };
  const semi = !/^import .*["']$/m.test(here.code);
  const tidy = (code: string) => {
    let out = quoted("x", here.code) === "'x'" ? code.replace(/^(import .* from )"([^"']+)"/gm, "$1'$2'") : code;
    if (!semi) out = out.replace(/;$/gm, "");
    return out;
  };
  const written_ = (jsx: string[], head: string) => tidy(`${head}function ${name}() {\n  return (\n${jsx.map((l) => `    ${l}`).join("\n")}\n  );\n}\n`);
  const pageCode = (own: boolean): string | { error: string } => {
    if (source) return madeCopy(file);
    const { imports, jsx } = content(root, file, title, page.start, group, own, samples, item);
    const body = written_(jsx, offers === "default" ? "export default " : "export ");
    return tidy([...imports, ...(imports.length ? [""] : [])].join("\n") + (imports.length ? "\n" : "")) + body + (offers === "Component" ? tidy(`\nexport { ${name} as Component };\n`) : "");
  };

  // ── A route with a file of its own ──
  if (group.holds === "files") {
    const beside = group.routes.find((r) => r.kind === "page" && r.address !== group.address) ?? group.routes[0] ?? routes.groups.find((g) => g.holds === "files")!.routes[0];
    const theirs = files.get(beside.file)!;
    const flat = beside.id!.split("/").filter(Boolean).length > 1 && path.posix.basename(noExt(beside.file)).split(".").length > 1;
    const all = [...files.keys()];
    const top = all.find((f) => /(?:^|\/)__root\.[jt]sx$/.test(f));
    const depth = beside.id!.replace(/\/$/, "/index").split("/").filter(Boolean).length;
    const base = top ? path.posix.dirname(top) : beside.file.split("/").slice(0, flat ? -1 : -depth).join("/");
    const parent = group.id.slice("files#".length);
    const id = `${parent}/${own}`;
    file = `${base}/${id.slice(1).replace(/\//g, flat ? "." : "/")}${path.posix.extname(beside.file)}`;
    if (exists(file)) return { error: `${file} is there already. Pick another address.` };
    if (source && copied!.shows!.file !== copied!.file) return { error: "That page's route only shows a component from another file, so it can't be copied yet. Start from another page." };
    const call = /\b(create\w*FileRoute)\(/.exec(theirs.code)![1];
    const made = (own: boolean): string | { error: string } => {
      if (source)
        return madeCopy(file, (ast) => {
          const out: Insertion[] = [];
          walk(ast, (n) => {
            if (n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === call && n.arguments[0]) out.push(swap(n.arguments[0], written(id, source.code.slice(n.arguments[0].start!, n.arguments[0].end!))));
          });
          return out;
        });
      const { imports, jsx } = content(root, file, title, page.start, group, own, samples, item);
      const from = theirs.facts.imports.get(call)?.from ?? "@tanstack/react-router";
      return tidy(`${[`import { ${call} } from "${from}";`, ...imports].join("\n")}\n\nexport const Route = ${call}(${quoted(id, theirs.code)})({\n  component: ${name},\n});\n\n`) + written_(jsx, "");
    };
    return waysOf(made, () => ({}), file, unexported);
  }

  // ── The route, next to the others ──
  const code = here.code;
  const at = (() => {
    const inSwitch = group.node?.type === "JSXElement" && tagName(group.node.openingElement.name) === "Switch";
    const catches = (r: Route) => {
      if (r.kind === "catch") return true;
      if (r.kind !== "page" && r.kind !== "redirect") return false;
      const [mine, theirs] = [address.split("/"), r.address.split("/")];
      const fits = theirs.every((p, i) => /^[:$]/.test(p) || p.toLowerCase() === mine[i]?.toLowerCase());
      if (mine.length === theirs.length && fits) return true;
      // Where the first that fits wins, `/` fits everything unless it says `exact`.
      return inSwitch && !r.props.has("exact") && (r.address === "/" || (mine.length > theirs.length && fits));
    };
    const first = group.routes.find(catches);
    const last = [...group.routes].reverse().find((r) => r.kind === "page") ?? group.routes.at(-1)!;
    return first ? { before: true, node: first.node! } : { before: false, node: last.node! };
  })();
  const base = at.node;
  const model_ = like?.file === group.file ? like : undefined;
  const shares = (key: string) => {
    const texts = group.routes.filter((r) => r.kind === "page").map((r) => r.props.get(key)).map((v) => (v === true ? "true" : v ? code.slice(v.start!, v.end!) : ""));
    return texts.length > 1 && texts.every((x) => x === texts[0]);
  };
  const newFrom = (old: string) => sourceFor(old, like!.shows!.file!, file, group.file);
  const absolute = group.routes.some((r) => /^\/./.test(textOf(r.props.get("path")) ?? ""));
  const slash = !group.nested && group.address === "/" && group.routes.every((r) => !/^\w/.test(textOf(r.props.get("path")) ?? ""));
  const pathText = absolute || slash ? address : own;
  const lines: string[] = [];
  const extra: Insertion[] = [];
  let route: string;
  if (model_) {
    const { node, shows } = model_ as Required<Pick<Route, "node" | "shows">>;
    const binding = shows.binding!;
    const changes: Insertion[] = binding.name === "Component" ? [] : renames(node, shows.name, name, binding.kind === "inside" && binding.name !== "default");
    const isObject = node.type === "ObjectExpression";
    // The page's own settings aren't the new one's, unless it's a copy.
    const settings = shows.tag?.attributes ?? [];
    const tag = copied?.shows?.tag;
    const bring = tag && copied!.file === group.file && tag.attributes.length ? ` ${code.slice(tag.attributes[0].start!, tag.attributes.at(-1)!.end!)}` : "";
    if (shows.tag) {
      const from = shows.tag.name.end!;
      if (settings.length) changes.push({ at: from, drop: settings.at(-1)!.end! - from, text: bring });
      else if (bring) changes.push({ at: from, text: bring });
    }
    const parts = isObject ? node.properties : node.openingElement.attributes;
    let hasPath = false;
    for (const [i, p] of parts.entries()) {
      const key = p.type === "ObjectProperty" || p.type === "ObjectMethod" ? (p.key.type === "Identifier" ? p.key.name : p.key.type === "StringLiteral" ? p.key.value : "") : p.type === "JSXAttribute" ? String(p.name.name) : "";
      const value = model_.props.get(key);
      const text = textOf(value);
      if (key === "path" && value && value !== true) {
        hasPath = true;
        changes.push(swap(value, written(pathText, code.slice(value.start!, value.end!))));
      } else if (key === "index") {
        hasPath = true;
        changes.push(swap(p, isObject ? `path: ${quoted(pathText, code)}` : `path="${pathText}"`));
      } else if (["element", "component", "Component", "render", "lazy", "exact", "strict", "end"].includes(key)) continue;
      else if (/^(?:title|label|name|text|breadcrumb)$/i.test(key) && text !== undefined && value && value !== true)
        changes.push(swap(value, written(/^[a-z][a-z\d-]*$/.test(text) ? kebab(title) || kebab(name) : title, code.slice(value.start!, value.end!))));
      else if (!shares(key)) {
        // Its data, its id: not the new page's. With the comma or space around it.
        const next = parts[i + 1];
        const before = parts[i - 1];
        if (next) changes.push({ at: p.start!, drop: next.start! - p.start!, text: "" });
        else if (before) changes.push({ at: before.end!, drop: p.end! - before.end!, text: "" });
      }
    }
    if (!hasPath) return { error: `The routes in ${group.file} are written in a way that can't be copied. Add the page there in the code.` };
    if (binding.kind === "inside")
      walk(node, (n) => {
        const arg = n.type === "CallExpression" && n.callee.type === "Import" ? n.arguments[0] : n.type === "ImportExpression" ? n.source : undefined;
        if (arg?.type === "StringLiteral" && arg.value === binding.from) changes.push(swap(arg, written(newFrom(arg.value), code.slice(arg.start!, arg.end!))));
      });
    // One inside another would be changed twice.
    const outer = changes.filter((c) => !changes.some((o) => o !== c && o.at <= c.at && o.at + (o.drop ?? 0) >= c.at + (c.drop ?? 0) && (o.drop ?? 0) > (c.drop ?? 0)));
    route = rewritten(code, node, outer).split("\n").map((l, i) => {
      const was = indentOf(code, node.start!);
      return i && l.startsWith(was) ? indentOf(code, base.start!) + l.slice(was.length) : l;
    }).join("\n");
    if (binding.kind === "lazy") {
      const statement = binding.statement!;
      const changes = renames(statement, shows.name, name);
      walk(statement, (n) => {
        const arg = n.type === "CallExpression" && n.callee.type === "Import" ? n.arguments[0] : n.type === "ImportExpression" ? n.source : undefined;
        if (arg?.type === "StringLiteral" && arg.value === binding.from) changes.push(swap(arg, written(newFrom(arg.value), code.slice(arg.start!, arg.end!))));
        // `.then((m) => ({ default: m.Home }))`
        if (n.type === "MemberExpression" && n.property.type === "Identifier" && n.property.name === binding.name && binding.name !== "default") changes.push(swap(n.property, name));
      });
      extra.push({ at: statement.end!, text: `\n${rewritten(code, statement, changes)}` });
    }
    if (binding.kind === "import") lines.push(importLine(name, offers === "default" ? "default" : "named", newFrom(binding.from!)));
  } else {
    const some = group.routes.concat(routes.groups.flatMap((g) => g.routes)).find((r) => r.node && r.node.type === base.type && ["element", "component", "Component"].some((k) => r.props.has(k)));
    const key = ["element", "component", "Component"].find((k) => some?.props.has(k)) ?? "element";
    const value = key === "element" ? `<${name} />` : name;
    route = base.type === "ObjectExpression" ? `{ path: ${quoted(pathText, code)}, ${key}: ${value} }` : `<${tagName(base.openingElement.name)} path="${pathText}" ${key}={${value}} />`;
    lines.push(importLine(name, offers === "default" ? "default" : "named", like ? sourceFor(like.shows!.binding!.from!, like.shows!.file!, file, group.file) : importPath(group.file, file)));
    if (like && /^\./.test(like.shows!.binding!.from!)) lines.splice(0, 1, importLine(name, offers === "default" ? "default" : "named", importPath(group.file, file.replace(/\/index\.\w+$/, ""))));
  }
  const comma = base.type === "ObjectExpression" ? "," : "";
  const gap = startsLine(code, base.start!) ? `\n${indentOf(code, base.start!)}` : comma ? " " : "";
  extra.push(at.before ? { at: base.start!, text: `${route}${comma}${gap}` } : { at: base.end!, text: `${comma}${gap}${route}` });

  return waysOf(pageCode, (menu) => {
    const edits = new Map<string, Insertion[]>([[group.file, [...extra]]]);
    if (menu) edits.set(menu.file, [...(edits.get(menu.file) ?? []), ...menu.insertions]);
    return Object.fromEntries(
      [...edits].map(([f, changes]) => {
        let after = insertAll(files.get(f)!.code, changes);
        if (f === group.file)
          for (const line of lines) {
            const added = addImport(after, f, name, line);
            if ("error" in added) return [f, added.error];
            // As the file writes its imports.
            after = added.code.replace(line, tidy(line));
          }
        return [f, after];
      }),
    );
  }, group.file, code);

  /** With the app's own parts and the link first; without them when that wouldn't pass. */
  function waysOf(made: (own: boolean) => string | { error: string }, rest: (menu?: { file: string; insertions: Insertion[] }) => Record<string, string>, main: string, before: string): PageWay[] | { error: string } {
    const link: { file: string; insertions: Insertion[]; bring?: { name: string; line: string }; note?: string } | { error: string } | undefined = item?.link
      ? linkItems(root, item, address, usesTailwind(root), (f) => appLink(root, f, routes))
      : page.menu && !item ? menuLink() : undefined;
    if (link && "error" in link) return { error: link.error };
    const out: PageWay[] = [];
    for (const menu of link ? [link, undefined] : [undefined])
      for (const own of source || page.start === "empty" ? [true] : [true, false]) {
        const skeleton = made(own);
        if (typeof skeleton !== "string") return skeleton;
        const codes = item ? filled(skeleton) : [{ code: skeleton }];
        if ("error" in codes) return codes;
        for (const { code: after, note: said } of codes) {
          const changed = rest(menu);
          if (menu && !changed[menu.file]) changed[menu.file] = insertAll(files.get(menu.file)!.code, menu.insertions);
          if (menu && link && "bring" in link && link.bring) {
            const added = addImport(changed[menu.file], menu.file, link.bring.name, tidy(link.bring.line));
            if ("error" in added) continue;
            changed[menu.file] = added.code;
          }
          const notes = [said, menu?.note, link && !menu ? (item ? "The links to it couldn't be added. Add them yourself after this." : "The link in the menu couldn't be added. Add it yourself after this.") : undefined, wrapped ? `Like the pages next to it, it's shown inside ${wrapped.replace(/>/g, ", ")}.` : undefined].filter(Boolean);
          out.push({ files: [{ file, after, create: true, check: true, ...(source && { like: unexported }) }, ...Object.entries(changed).map(([f, after]) => ({ file: f, after }))], main, before, ...(notes.length && { note: notes.join(" ") }), ...(loaded && loaded.kind !== "import" && main !== file && like?.file === main && { loads: true as const }) });
        }
      }
    return out;
  }

  /** The page with its item in it. */
  function filled(skeleton: string) {
    const { box, plain } = content(root, file, title, "empty", group!, false, samples);
    const above = address.slice(0, address.search(/\/[:$]/)) || "/";
    const list = now.pages.find((p) => p.address === above && above !== "/");
    const home = now.pages.find((p) => p.address === "/");
    const back = list ? { address: above, label: `Back to ${words(above.split("/").at(-1)!).join(" ").toLowerCase()}` } : home && { address: "/", label: "Back to the start" };
    const done = fillItem({ root, file, code: skeleton, name, item: item!, param, routesFile: group!.file, own: files_, box, heading: (x) => plain("heading", x, "h1"), text: (x) => plain("text", x), ...(back && { back }), link: appLink(root, file, routes) });
    return "error" in done ? done : done.map((d) => ({ ...d, code: tidy(d.code) }));
  }

  function menuLink(): { file: string; insertions: Insertion[]; note?: string } | { error: string } {
    const menu = readMenus(root, now.pages.map((p) => p.address)).find((m) => m.id === page.menu);
    if (!menu) return { error: "That menu changed meanwhile. Open New page again." };
    const { code } = files.get(menu.file)!;
    const item = [...menu.items].reverse().find((i) => i.to !== "/") ?? menu.items.at(-1)!;
    const last = menu.items.at(-1)!;
    const old = textOf(item.address)!;
    const to = (text: string) => (text.endsWith(item.to) ? text.slice(0, text.length - item.to.length) + address : address.slice(1));
    const changes: Insertion[] = [];
    let icon = false as boolean;
    const slug = kebab(title) || kebab(name);
    /** What an item says besides its words and address. */
    const setting = (key: string, value: t.Node) => {
      const like = code.slice(value.start!, value.end!);
      if (/icon|image|img|avatar|colou?r|class|variant|type|target|rel|style/i.test(key)) return;
      if (/^(?:id|key|slug|value)$/.test(key)) {
        if (value.type === "StringLiteral" && !value.value.startsWith("/")) return swap(value, written(slug, like));
        if (value.type !== "NumericLiteral") return;
        const ids = menu.items.flatMap((i) => (i.node.type === "ObjectExpression" ? i.node.properties : [])).flatMap((p) => (p.type === "ObjectProperty" && p.key.type === "Identifier" && p.key.name === key && p.value.type === "NumericLiteral" ? [p.value.value] : []));
        return swap(value, String(Math.max(...ids) + 1));
      }
      if (/^(?:is)?(?:selected|active|current)$/i.test(key) && !like.includes(old)) return swap(value, "false");
      if (value.type === "ArrayExpression" && value.elements.length && value.elements.every((e) => e?.type === "StringLiteral")) return swap(value, "[]");
      if (value.type === "StringLiteral" && value.value && !/[/#.]/.test(value.value.replace(/\.$/, "")) && /^(?:label|title|name|text|caption|description|subtitle|summary|tooltip|alt)$/i.test(key))
        return swap(value, written(value.value === value.value.toUpperCase() && /[A-Z]{2}/.test(value.value) ? title.toUpperCase() : title, like));
    };
    if (item.node.type === "ObjectExpression")
      for (const p of item.node.properties)
        if (p.type === "ObjectProperty" && p.key.type === "Identifier" && p.value !== item.words && p.value !== item.address) {
          const change = setting(p.key.name, p.value);
          if (change) changes.push(change);
        }
    walk(item.node, (n, up) => {
      const parent = up.at(-1);
      if (n === item.words) {
        changes.push(n.type === "JSXText" ? { at: n.start! + n.value.indexOf(item.says), drop: item.says.length, text: title } : parent?.type === "JSXAttribute" ? swap(n, `"${title.replace(/"/g, "&quot;")}"`) : swap(n, written(title, code.slice(n.start!, n.end!))));
        return;
      }
      if (n.type === "StringLiteral" && (n === item.address || n.value === old)) changes.push(swap(n, parent?.type === "JSXAttribute" ? `"${to(n.value)}"` : written(to(n.value), code.slice(n.start!, n.end!))));
      else if (n.type === "TemplateLiteral" && n === item.address) changes.push(swap(n, `\`${to(old)}\``));
      else if (n.type === "StringLiteral" && parent?.type === "JSXAttribute" && /^(?:key|id|value)$/.test(String(parent.name.name))) changes.push(swap(n, `"${slug}"`));
      if (n.type === "JSXAttribute" && n.name.name === "aria-current" && n.value?.type === "StringLiteral") changes.push({ at: n.start! - 1, drop: n.end! - n.start! + 1, text: "" });
      if ((n.type === "ObjectProperty" && n.key.type === "Identifier" && /icon/i.test(n.key.name)) || (n.type === "JSXAttribute" && /icon/i.test(String(n.name.name))) || (n.type === "JSXElement" && n !== item.node && /^svg$|Icon$/.test(tagName(n.openingElement.name)))) icon = true;
    });
    const text = rewritten(code, item.node, changes);
    const comma = item.node.type === "ObjectExpression" ? "," : "";
    const gap = startsLine(code, last.node.start!) ? `\n${indentOf(code, last.node.start!)}` : comma ? " " : "";
    return { file: menu.file, insertions: [{ at: last.node.end!, text: `${comma}${gap}${text}` }], ...(icon && { note: `Its link in ${menu.name} has the icon of “${item.says}”: change it if you like.` }) };
  }
}
