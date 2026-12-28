import type * as t from "@babel/types";
import { ITEM_PARTS, matchNames, type ItemList, type ItemPart, type ItemSource, type PageItem } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { projectGraph, type SourceFile } from "../graph/graph.js";
import { projectPages } from "../graph/ways.js";
import { Change, find, free, isTs, type Fail } from "./actions.js";
import { fieldsIn, ID, itemName } from "./fill.js";
import { attributeName, attributesOf, bare, literalOf, tagName } from "./literals.js";
import { importLine, importPath, type Insertion } from "./place.js";
import { inside, reading, shapesAt, type Shape } from "./shapes.js";
import { exported, needOf, waysToBring, type Found } from "./sources.js";

/**
 * A page for one of many: `/products/:id`. The address says which one, and
 * it's got the way the app gets its data: asked for by itself, or looked up in
 * the list the app has. What goes wrong is part of the page: it's still
 * coming, it couldn't be loaded, or there's no such item.
 */

const KEYED = /^(?:[a-z]\w*)?(?:id|Id|ID|slug|Slug|uuid|sku|handle)$/;
const ASIDE = /(?:^|\.)(?:error|params?|meta|pagination|status|options)(?:\.|$)/i;
const plainKey = (kind: string) => kind === "text" || kind === "number";

/** What of an item can be in an address, the likeliest first. */
const keysOf = (item: Shape) => {
  const fields = (item.fields ?? []).filter((f) => plainKey(f.kind) && !f.maybe);
  return [...new Set(ID.flatMap((r) => fields.filter((f) => r.test(f.name))))];
};
type Held = { source: Found; gives: ItemSource["gives"]; at: string; item: Shape; keys: { name: string; field?: string; kind: string }[] };

/** Where the items are in what a source gives. */
function heldBy(source: Found): Held[] {
  const { needs, why } = needOf(source.takes);
  if (why) return [];
  if (needs) {
    if (source.kind === "value" || !KEYED.test(needs.name) || !plainKey(needs.kind)) return [];
    // The first that has something to tell it by: a query's own state hasn't.
    const [one] = inside(source.shape, (s) => s.kind === "other" && !s.takes && keysOf(s).length > 0 && fieldsIn(s).length > 1).filter((l) => !ASIDE.test(l.path));
    if (!one) return [];
    const keys = keysOf(one.shape);
    const field = keys.find((k) => k.name === needs.name) ?? (/slug/i.test(needs.name) ? keys.find((k) => /slug/i.test(k.name)) : /sku/i.test(needs.name) ? keys.find((k) => /sku/i.test(k.name)) : keys.find((k) => /^_?id$|^uuid$/i.test(k.name)));
    return [{ source, gives: "one", at: one.path, item: one.shape, keys: [{ name: field?.name ?? needs.name, ...(field && { field: field.name }), kind: needs.kind }] }];
  }
  // Something with functions beside its lists does things, such as a router: it isn't data. Nor is what's too big to be read to the end.
  const unread = (f: Shape) => f.kind === "other" && !f.fields && !f.is && !f.any && !f.maybe;
  if (source.kind === "value" && source.shape.fields?.some((f) => f.takes || unread(f))) return [];
  return inside(source.shape, (s) => s.kind === "list" && Boolean(s.item)).flatMap((l): Held[] => {
    const item = l.shape.item!;
    const keys = keysOf(item);
    if (!keys.length || fieldsIn(item).length < 2 || ASIDE.test(l.path)) return [];
    return [{ source, gives: "list", at: l.path, item, keys: keys.map((k) => ({ name: k.name, field: k.name, kind: k.kind })) }];
  });
}

const spaced = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
const nounFor = ({ source, at, gives }: Held) => itemName(source, gives === "one" && /^(?:data|item|result|record|value)$/.test(at.split(".").at(-1)!) ? "" : at);
const nounIn = (h: Held) => {
  if (h.gives === "list") return nounFor(h);
  // `useProduct` gives a product already.
  const last = h.at.split(".").at(-1)!;
  if (last && !/^(?:data|item|result|record|value|entry)$/.test(last)) return last;
  const words = h.source.name.replace(/^(?:use|get|fetch|load|find|query|read)(?=[A-Z])/, "").replace(/(?:Query|Data|Store|Details?)$/, "").replace(/By[A-Z]\w*$/, "");
  return words && /^[A-Z]/.test(words) ? words[0].toLowerCase() + words.slice(1) : "item";
};

