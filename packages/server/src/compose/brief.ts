import type * as t from "@babel/types";
import type { ComposeLayout } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { relevant, words } from "../code/retrieve.js";
import { NOT_APP } from "../design/scan.js";
import { isPattern, partsFor, patternsFor, withoutPatterns } from "../code/patterns.js";
import { BLOCKS, findKits, type Kit } from "../design/kits.js";
import { sharedFiles } from "../design/shared.js";
import { perFile, projectGraph, type SourceFile } from "../graph/graph.js";

/**
 * What the builder is told about the project, picked for one request: which
 * components are building blocks and how they're used, how this project writes
 * a button or a field, a file to follow, and the place the new part goes to.
 * Everything here is measured or read, never guessed, and has a size limit.
 */

const MAX_BYTES = 200_000;

type UiFile = { file: string; code: string; tags: Set<string>; renders: Set<string>; defines: Set<string>; /** From a shared package: a building block, not one of the app's files. */ shared?: true };
export type ProjectUi = {
  files: UiFile[];
  /** The classes most used on each element, such as `button`. */
  controls: Map<string, string>;
  /** How many files use a component, and one place that does. */
  uses: Map<string, { files: number; example: string; whole?: { code: string; parts: number }; /** Parts seen inside it. */ inside?: Set<string> }>;
  /** What a component's props may be, such as `variant: outline | ghost`. */
  options: Map<string, string>;
  /** The component libraries it is built with. */
  kits: Kit[];
};

/** What shows how a project looks. A `div` or `span` can be anything, so its classes teach nothing. */
const TELLING = ["button", "input", "select", "textarea", "label", "fieldset", "table", "th", "td", "section", "article", "h2", "h3", "ul", "li"];

type Uses = ProjectUi["uses"];
/** One file's share of the above. */
type FileUi = { file: UiFile; counts: Map<string, Map<string, number>>; uses: Uses; options: Map<string, string> };