/** Values the project's own list has, for a page to open with. */
function valuesOf(root: string, { source, at }: Held, key: string): string[] {
  const own = source.kind === "value" && source.file ? projectGraph(root).files.get(source.file) : undefined;
  if (!own) return [];
  const out: string[] = [];
  walk(parseCode(own.code, own.file), (n) => {
    if (n.type !== "VariableDeclarator" || n.id.type !== "Identifier" || n.id.name !== source.name) return;
    let list = bare(n.init);
    for (const step of at ? at.split(".") : []) list = list?.type === "ObjectExpression" ? bare(valueIn(list, step)) : undefined;
    if (list?.type === "ArrayExpression")
      for (const e of list.elements.slice(0, 20)) {
        const item = bare(e as t.Node);
        const value = item?.type === "ObjectExpression" ? literalOf(bare(valueIn(item, key))) : undefined;
        if (value !== undefined && String(value)) out.push(String(value));
      }
    return true;
  });
  return out;
}
const valueIn = (o: t.ObjectExpression, key: string) => o.properties.find((p): p is t.ObjectProperty => p.type === "ObjectProperty" && ((p.key.type === "Identifier" && p.key.name === key) || (p.key.type === "StringLiteral" && p.key.value === key)))?.value;

const CALLED: Record<ItemPart, string[]> = { picture: ["image", "thumbnail"], title: ["title", "name"], text: ["description"], detail: ["price"] };

/** The address of a picture, by its name: not its colour, nor the name of an icon. */
const isPicture = (path: string) => {
  const words = path.split(".").at(-1)!.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z\d]+/);
  return words.some((w) => /^(?:image|img|picture|photo|avatar|thumbnail|thumb|cover|logo|poster|banner|src)$/.test(w)) && !/^(?:alt|colou?r|id|name|caption|width|height|size|type|position)$/.test(words.at(-1)!);
};
/** What a page for one item could show. The ones that give just the item come first. */
export function readItems(root: string): ItemSource[] {
  return exported(root)
    .flatMap(heldBy)
    .map((h): ItemSource => {
      const fields = fieldsIn(h.item);
      const names = fields.filter((f) => !ID.some((r) => r.test(f.path))).map((f) => f.path);
      const texts = new Set(fields.filter((f) => f.kind !== "number").map((f) => f.path));
      const fits: ItemSource["fits"] = matchNames(ITEM_PARTS.map((id) => ({ id, called: CALLED[id] })), names);
      if (fits.picture && !(texts.has(fits.picture) && isPicture(fits.picture))) delete fits.picture;
      if (!fits.picture) {
        const picture = names.find((n) => texts.has(n) && isPicture(n) && !Object.values(fits).includes(n));
        if (picture) fits.picture = picture;
      }
      fits.title ??= names.find((n) => texts.has(n) && !Object.values(fits).includes(n)) ?? h.keys[0].field;
      return {
        id: h.source.id, name: h.source.name, ...(h.source.file && { file: h.source.file }), gives: h.gives, at: h.at, noun: spaced(nounIn(h)),
        keys: h.keys.map((k) => {
          const values = valuesOf(root, h, k.name);
          return { name: k.name, ...(values.length && { values }) };
        }),
        fields, fits,
      };
    })
    .sort((a, b) => Number(b.gives === "one") - Number(a.gives === "one"));
}
const heldAs = (root: string, source: string, at: string) => exported(root).filter((f) => f.id === source).flatMap(heldBy).find((h) => h.at === at);
const GONE = "That data isn't in the project any more. Pick it again.";

// ── The page ─────────────────────────────────────────────────────────────────

const mark = (part: string) => `PE${part.toUpperCase()}PE`;
/** What the page's code has where the item goes. It's never written. */
export const itemMarks = (item: PageItem) => ITEM_PARTS.filter((p) => item.shows[p] !== undefined).map((p) => [p, mark(p)] as const);

/** How the app's pages read the changing part of their address. The best guess first. */
function paramWays(root: string, file: string, name: string, local: string, routesFile: string, own: boolean, needed: boolean): { line: string; bring?: { name: string; line: string } }[] {
  const taken = name === local ? name : `${name}: ${local}`;
  const take = `const { ${taken}${needed ? ' = ""' : ""} } = `;
  if (own) return [{ line: `const { ${taken} } = Route.useParams();` }];
  const graph = projectGraph(root);
  let hook = "useParams";
  let bring: { name: string; line: string } | undefined;
  for (const f of graph.files.values()) {
    const used = [...f.code.matchAll(/\b(?:const|let) \{[^}=]*\} = (use\w*Params)\b/g)].map((m) => m[1]).find((n) => !/Search/.test(n));
    const from = used && f.facts.imports.get(used);
    if (!used || !from) continue;
    hook = used;
    const to = from.from.startsWith(".") ? graph.lead(f.file, from)?.split("#")[0] : undefined;
    const source = to && !to.startsWith("pkg:") ? importPath(file, to.replace(/\/index\.\w+$/, "")) : from.from;
    if (from.from.startsWith(".") && source === from.from && !to) continue;
    bring = { name: used, line: from.name === "default" ? importLine(used, "default", source) : importLine(from.name, "named", source).replace(`{ ${from.name} }`, from.name === used ? `{ ${used} }` : `{ ${from.name} as ${used} }`) };
    break;
  }
  if (!bring) {
    const imports = [...(graph.files.get(routesFile)?.facts.imports ?? [])];
    const router = imports.find(([n, i]) => /^(?:Routes|Route|Switch|BrowserRouter|HashRouter|RouterProvider|RouteObject|useRoutes|create\w*Router?)$/.test(n) && !i.from.startsWith("."))?.[1].from ?? projectPages(root).link?.from;
    if (!router) return [];
    bring = { name: hook, line: importLine(hook, "named", router) };
  }
  return [
    { line: `${take}${hook}();`, bring },
    // Ones that have to be told what's in the address. Only types can say so.
    ...(isTs(file) ? [{ line: `${take}${hook}<{ ${name}: string }>();`, bring }, { line: `${take}${hook}({ strict: false });`, bring }] : []),
  ];
}