const uiOf = perFile(({ file, code }: SourceFile): FileUi => {
  const seen: UiFile = { file, code, tags: new Set(), renders: new Set(), defines: new Set() };
  const counts: FileUi["counts"] = new Map();
  const uses: Uses = new Map();
  for (const [, name] of code.matchAll(/\b(?:function|const|class)\s+([A-Z]\w*)/g)) seen.defines.add(name);
  const ast = parseCode(code, file);
  walk(ast, (node) => {
    if (node.type === "JSXElement") return composed(node, code, uses);
    if (node.type !== "JSXOpeningElement") return;
    // `<Card.Root>` is a use of Card.
    const outer = node.name.type === "JSXMemberExpression" ? node.name.object : node.name;
    if (outer.type !== "JSXIdentifier") return;
    const name = outer.name;
    if (/^[A-Z]/.test(name)) {
      if (seen.defines.has(name)) return;
      const use = uses.get(name) ?? { files: 0, example: "" };
      if (!seen.renders.has(name)) use.files++;
      seen.renders.add(name);
      // The fullest one says the most about its props.
      const example = code.slice(node.start!, node.end!).replace(/\s+/g, " ");
      if (example.length <= 160 && example.length > use.example.length) use.example = example;
      uses.set(name, use);
      return;
    }
    seen.tags.add(name);
    for (const a of node.attributes) {
      if (a.type !== "JSXAttribute" || a.name.name !== "className" || a.value?.type !== "StringLiteral") continue;
      const classes = a.value.value.trim().replace(/\s+/g, " ");
      if (!classes || classes.length > 240 || /url\(|https?:|data:/i.test(classes)) continue;
      const own = counts.get(name) ?? new Map<string, number>();
      own.set(classes, (own.get(classes) ?? 0) + 1);
      counts.set(name, own);
    }
  });
  return { file: seen, counts, uses, options: optionsOf(ast, code) };
});

export function readUi(root: string): ProjectUi {
  const files: UiFile[] = [];
  const counts = new Map<string, Map<string, number>>();
  const uses: Uses = new Map();
  const options: ProjectUi["options"] = new Map();
  for (const source of projectGraph(root).files.values()) {
    if (!/\.[jt]sx$/.test(source.file) || source.code.length > MAX_BYTES) continue;
    const its = uiOf(source);
    files.push(its.file);
    for (const [name, said] of its.options) if (!options.has(name)) options.set(name, said);
    for (const [tag, seen] of its.counts) {
      const all = counts.get(tag) ?? new Map<string, number>();
      for (const [classes, n] of seen) all.set(classes, (all.get(classes) ?? 0) + n);
      counts.set(tag, all);
    }
    for (const [name, use] of its.uses) {
      const all = uses.get(name);
      const inside = new Set([...(all?.inside ?? []), ...(use.inside ?? [])]);
      const whole = fuller(use.whole, all?.whole) ? use.whole : all?.whole;
      uses.set(name, {
        files: (all?.files ?? 0) + use.files,
        example: all && all.example.length >= use.example.length ? all.example : use.example,
        ...(inside.size && { inside }), ...(whole && { whole }),
      });
    }
  }
  for (const { file, code, from } of sharedFiles(root)) {
    if (NOT_APP.test(file) || code.length > MAX_BYTES) continue;
    files.push({ file, code, tags: new Set(), renders: new Set(), defines: new Set(from.keys()), shared: true });
    try {
      for (const [name, said] of optionsOf(parseCode(code, file), code)) if (!options.has(name)) options.set(name, said);
    } catch { /* a file being edited may be incomplete */ }
  }
  const kits = findKits(root, files.filter((f) => !f.shared && !BLOCKS.test(f.file)), new Set(files.flatMap((f) => [...f.defines])));
  const controls = new Map<string, string>();
  for (const tag of TELLING) {
    // With a component of its own that is used more than any way to write the element out, those are the exceptions.
    const most = Math.max(0, ...(counts.get(tag)?.values() ?? []));
    if ([...uses].some(([name, use]) => name.toLowerCase() === tag && use.files > most && files.some((f) => f.defines.has(name)))) continue;
    const typical = mostTypical(counts.get(tag));
    if (typical) controls.set(tag, typical);
  }
  return { files, controls, uses, options, kits };
}

type Whole = { code: string; parts: number };
/** Shows more of the parts that go together, or as many in less code. */
const fuller = (a: Whole | undefined, b: Whole | undefined) => !!a && (!b || a.parts > b.parts || (a.parts === b.parts && a.code.length < b.code.length));

/** A part used together with those that belong to it, such as a `Card` with its `CardHeader`: the one with the most of them. */
function composed(node: t.JSXElement, code: string, uses: ProjectUi["uses"]) {
  const tag = node.openingElement.name;
  const name = tag.type === "JSXIdentifier" ? tag.name : tag.type === "JSXMemberExpression" && tag.object.type === "JSXIdentifier" && tag.property.name === "Root" ? tag.object.name : "";
  if (!/^[A-Z]/.test(name) || node.end! - node.start! > 4000) return;
  const parts = new Set<string>();
  walk(node, (n) => {
    if (n.type === "JSXIdentifier" && new RegExp(`^${name}[A-Z]`).test(n.name)) parts.add(n.name);
    if (n.type === "JSXMemberExpression" && n.object.type === "JSXIdentifier" && n.object.name === name && n !== tag) parts.add(`${name}.${n.property.name}`);
  });
  if (parts.size) uses.set(name, { ...(uses.get(name) ?? { files: 0, example: "" }), inside: new Set([...(uses.get(name)?.inside ?? []), ...parts]) });
  if (node.end! - node.start! > 1200) return;
  const text = code.slice(node.start!, node.end!).replace(/\s+/g, " ");
  const use = uses.get(name) ?? { files: 0, example: "" };
  const whole = { code: text, parts: parts.size };
  if (!parts.size || text.length > 700 || !fuller(whole, use.whole)) return;
  uses.set(name, { ...use, whole });
}

/** The classes that share the most with the others. The most repeated ones may be a small exception, such as a link. */
function mostTypical(seen: Map<string, number> = new Map()): string | undefined {
  const all = [...seen].map(([classes, n]) => ({ classes, n, words: [...new Set(classes.split(" "))] }));
  const total = all.reduce((sum, a) => sum + a.n, 0);
  const share = new Map<string, number>();
  for (const a of all) for (const w of a.words) share.set(w, (share.get(w) ?? 0) + a.n / total);
  // A word few others use counts against it.
  const score = (a: (typeof all)[number]) => a.words.reduce((sum, w) => sum + share.get(w)! - 0.1, 0) + a.n / total;
  return all.sort((a, b) => score(b) - score(a))[0]?.classes;
}

/** The choices a component offers: the variants of its `cva` or `tv` styles, and props typed as one of a few words. */
function optionsOf(ast: t.File, code: string): Map<string, string> {
  const sets: { name: string; props: string[] }[] = [];
  const parts: { name: string; text: string }[] = [];
  const keyOf = (p: t.Node) => (p.type === "ObjectProperty" && p.key.type === "Identifier" ? p.key.name : p.type === "ObjectProperty" && p.key.type === "StringLiteral" ? p.key.value : "");
  const words = (type: t.Node | null | undefined) =>
    type?.type === "TSUnionType" ? type.types.flatMap((u) => (u.type === "TSLiteralType" && u.literal.type === "StringLiteral" ? [u.literal.value] : [])) : [];
  const typed = (members: t.Node[]) => members.flatMap((m) => {
    if (m.type !== "TSPropertySignature" || m.key.type !== "Identifier") return [];
    const said = words(m.typeAnnotation?.typeAnnotation);
    return said.length > 1 ? [`${m.key.name}: ${said.join(" | ")}`] : [];
  });
  walk(ast, (node) => {
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier") {
      if (/^[A-Z]/.test(node.id.name)) parts.push({ name: node.id.name, text: code.slice(node.start!, node.end!) });
      const call = node.init;
      if (call?.type !== "CallExpression" || call.callee.type !== "Identifier" || !/^(?:cva|tv)$/.test(call.callee.name)) return;
      const config = call.arguments.find((a) => a.type === "ObjectExpression");
      const variants = config?.type === "ObjectExpression" ? config.properties.find((p) => keyOf(p) === "variants") : undefined;
      if (variants?.type !== "ObjectProperty" || variants.value.type !== "ObjectExpression") return;
      sets.push({ name: node.id.name, props: variants.value.properties.flatMap((p) =>
        p.type === "ObjectProperty" && p.value.type === "ObjectExpression" ? [`${keyOf(p)}: ${p.value.properties.map(keyOf).filter(Boolean).join(" | ")}`] : []) });
    } else if (node.type === "FunctionDeclaration" && node.id && /^[A-Z]/.test(node.id.name)) parts.push({ name: node.id.name, text: code.slice(node.start!, node.end!) });
    else if (node.type === "TSInterfaceDeclaration") sets.push({ name: node.id.name, props: typed(node.body.body) });
    else if (node.type === "TSTypeAliasDeclaration" && node.typeAnnotation.type === "TSTypeLiteral") sets.push({ name: node.id.name, props: typed(node.typeAnnotation.members) });
  });
  return new Map(parts.flatMap(({ name, text }) => {
    const said = sets.filter((s) => s.props.length && new RegExp(`\\b${s.name}\\b`).test(text)).flatMap((s) => s.props).join("; ");
    return said ? [[name, said.slice(0, 300)] as const] : [];
  }));
}