export type LinkTo = (address: string, inner: string[], attributes?: string) => { jsx: string[]; bring?: { name: string; line: string } } | undefined;
/** Links the way the app does. */
export function appLink(root: string, file: string, { hash, base }: { hash?: boolean; base?: string }): LinkTo {
  const graph = projectGraph(root);
  const { link } = projectPages(root);
  // One that knows whether it's the page open now is for menus.
  const tag = link && (link.tag === "NavLink" && link.from ? "Link" : link.tag);
  let bring: { name: string; line: string } | undefined;
  if (tag && /^[A-Z]\w*$/.test(tag))
    for (const f of graph.files.values()) {
      const from = f.facts.imports.get(tag) ?? (tag !== link!.tag && f.facts.imports.get(link!.tag)?.from === link!.from ? { from: link!.from!, name: tag } : undefined);
      if (!from) continue;
      const to = from.from.startsWith(".") ? graph.lead(f.file, from)?.split("#")[0] : undefined;
      if (from.from.startsWith(".") && (!to || to.startsWith("pkg:"))) continue;
      const source = to ? importPath(file, to.replace(/\/index\.\w+$/, "")) : from.from;
      bring = { name: tag, line: from.name === "default" ? importLine(tag, "default", source) : importLine(from.name, "named", source).replace(`{ ${from.name} }`, from.name === tag ? `{ ${tag} }` : `{ ${from.name} as ${tag} }`) };
      break;
    }
  const made = (name: string, prop: string, to: string, inner: string[], more: string) => (inner.length === 1 && inner[0].length < 60 ? [`<${name} ${prop}=${to}${more}>${inner[0]}</${name}>`] : [`<${name} ${prop}=${to}${more}>`, ...inner.map((l) => (l ? `  ${l}` : l)), `</${name}>`]);
  return (to, inner, attributes = "") => {
    if (bring) return { jsx: made(bring.name, link!.prop, to, inner, attributes), bring };
    // Without a component of the router, the address is the whole one.
    if (base === "vite") return undefined;
    const start = hash ? "#" : (base ?? "");
    return { jsx: made("a", "href", start ? to.replace(/^(\{`|")/, (q) => `${q}${start}`) : to, inner, attributes) };
  };
}

type Making = {
  root: string; file: string; code: string; name: string; item: PageItem;
  /** The changing part of the address: `id`. */
  param: string;
  routesFile: string;
  /** The route is in the page's own file. */
  own: boolean;
  /** What a page is put in, and how it writes a heading and a text. */
  box: { tag: string; attrs: string };
  heading: (text: string) => string;
  text: (text: string) => string;
  back?: { address: string; label: string };
  link: LinkTo;
};
/** The page's code with the item in it: each way it could be written, the best first. */
export function fillItem(make: Making): { code: string; note?: string }[] | Fail {
  const { root, file, code, name, item, box, heading, text } = make;
  const held = heldAs(root, item.source, item.at);
  if (!held) return { error: GONE };
  const key = held.keys.find((k) => k.name === item.key);
  if (!key) return { error: "Pick what of it goes in the address." };
  if (!itemMarks(item).length) return { error: "Pick at least one thing to show." };
  const { source, gives } = held;
  const top = topOf(code, file, name);
  const here = top && find(root, { file, code, at: { line: top.loc!.start.line, column: top.loc!.start.column + 1 } });
  if (!here) return { error: "The page couldn't be put together." };
  if ("error" in here) return here;
  // `/products/:product`: the item itself is called that.
  const param = make.param === itemVar(nounIn(held)) || make.param === "one" ? `${make.param}Key` : make.param;
  const number = gives === "one" && key.kind === "number";
  const given = gives === "list" ? "" : number ? free(/^id$/i.test(param) ? `${itemVar(nounIn(held))}Id` : `${param}Number`, code) : param;
  const params = paramWays(root, file, make.param, param, make.routesFile, make.own, gives === "one" && !number);
  if (!params.length) return { error: "How this app's pages read their address couldn't be told. Add this page in the code." };
  const ways = waysToBring(here, source, item.at, given, { loading: true, failed: true, missing: true });
  if ("error" in ways) return ways;
  const noun = spaced(nounIn(held));
  const views = (lines: string[], leave = true) => {
    const back = leave && make.back && make.link(`"${make.back.address}"`, [make.back.label]);
    return { back, jsx: [`<${box.tag}${box.attrs}>`, ...[...lines, ...(back ? back.jsx : [])].map((l) => `  ${l}`), `</${box.tag}>`] };
  };
  const out: { code: string; note?: string }[] = [];
  let refused: Fail | undefined;
  for (const read of params)
    for (const way of ways) {
      const edit = new Change(here);
      edit.lines.push(read.line, ...(number ? [`const ${given} = Number(${param});`] : []));
      if (read.bring) edit.imports.push(read.bring);
      const got = way(edit);
      if ("error" in got) {
        refused ??= got;
        continue;
      }
      const at = got.took ? item.at.split(".").slice(1).join(".") : item.at;
      const found = reading(got.base, got.shape, at);
      if (!found) {
        refused ??= { error: GONE };
        continue;
      }
      const taken = `${code}\nconst pe = [${[param, given, got.base, ...namesOf(edit.lines)].filter((x) => /^[\w$]+$/.test(x)).join(", ")}];`;
      const early = (test: string, view: ReturnType<typeof views>) => {
        if (view.back && view.back.bring && !edit.imports.some((i) => i.name === (view.back as { bring: { name: string } }).bring.name)) edit.imports.push(view.back.bring);
        edit.lines.push(`if (${test}) {`, "  return (", ...view.jsx.map((l) => `    ${l}`), "  );", "}");
      };
      const failed = got.failed?.replace(/^!!/, "");
      const loading = got.loading?.replace(` && !${failed}`, "") ?? (gives === "list" && found.maybe ? `!${found.text}` : undefined);
      if (failed) early(failed, views([`<p role="alert">This ${noun} could not be loaded.${gives === "one" ? " It may not exist, or try again later." : " Try again later."}</p>`]));
      if (loading) early(loading, views(['<p role="status">Loading…</p>'], false));
      let one: string;
      if (gives === "one") {
        one = /^[\w$]+$/.test(found.text) ? found.text : free(itemVar(nounIn(held)), taken);
        if (one !== found.text) edit.lines.push(`const ${one} = ${found.text};`);
      } else {
        one = free(itemVar(nounIn(held)), taken);
        const sure = loading === `!${found.text}`;
        const chain = !sure && found.maybe && (found.shape.maybe || !found.text.includes("?.")) ? "?." : ".";
        // An address is text, whatever the item has.
        const same = key.kind === "number" ? `String(one.${key.field}) === ${param}` : `one.${key.field} === ${param}`;
        edit.lines.push(`const ${one} = ${found.text}${chain}find((one) => ${same});`);
      }
      if (gives === "list" || found.maybe) early(`!${one}`, views([heading(`${noun[0].toUpperCase()}${noun.slice(1)} not found`), text("It may be gone, or the address may be wrong.")]));
      const said = itemMarks(item).map(([part, at]) => {
        const field = reading(one, { ...held.item, maybe: false }, item.shows[part]!);
        return field && fieldsIn(held.item).some((f) => f.path === item.shows[part]) ? { at, part, field } : undefined;
      });
      if (said.some((s) => !s)) return { error: "Its data changed meanwhile. Pick what it shows again." };
      const loader = !got.loading && source.kind === "hook" ? (source.shape.fields ?? []).find((f) => f.takes && !f.takes.some((p) => !p.optional) && /^(?:fetch|load|init|refresh)/.test(f.name)) : undefined;
      if (loader) edit.note = `${source.name} has ${loader.name}, which loads its data. If nothing calls that before this page opens, it says there's no such ${noun}.`;
      const made = edit.finish();
      if ("error" in made) {
        refused ??= made;
        continue;
      }
      let next = made.code;
      for (const s of said) {
        const { at, part, field } = s!;
        const maybe = field.maybe;
        if (part === "picture") {
          const title = item.shows.title === undefined ? undefined : reading(one, { ...held.item, maybe: false }, item.shows.title);
          const alt = title ? `{${title.shape.kind === "number" ? `String(${title.text})` : title.text}${title.maybe ? ' ?? ""' : ""}}` : '""';
          next = next.replace(new RegExp(`<img[^\\n]*${at}[^\\n]*/>`), (img) => {
            const tag = img.replace(`"${at}"`, () => `{${field.text}}`).replace('"PEALTPE"', () => alt);
            return maybe ? `{${field.text} && ${tag}}` : tag;
          });
        } else next = next.replaceAll(`"${at}"`, () => `{${field.text}}`).replaceAll(at, () => `{${field.text}}`);
      }
      out.push({ code: next, ...(made.note && { note: made.note }) });
    }
  return out.length ? out : (refused ?? { error: "The page couldn't be put together." });
}
const itemVar = (noun: string) => (/^[a-z][\w$]*$/.test(noun) ? noun : "item");
const namesOf = (lines: string[]) => lines.flatMap((l) => /^const (?:\[([^\]]*)\]|\{([^}]*)\}|(\w+)) =/.exec(l)?.slice(1).flatMap((x) => x?.split(",").map((n) => n.replace(/^[^:]*:|=.*$/g, "").trim()) ?? []) ?? []);

/** The element the page's component shows. */
function topOf(code: string, file: string, name: string): t.JSXElement | undefined {
  let top: t.JSXElement | undefined;
  walk(parseCode(code, file), (n, up) => {
    if (!top && n.type === "JSXElement" && up.some((u) => u.type === "FunctionDeclaration" && u.id?.name === name)) top = n;
  });
  return top;
}

// ── Links from a list ────────────────────────────────────────────────────────

type Shown = ItemList & { code: string; element: t.JSXElement; param: string; reads: Map<string, t.JSXExpressionContainer> };
const REACTS = /^(?:a|button|input|select|textarea|label|form|summary|details|video|audio|iframe|option)$/;
const NAMED = /(?:Link|Button|Input|Select|Checkbox|Switch|Toggle|Menu|Dropdown)$/;
const LIKELY = 60;

/** Whether something in it takes a click already: a link can't be around that. */
function clickable(root: string, file: string, element: t.JSXElement): boolean {
  const graph = projectGraph(root);
  let hit = false;
  walk(element, (n) => {
    if (hit || n.type !== "JSXOpeningElement") return;
    const tag = tagName(n.name);
    if (REACTS.test(tag) || NAMED.test(tag) || attributesOf(n).some((a) => /^(?:on[A-Z]\w*|href|to|draggable|tabIndex)$/.test(attributeName(a)))) return void (hit = true);
    if (!/^[A-Z]/.test(tag)) return;
    const [base] = tag.split(".");
    const from = graph.files.get(file)?.facts.imports.get(base);
    const id = from ? graph.lead(file, from) : `${file}#${base}`;
    const [to, def] = id?.split("#") ?? [];
    const own = to && graph.files.get(to);
    const span = own && own.facts.defines.get(def);
    if (own && span && /<(?:a|button|input|select|textarea|form)\b|<\w*(?:Link|Button)\b|\son[A-Z]\w*=/.test(own.code.slice(span.start, span.end))) hit = true;
  });
  return hit;
}

function shownIn(root: string, { file, code, facts }: SourceFile, item: Shape): Shown[] {
  const wanted = fieldsIn(item).filter((f) => !f.path.includes(".")).map((f) => f.path);
  const maps: { fn: t.ArrowFunctionExpression | t.FunctionExpression; param: t.Identifier; element: t.JSXElement; linked: boolean; at: t.CallExpression }[] = [];
  walk(parseCode(code, file), (n, up) => {
    if (n.type !== "CallExpression" || !/^(?:Optional)?MemberExpression$/.test(n.callee.type) || !up.some((u) => u.type === "JSXExpressionContainer")) return;
    const called = (n.callee as t.MemberExpression).property;
    const fn = n.arguments[0];
    if (called.type !== "Identifier" || !/^(?:map|flatMap)$/.test(called.name) || !fn || !/^(?:Arrow)?FunctionExpression$/.test(fn.type)) return;
    const f = fn as t.ArrowFunctionExpression;
    const [param] = f.params;
    const body = bare(f.body.type === "BlockStatement" ? f.body.body.filter((s): s is t.ReturnStatement => s.type === "ReturnStatement").at(-1)?.argument : f.body);
    if (param?.type !== "Identifier" || body?.type !== "JSXElement") return;
    maps.push({ fn: f, param, element: body, at: n, linked: up.some((u) => u.type === "JSXElement" && (REACTS.test(tagName(u.openingElement.name)) || NAMED.test(tagName(u.openingElement.name)))) });
  });
  if (!maps.length) return [];
  const shapes = shapesAt(root, file, code, maps.map((m, i) => ({ name: String(i), at: m.param.start! })));
  return maps.flatMap((m, i): Shown[] => {
    const shape = shapes?.get(String(i));
    if (!shape?.fields || !wanted.every((w) => shape.fields!.some((f) => f.name === w))) return [];
    const { element, param } = m;
    const tag = tagName(element.openingElement.name);
    const reads: Shown["reads"] = new Map();
    walk(element, (n, up) => {
      if (n.type !== "JSXExpressionContainer" || up.at(-1)?.type !== "JSXElement") return;
      const e = bare(n.expression);
      if (e?.type !== "MemberExpression" || e.computed || e.object.type !== "Identifier" || e.object.name !== param.name || e.property.type !== "Identifier") return;
      const over = [element, ...up].filter((u): u is t.JSXElement => u.type === "JSXElement");
      if (over.some((u) => REACTS.test(tagName(u.openingElement.name)) || NAMED.test(tagName(u.openingElement.name)) || attributesOf(u.openingElement).some((a) => /^(?:onClick|href|to)$/.test(attributeName(a))))) return;
      if (!reads.has(e.property.name)) reads.set(e.property.name, n);
    });
    const name = [...facts.defines].find(([, d]) => d.kind === "component" && d.start <= element.start! && d.end >= element.end!)?.[0] ?? file.split("/").at(-1)!;
    const whole = !m.linked && !/^(?:tr|td|th|option|optgroup|dt|dd)$/.test(tag) && !clickable(root, file, element);
    const texts = m.linked ? [] : [...reads.keys()];
    return [{ id: `${file}:${m.at.loc!.start.line}:${m.at.loc!.start.column}`, name, file, ...(whole && { whole: true as const }), texts, ...(!whole && !texts.length && { why: "Its items take clicks already." }), code, element, param: param.name, reads }];
  });
}
const listsOf = (root: string, held: Held): Shown[] =>
  [...projectGraph(root).files.values()]
    .filter((f) => /\.[jt]sx$/.test(f.file) && /\.(?:flatMap|map)\(/.test(f.code))
    .slice(0, LIKELY)
    .flatMap((f) => {
      try {
        return shownIn(root, f, held.item);
      } catch {
        return [];
      }
    });

/** The lists of the app that show the same items. */
export function itemLists(root: string, source: string, at: string): ItemList[] {
  const held = heldAs(root, source, at);
  // What's asked for by something the item doesn't have can't be linked from it.
  if (!held?.keys.some((k) => k.field)) return [];
  return listsOf(root, held).map(({ id, name, file, whole, texts, why }) => ({ id, name, file, ...(whole && { whole }), texts, ...(why && { why }) }));
}

/** The links to an item's page, in the list that shows them all. */
export function linkItems(root: string, item: PageItem, address: string, tailwind: boolean, linkFor: (file: string) => LinkTo): { file: string; insertions: Insertion[]; bring?: { name: string; line: string } } | Fail {
  const held = heldAs(root, item.source, item.at);
  const field = held?.keys.find((k) => k.name === item.key)?.field;
  if (!held || !field) return { error: GONE };
  const list = listsOf(root, held).find((l) => l.id === item.link!.list);
  if (!list) return { error: "The list to link from changed meanwhile. Pick it again." };
  const { file, code, element, param } = list;
  const read = `${param}.${field}`;
  const name = /[:$](\w+)/.exec(address)![1];
  const number = held.keys.find((k) => k.field === field)!.kind === "number";
  // `$id` stands for itself there: its value goes beside it.
  const to = address.includes("$") ? `"${address}" params={{ ${name}: ${number ? `String(${read})` : read} }}` : `{\`${address.replace(/:\w+/, () => `\${${read}}`)}\`}`;
  const link = linkFor(file);
  const none = { error: "How this app links to its pages couldn't be told. Add the links in the code." };
  if (item.link!.text !== undefined) {
    const at = list.reads.get(item.link!.text);
    if (!at) return { error: "The list to link from changed meanwhile. Pick it again." };
    const made = link(to, [code.slice(at.start!, at.end!)]);
    return made ? { file, insertions: [{ at: at.start!, drop: at.end! - at.start!, text: made.jsx.join("") }], ...(made.bring && { bring: made.bring }) } : none;
  }
  if (!list.whole) return { error: "Its items take clicks already, so the whole item can't be a link. Pick one of its texts." };
  const look = tailwind ? ' className="block"' : ' style={{ display: "block", color: "inherit", textDecoration: "none" }}';
  const indentAt = (at: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf("\n", at - 1) + 1))![0];
  const shifted = (text: string, from: string) => text.split("\n").map((l, i) => (i && l.startsWith(from) ? l.slice(from.length) : l));
  // An item of a list stays one, with the link in it.
  if (tagName(element.openingElement.name) === "li") {
    const inner = element.children.filter((c) => c.type !== "JSXText" || c.value.trim());
    if (!inner.length || !element.closingElement) return { error: "Its items are empty." };
    const [from, end] = [inner[0].start!, inner.at(-1)!.end!];
    const pad = indentAt(from);
    const made = link(to, shifted(code.slice(from, end), pad), look);
    return made ? { file, insertions: [{ at: from, drop: end - from, text: made.jsx.join(`\n${pad}`) }], ...(made.bring && { bring: made.bring }) } : none;
  }
  const key = attributesOf(element.openingElement).find((a) => attributeName(a) === "key");
  const own = code.slice(element.start!, element.end!);
  const cut = key ? own.slice(0, key.start! - element.start!).replace(/\s+$/, "") + own.slice(key.end! - element.start!) : own;
  const pad = indentAt(element.start!);
  const made = link(to, shifted(cut, pad), `${look}`);
  if (!made) return none;
  const lines = key ? [made.jsx[0].replace(/^<[\w.]+/, (tag) => `${tag} ${code.slice(key.start!, key.end!)}`), ...made.jsx.slice(1)] : made.jsx;
  return { file, insertions: [{ at: element.start!, drop: element.end! - element.start!, text: lines.join(`\n${pad}`) }], ...(made.bring && { bring: made.bring }) };
}

/** Checked before it's put in code. */
export function itemOf(item: unknown): PageItem | undefined {
  const i = item as PageItem | undefined;
  if (!i || typeof i.source !== "string" || typeof i.at !== "string" || typeof i.key !== "string" || !i.shows || typeof i.shows !== "object") return undefined;
  const shows = Object.fromEntries(ITEM_PARTS.flatMap((p) => (typeof i.shows[p] === "string" ? [[p, i.shows[p]]] : [])));
  const link = i.link && typeof i.link.list === "string" ? { list: i.link.list, ...(typeof i.link.text === "string" && { text: i.link.text }) } : undefined;
  return { source: i.source, at: i.at, key: i.key, shows, ...(link && { link }) };
}