/** A page or the app itself: it puts other components together, and nothing puts it in anything. A building block no page uses yet isn't one. */
const isTop = (ui: ProjectUi, f: UiFile) => !BLOCKS.test(f.file) && [...f.renders].some((r) => ui.files.some((o) => o !== f && !o.shared && o.defines.has(r))) && ![...f.defines].some((d) => ui.uses.has(d));

const ROUTE = /(?:^|\/)(?:page|layout|template)\.[jt]sx$|(?:^|\/)pages\//;

/** Part of one page, such as its frame or its sign-in form: only pages use it, and it does things of its own. */
function isSection(ui: ProjectUi, name: string) {
  const users = ui.files.filter((f) => f.renders.has(name));
  if (!users.length || !users.every((f) => ROUTE.test(f.file))) return false;
  return ui.files.some((f) => f.defines.has(name) && (/\buse(?:State|Effect|Reducer)\b/.test(f.code) || [...f.renders].some((r) => ui.files.some((o) => o !== f && o.defines.has(r)))));
}

/**
 * The components worth offering: first the building blocks, then the ones the request is about, then what else is
 * used in several places. Never the app, a page or a part of one, which would put the page inside itself.
 */
export function pickComponents(catalog: string[], ui: ProjectUi, topic: string, limit = 8): string[] {
  const nameOf = (line: string) => line.split("(")[0];
  const often = (line: string) => ui.uses.get(nameOf(line))?.files ?? 0;
  const tops = new Set(ui.files.filter((f) => !f.shared && isTop(ui, f)).flatMap((f) => [...f.defines]));
  const all = catalog.map(nameOf);
  const other = withoutPatterns(topic, patternsFor(topic).filter((p) => partsFor(p, all).length));
  const said = other.toLowerCase();
  const named = (name: string) => said.includes(name.toLowerCase()) || said.includes(name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase());
  const block = (line: string) => ui.files.some((f) => f.defines.has(nameOf(line)) && (f.shared || BLOCKS.test(f.file)));
  const useful = families(catalog, ui, block).filter((line) => {
    const name = nameOf(line);
    if (ui.files.some((f) => f.shared && f.defines.has(name))) return true;
    if (tops.has(name) || (isSection(ui, name) && !named(name))) return false;
    return !/^\w+\(\)/.test(line) || often(line) > 1 || named(name);
  });
  const byUse = (rows: string[]) => rows.sort((a, b) => often(b) - often(a));
  // What it's about, in whatever words: "frequently asked questions" are an Accordion.
  const meant = patternsFor(topic).flatMap((p) => partsFor(p, useful.map(nameOf)).slice(0, 2));
  const about = useful.filter((line) => meant.includes(nameOf(line))).sort((a, b) => meant.indexOf(nameOf(a)) - meant.indexOf(nameOf(b)));
  const asked = [...about, ...useful.filter((line) => !about.includes(line) && named(nameOf(line)))];
  const blocks = relevant(byUse(useful.filter((l) => block(l) && !asked.includes(l))), other, nameOf, limit - 2);
  const enough = blocks.length + asked.filter(block).length > 2;
  // With building blocks to use, others only when they're used widely or share a word with the request.
  const wanted = words(other);
  const fits = (line: string) => !enough || often(line) > 2 || [...words(nameOf(line))].some((w) => wanted.has(w));
  const rest = relevant(byUse(useful.filter((l) => !block(l) && !asked.includes(l) && fits(l))), other, nameOf, enough ? 2 : limit);
  const chosen = [...asked, ...blocks, ...rest].slice(0, limit);
  // All the other building blocks by name: one that isn't mentioned is written anew.
  const left = byUse(useful.filter((l) => block(l) && !chosen.includes(l)));
  const others = left.slice(0, 12).map((line) => `${nameOf(line)}(…) — ${line.slice(line.indexOf(" — ") + 3)}`);
  return [...chosen.map((line) => {
    const name = nameOf(line);
    const use = ui.uses.get(name);
    const [example, options] = [/\{ \w+, |; import /.test(line.slice(line.indexOf(" — import "))) || use?.whole?.code.startsWith(`<${name}.`) ? use?.whole?.code ?? use?.example : use?.example, ui.options.get(name)];
    return [line, options && `  ${options}`, example && `  used in this project as: ${example}`].filter(Boolean).join("\n");
  }), ...others, ...byPlace(left.slice(12))];
}

/** Every component, for a talk that can be about anything: the first ones in full, the rest by name. */
export function listComponents(catalog: string[], ui: ProjectUi, full = 30): string[] {
  const block = (line: string) => ui.files.some((f) => f.defines.has(line.split("(")[0]) && (f.shared || BLOCKS.test(f.file)));
  const rows = families(catalog, ui, block);
  return [...rows.slice(0, full), ...byPlace(rows.slice(full))];
}

/** Components in few words, by where they're from: `Also in "@/components/ui/": Slider (slider), Toaster (sonner)`. */
function byPlace(lines: string[]): string[] {
  const places = new Map<string, string[]>();
  for (const line of lines) {
    const from = / from (["'])(.*?)([^/"']*)\1;/.exec(line);
    if (!from) continue;
    const all = places.get(from[2]) ?? [];
    all.push(`${line.split("(")[0]} (${from[3]}${/ — import \w/.test(line) ? ", default export" : ""})`);
    places.set(from[2], all);
  }
  return [...places].map(([place, names]) => `Also in "${place}": ${names.slice(0, 150).join(", ")}`);
}

/** The words of a request aren't always a part's name, and no list of ours has them all. */
export const LOOK_FIRST = "What the request describes may go by another name here. Before you build something, look through this whole list for the part made for it.";

/** Parts that only make sense together become one row, with one import: `Card`, `CardHeader`, `CardTitle`. */
function families(catalog: string[], ui: ProjectUi, block: (line: string) => boolean): string[] {
  const nameOf = (line: string) => line.split("(")[0];
  const importOf = (line: string) => /^import (?:\{ )?(\w+)(?: \})? from (["'])(.*?)(\/\w+)?\2;$/.exec(line.slice(line.indexOf(" — ") + 3));
  // `import Card from "kit/Card"` and `kit/CardContent`: the same place, a file each.
  const placeOf = (line: string) => {
    const m = importOf(line);
    return m && (/ — import \{/.test(line) ? m[3] + (m[4] ?? "") : m[3]);
  };
  const kits = new Set(ui.kits.flatMap((k) => [...k.parts.keys()]));
  // In a library, a shared beginning isn't enough: `Text` and `TextInput` have nothing to do with each other.
  const belongs = (name: string, base: string) => name.startsWith(base) && /^[A-Z]/.test(name.slice(base.length)) && (!kits.has(base) || !!ui.uses.get(base)?.inside?.has(name) || isPattern(base));
  const baseOf = (line: string) => {
    if (!block(line)) return line;
    const name = nameOf(line);
    const home = ui.files.find((f) => f.defines.has(name));
    return catalog
      .filter((o) => belongs(name, nameOf(o)) && home?.defines.has(nameOf(o)) && placeOf(line) && placeOf(o) === placeOf(line))
      .sort((a, b) => nameOf(a).length - nameOf(b).length)[0] ?? line;
  };
  const rows = new Map<string, string[]>();
  for (const line of catalog) {
    const base = baseOf(line);
    const members = rows.get(base) ?? [];
    if (base !== line) members.push(nameOf(line));
    rows.set(base, members);
  }
  return [...rows].map(([line, members]) => (members.length && !/ — import \{/.test(line) ? `${line} ${members.map((m) => catalog.find((l) => nameOf(l) === m)!.split(" — ")[1]).join(" ")}`
    : members.length ? line.replace(/ — import \{ (\w+) \} /, (_, name: string) => ` — import { ${[name, ...members].join(", ")} } `) : line));
}

/** What a request probably needs on screen. Only ranks the examples: a word it doesn't know costs nothing else. */
const NEEDS: [RegExp, string[]][] = [
  [/form|field|input|edit|add|enter|search|settings|sign|checkout|book/i, ["input", "label", "button"]],
  [/filter|sort|choose|select|pick|option/i, ["select", "button"]],
  [/table|grid|schedule|calendar|compar|roster|report/i, ["table"]],
  [/list|feed|queue|history|cart|tasks/i, ["ul", "li"]],
];

/** The whole file when it's short, else what it draws: that's the part that shows the style. */
function excerpt(code: string, file: string, max: number) {
  const body = code.replace(/^import[^;]*?from\s*["'][^"']+["'];?[ \t]*$/gm, "").replace(/^\s*["']use \w+["'];?/, "").trim();
  if (body.length <= max) return body;
  let drawn = "";
  try {
    walk(parseCode(code, file), (node) => {
      if (node.type !== "ReturnStatement" || !node.argument || !/^JSX(?:Element|Fragment)$/.test(node.argument.type)) return;
      const text = code.slice(node.argument.start!, node.argument.end!);
      if (text.length > drawn.length) drawn = text;
    });
  } catch { /* a file being edited may be incomplete */ }
  const part = drawn.length > 200 ? drawn : body;
  return part.length <= max ? part : `${part.slice(0, Math.max(part.lastIndexOf("\n", max), max / 2))}\n…`;
}

/** How a file looks and which components it takes from where, without what it does with data. */
export function looksOf(code: string, file: string, max: number): string {
  const parts = [...code.matchAll(/^import[^;]*?from\s*["'][^"']+["'];?/gm)].map(([line]) => line.replace(/\s+/g, " ")).filter((line) => /[{\s,][A-Z]\w*/.test(line) && !/^import type|from ["']react["']/.test(line) && line.length < 200);
  return [parts.slice(0, 8).join("\n"), excerpt(code, file, max)].filter(Boolean).join("\n\n");
}

/** The plain element a library's part stands for, by its name. */
const tagLike = (part: string) =>
  /Button/.test(part) ? "button" : /Select|Combobox|Autocomplete|Picker/.test(part) ? "select" : /Input|Field|Form/.test(part) ? "input" : /Table|Grid/.test(part) ? "table" : /List/.test(part) ? "ul" : part;

/** The file whose parts are closest to what's asked for. None when nothing in the project resembles it. */
export function pickExample(ui: ProjectUi, topic: string, not: string[] = [], max = 2000): { file: string; code: string } | undefined {
  const wanted = new Set(NEEDS.flatMap(([words, tags]) => (words.test(topic) ? tags : [])));
  const rows = ui.files
    .filter((f) => !f.shared && !not.includes(f.file) && !isTop(ui, f))
    .map((f) => {
      const styled = TELLING.filter((t) => f.tags.has(t));
      // A library's parts show the style as much as plain elements do.
      for (const kit of ui.kits) for (const part of kit.parts.keys()) if (f.renders.has(part)) styled.push(tagLike(part));
      return { f, styled, score: Math.min(styled.length, 10) + 3 * new Set(styled.filter((t) => wanted.has(t))).size + (/\buseState\b/.test(f.code) ? 1 : 0) - f.code.length / 8000 };
    })
    .filter((r) => r.styled.length > 1 && r.score >= 3)
    .sort((a, b) => b.score - a.score);
  return rows[0] && { file: rows[0].f.file, code: excerpt(rows[0].f.code, rows[0].f.file, max) };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\s<>]+/g, " ").trim().slice(0, max) : "");
const size = (v: unknown, least = 1) => (typeof v === "number" && Number.isFinite(v) && v >= least && v <= 10_000 ? Math.round(v) : undefined);

/** How things look on the page. Only values a browser gives, so no text from the page gets in. */
function looks(given: unknown): Pick<ComposeLayout, "looks"> {
  const value = /^[\w\s#%.,()/"'-]{1,120}$/;
  const rows = (Array.isArray(given) ? given : []).slice(0, 6).flatMap((l: Record<string, unknown> | null) => {
    const of = text(l?.of, 20);
    const css = Object.entries((l?.css && typeof l.css === "object" ? l.css : {}) as Record<string, unknown>)
      .filter(([k, v]) => LOOKS.has(k) && typeof v === "string" && value.test(v)).map(([k, v]): [string, string] => [k, text(v, 120)]);
    return /^[a-z][a-z ]*$/.test(of) && css.length ? [{ of, css: Object.fromEntries(css) }] : [];
  });
  return rows.length ? { looks: rows } : {};
}
const LOOKS = new Set(["background", "color", "border", "radius", "font", "padding", "height", "shadow"]);

/** What a browser measured, without what can't be right. Nothing at all is better than a wrong width. */
export function usableLayout(given: unknown): ComposeLayout | undefined {
  if (!given || typeof given !== "object") return undefined;
  const g = given as Record<string, unknown>;
  const [width, screen] = [size(g.width, 40), size(g.screen, 200)];
  if (!width || !screen) return undefined;
  const gap = size(g.gap, 0);
  const background = text(g.background, 40);
  const color = text(g.color, 40);
  return {
    width: Math.min(width, screen),
    screen,
    flow: g.flow === "row" || g.flow === "grid" ? g.flow : "column",
    ...(gap !== undefined && { gap }),
    ...(/^(?:rgb|#|oklch|oklab|color|hsl)/.test(background) && { background }),
    ...(/^(?:rgb|#|oklch|oklab|color|hsl)/.test(color) && { color }),
    ...looks(g.looks),
    beside: (Array.isArray(g.beside) ? g.beside : []).slice(0, 4).flatMap((b: Record<string, unknown> | null) => {
      const [label, w, h] = [text(b?.label, 60), size(b?.width), size(b?.height)];
      return label && w && h ? [{ label, width: w, height: h }] : [];
    }),
  };
}

export function describeLayout(l: ComposeLayout): string {
  const flow = { column: "one below the other", row: "side by side", grid: "in a grid" }[l.flow];
  return [
    `Measured on the page, on a ${l.screen}px wide screen: the new component gets about ${l.width}px of width. Design it for that first, and let it adapt to narrower and wider.`,
    `Its neighbours are placed ${flow}${l.gap ? `, ${l.gap}px apart` : ""}, so it needs no outer margin.`,
    l.beside.length ? `Next to it: ${l.beside.map((b) => `${b.label} (${b.width}×${b.height})`).join(", ")}.` : "",
    l.background || l.color ? `Around it: ${[l.background && `background ${l.background}`, l.color && `text ${l.color}`].filter(Boolean).join(", ")}. Text must be readable on that. This only describes the page: it gives the component both already, so don't write these colors into the code. They change with the theme.` : "",
    l.looks?.length ? `How things look on this page now, to compare with. Get the same through the project's components and names, not by copying these values:\n${l.looks.map((k) => `- ${k.of}: ${Object.entries(k.css).map(([n, v]) => `${n} ${v}`).join("; ")}`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

const SECRET = /\b(?:sk-[\w-]{16,}|gsk_\w{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AIza[\w-]{30,}|AKIA[A-Z\d]{16}|xox[abprs]-[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
/** Keys sometimes sit in rules or source. They have no use to an AI. */
export const withoutSecrets = (value: string) => value.replace(SECRET, "[removed]");

/** `keep`: 0 goes first when there is too much, and Infinity never goes. */
export type Section = { tag: string; text: string; keep: number };

/** The sections as one message, the request last. Whole sections go when it's too long, never half of one. */
export function assemble(sections: Section[], max = 24_000): { text: string; tags: string[] } {
  let left = sections.filter((s) => s.text.trim());
  const length = () => left.reduce((sum, s) => sum + s.text.length + 2 * s.tag.length + 8, 0);
  while (length() > max) {
    const least = left.filter((s) => s.keep !== Infinity).sort((a, b) => a.keep - b.keep)[0];
    if (!least) break;
    left = left.filter((s) => s !== least);
  }
  return { text: withoutSecrets(left.map((s) => `<${s.tag}>\n${s.text.trim()}\n</${s.tag}>`).join("\n\n")), tags: left.map((s) => s.tag) };
}

/** What a class name does depends on the project, and saying the wrong one sends all styling the wrong way. */
export const stylingRule = (tailwind: boolean, kits: string[] = []) =>
  kits.length
    ? `Styling: this project is built with ${kits.join(" and ")}. Build with its components, first the ones the project already uses, not with plain elements that do the same. Set their look the way the examples do: their own props, then the names of the theme (a color such as primary, a spacing step), never written-out colors. ${tailwind ? "For layout, use the project's Tailwind classes." : "Use its layout components, or a style object where it has none. Any class name you make up does nothing."}`
  : tailwind
    ? "Styling: this project uses Tailwind. Use its utility classes, first the ones the project already uses for the same kind of element. Write class names out whole, never built from parts. Use a style object only for a value that changes while it runs."
    : "Styling: only the listed classes exist. Any other class does nothing: use a style object for layout, spacing and type.";

/** Kinds of mistakes, not single cases: each showed up in several unrelated components. */
export const MISTAKES = `Common mistakes, each with what to do instead:
1. A field that fights the person typing.
 Bad: value={count} onChange={e => setCount(Number(e.target.value) || count)}. It can't be emptied, so typing over 5 with 8 gives 58.
 Good: keep the text as typed, const [text, setText] = useState("5"), and work out const count = Number(text) and whether it is valid while rendering.
2. Quietly changing what was asked instead of refusing it.
 Bad: setStock(Math.max(0, stock - amount)). Taking too much empties it without a word.
 Good: if (amount > stock) say why it can't be done and change nothing.
3. A limit that also blocks the way back.
 Bad: disabled={names.length >= MAX} on the field, so keys that remove something stop working too.
 Good: refuse only the adding, with a message. Removing and undoing keep working at the limit.
4. Looking only one step back.
 Bad: blocked = !done.includes(step.after). Taking back the first step leaves the third one open.
 Good: a step is open only when every step before it, however far back, is done. Work that out in order while rendering.
5. Hiding something on screen but not in the page.
 Bad: aria-label={\`Copy \${secret}\`} while the secret is masked.
 Good: a name that doesn't contain it, such as \`Copy item \${index + 1}\`.
6. A confirmation that no longer matches.
 Bad: {sent && <p>Booked for {guests} guests</p>}. Changing guests afterwards rewrites or outlives what was confirmed.
 Good: keep what was confirmed, setBooked({ guests }), show that, and clear it in every handler that changes an entry.
7. Making up data the person never gave.
 Bad: adding { name, rating: 5 } when only a name was asked for.
 Good: ask for it in a field, or show that it isn't known yet.
8. Beginning somewhere other than the request does.
 Bad: a wallet "with $50 left" that opens at $38, because two sample payments were added. A "Sort by date" button that finds the list already sorted.
 Good: it opens at $50 with no payments, in the order given. The first press does what the request says the first press does.
9. The browser answering before the component does.
 Bad: <form onSubmit={check}> around a required or type="email" field. The browser's own popup stops the form, so check never runs and the requested message never shows.
 Good: <form noValidate onSubmit={check}>, where check looks at every field and shows the message.
10. A control that does nothing, or is there for one item only.
 Bad: a Pay button without onClick. A Delete that closes its dialog while the list is a constant. Asked for buttons like "Edit Anna", only Anna gets one.
 Good: every press changes state and shows it. A list that can shrink lives in state. Every item gets its button, named after it.
11. Typing in an example instead of working it out.
 Bad: asked to show "4 parcels", <h2>4 parcels</h2>. It still says 4 after one is added. Asked for "Arrives at 9:40", that time as fixed text.
 Good: <h2>{parcels.length} parcels</h2>, and an arrival time computed from the current entries. Only rules, such as "At least 2 letters", stay fixed.`;
