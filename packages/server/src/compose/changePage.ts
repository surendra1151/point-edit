import type * as t from "@babel/types";
import fs from "node:fs";
import path from "node:path";
import type { Draft, PageFacts } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { projectGraph } from "../graph/graph.js";
import { leadsTo } from "../graph/ways.js";
import { cutAt } from "./lists.js";
import { tagName, written } from "./literals.js";
import { moved } from "./newPage.js";
import { asLink, fill, pageRefs, pointed, type Ref } from "./pageLinks.js";
import { insertAll, removeImportIfUnused, type Insertion } from "./place.js";
import { pageTitle } from "./pageTitle.js";
import { readMenus, readPages, readRoutes, samePlace, textOf, type Group, type Menu, type Route, type Routes } from "./routes.js";
import { imports, usersOf } from "./users.js";

/**
 * Another address for a page, or the page gone: its route, what's under it
 * and every link that's written out, as one change. What can't be told for
 * sure is named with its place in the code.
 */

export type Entry = { file: string; after: string | null; create?: true; check?: true; like?: string };
export type PageChange = { files: Entry[]; main: string; before: string; name: string; note?: string; /** A route file of its own moved. */ moves?: true; /** Why its file stays. */ why?: string };
type Why = { error: string };

const split = (address: string) => address.split("/").filter(Boolean);
const isUnder = (address: string, page: string) => address.startsWith(`${page}/`);
const GONE = "That page isn't there any more. Open Pages again.";
const places = (list: Ref[]) => {
  const at = [...new Set(list.map((r) => `${r.file}:${r.line}`))];
  return at.length > 6 ? `${at.slice(0, 6).join(", ")} and ${at.length - 6} more` : at.join(", ");
};

type Found = { routes: Routes; pages: string[]; route: Route; group: Group; refs: Ref[]; menus: Menu[] };
function find(root: string, address: string): Found | Why {
  const routes = readRoutes(root);
  const app = readPages(root);
  const pages = app.pages.map((p) => p.address);
  const all = routes.groups.flatMap((group) => group.routes.map((route) => ({ group, route })));
  const hit = all.find(({ route }) => route.kind === "page" && route.address === address);
  if (!hit) return { error: pages.includes(address) ? "This page's route is set up in a way that can't be read here. Change it in the code." : GONE };
  // A route's own address isn't a link to it.
  const own = new Set(all.flatMap(({ route }) => (route.node ? [`${route.file}:${(route.props.get("path") as t.Node | undefined)?.start}`] : [])));
  const refs = pageRefs(root, pages, routes, (file, node) => own.has(`${file}:${node.start}`));
  return { routes, pages, refs, ...hit, menus: readMenus(root, pages) };
}
const isWhy = (x: object): x is Why => "error" in x;

/** The links that are items of a menu, with the item. Where every one goes to the page, it's no menu. */
const itemsOf = ({ menus, refs }: Found, address: string) =>
  menus.filter((menu) => menu.items.some((i) => !leadsTo([address], i.to))).flatMap((menu) =>
    menu.items.flatMap((item) => {
      const ref = refs.find((r) => r.file === menu.file && r.node.start === item.address.start && r.page === address);
      return ref ? [{ menu, item, ref }] : [];
    }),
  );

const fixedAddress = ({ route, routes }: Found): string | undefined => {
  if (route.address === "/") return "This is the app's first page, so its address stays.";
  if (!route.address.split("/").slice(1).every((p) => /^[:$]?[\w.~-]+$/.test(p))) return "This address has a part that can't be read here. Change it in the code.";
  if (route.id && !fileParts(route, routes)) return `Its address comes from where ${route.file} is, in a way that can't be read here. Move the file in the code.`;
};

/** The route it's the only one in: that has nothing to show without it. */
const alone = (routes: Routes, group: Group, route: Route): { group: Group; route: Route } => {
  if (group.routes.length > 1 || !group.nested || !group.node) return { group, route };
  const over = routes.groups
    .flatMap((g) => g.routes.map((r) => ({ group: g, route: r })))
    .filter(({ route: r }) => r.file === route.file && r !== route && r.node && r.node.start! <= group.node!.start! && r.node.end! >= group.node!.end!)
    .sort((a, b) => b.route.node!.start! - a.route.node!.start!)[0];
  return over ? alone(routes, over.group, over.route) : { group, route };
};

const stays = (found: Found): string | undefined => {
  const { route, pages, routes, group } = found;
  if (route.address === "/") return "This is the app's first page, so it stays.";
  const under = pages.filter((p) => isUnder(p, route.address));
  if (under.length) return `${under.slice(0, 3).join(", ")}${under.length > 3 ? ` and ${under.length - 3} more` : ""} ${under.length > 1 ? "are" : "is"} under it. Delete ${under.length > 1 ? "those" : "that"} first.`;
  const top = alone(routes, group, route);
  if (group.holds !== "files" && (!top.route.node || !top.group.node || (top.group.routes.length < 2 && !top.group.nested))) return "It's the only page there is.";
};

/** Its file, when nothing else needs it. */
function fileOf(root: string, { route }: Found, drafts: Pick<Draft, "code" | "file" | "name">[], routesAfter: string): { file?: string; why?: string } {
  const file = route.shows?.file;
  if (!file) return {};
  if (route.id) {
    const user = usersOf(root, route.file, { file: "", code: "" });
    return user ? { why: `${user} uses ${route.file} for something else` } : { file: route.file };
  }
  if (file === route.file) return { why: `it's in ${file} with the routes` };
  const user = usersOf(root, file, { file: route.file, code: routesAfter });
  if (user) return { why: `${user} uses ${file} too` };
  const draft = drafts.find((d) => imports(d.code, d.file, file));
  return draft ? { why: `the draft ${draft.name} uses ${file}` } : { file };
}

// ── The code without a part ──────────────────────────────────────────────────

/** Takes a part out of a list or its parent, with the line it's alone on. */
function cut(code: string, node: t.Node, list: t.Node | undefined): Insertion {
  if (list?.type === "ArrayExpression") {
    const all = list.elements.filter((e): e is NonNullable<typeof e> => !!e);
    // It may come from another reading of the same code.
    return cutAt(code, all, all.findIndex((e) => e.start === node.start));
  }
  const from = code.lastIndexOf("\n", node.start! - 1) + 1;
  const end = /^[ \t]*\r?\n/.exec(code.slice(node.end!));
  return end && !code.slice(from, node.start!).trim() ? { at: from, drop: node.end! + end[0].length - from, text: "" } : { at: node.start!, drop: node.end! - node.start!, text: "" };
}
/** The array an item is in. */
const listOf = (ast: t.File, node: t.Node): t.Node | undefined => {
  let list: t.Node | undefined;
  walk(ast, (n) => {
    if (n.type === "ArrayExpression" && n.elements.some((e) => e?.start === node.start && e?.end === node.end)) list = n;
  });
  return list;
};

/** Imports, and components loaded later, that only `gone` used. */
function without(after: string, file: string, gone: t.Node[]): string {
  const names = new Set<string>();
  for (const g of gone) walk(g, (n) => void ((n.type === "Identifier" || n.type === "JSXIdentifier") && names.add(n.name)));
  const drop = (name: string) => {
    const next = removeImportIfUnused(after, file, name);
    const changed = next !== after;
    after = next;
    return changed;
  };
  for (const name of names) {
    if (drop(name)) continue;
    const ast = parseCode(after, file);
    const own = ast.program.body.find((s) => s.type === "VariableDeclaration" && s.declarations.length === 1 && s.declarations[0].id.type === "Identifier" && s.declarations[0].id.name === name && /\bimport\(/.test(after.slice(s.start!, s.end!)));
    if (!own) continue;
    let uses = 0;
    walk(ast.program, (n) => void ((n.type === "Identifier" || n.type === "JSXIdentifier") && n.name === name && uses++));
    if (uses > 1) continue;
    const change = cut(after, own, undefined);
    walk(own, (n) => void (n.type === "Identifier" && names.add(n.name)));
    const blank = /\n\r?\n$/.test(after.slice(0, change.at)) && /^\r?\n/.test(after.slice(change.at + (change.drop ?? 0)));
    after = insertAll(after, [{ ...change, drop: (change.drop ?? 0) + (blank ? after.slice(change.at + (change.drop ?? 0)).indexOf("\n") + 1 : 0) }]);
  }
  return after;
}

const codeOf = (root: string, file: string) => projectGraph(root).files.get(file)!.code;
const outer = (changes: Insertion[]) => changes.filter((c) => !changes.some((o) => o !== c && o.at <= c.at && o.at + (o.drop ?? 0) >= c.at + (c.drop ?? 0) && (o.drop ?? 0) > (c.drop ?? 0)));

// ── What it comes to ─────────────────────────────────────────────────────────

export function pageFacts(root: string, address: string, drafts: Pick<Draft, "code" | "file" | "name">[]): PageFacts | Why {
  const found = find(root, address);
  if (isWhy(found)) return found;
  const { refs, pages, route } = found;
  const mine = refs.filter((r) => r.page === address);
  const menus = itemsOf(found, address).map((i) => i.ref);
  const keep = stays(found);
  // As it is when it's deleted, so the warning says what the change then does.
  const gone = keep ? undefined : deletePage(root, address, undefined, drafts);
  const { why } = gone && !isWhy(gone) ? gone : {};
  const file = gone && !isWhy(gone) ? gone.files.find((f) => f.after === null)?.file : undefined;
  const fixed = fixedAddress(found);
  const of = (kind: Ref["kind"]) => mine.filter((r) => r.kind === kind && !menus.includes(r)).map(asLink);
  return {
    address,
    under: pages.filter((p) => isUnder(p, address)),
    menus: menus.map(asLink),
    links: of("link"),
    uses: of("use"),
    maybe: of("maybe"),
    ...(fixed && { fixed }),
    ...(keep && { stays: keep }),
    ...(file && { file }),
    ...(why && { fileStays: why }),
    title: pageTitle(root, route.shows),
  };
}

// ── Another address ──────────────────────────────────────────────────────────

/** A route's file in parts: `_app.bills.tsx` is `_app`, `bills`. Only when they're the ones its route says. */
function fileParts(route: Route, routes: Routes): { start: number; parts: string[]; between: string[]; end: string } | undefined {
  const id = split(route.id!);
  const end = /(?:[./](?:index|route|lazy|index\.lazy))?\.[jt]sx?$/.exec(route.file)![0];
  const rest = route.file.slice(0, -end.length);
  const pieces = rest.split(/([./])/);
  const parts = pieces.filter((_, i) => i % 2 === 0);
  const own = parts.slice(-id.length);
  if (!id.length || own.join("/") !== id.join("/") || !routes.groups.length) return;
  const start = pieces.slice(0, -(id.length * 2 - 1)).join("").length;
  return { start, parts: own, between: pieces.slice(-(id.length * 2 - 1)).filter((_, i) => i % 2 === 1), end };
}
const hidden = (part: string) => /^_|^\(.*\)$|^index$/.test(part);

export function changeAddress(root: string, address: string, wanted: string): PageChange | Why {
  const found = find(root, address);
  if (isWhy(found)) return found;
  const { routes, refs, route } = found;
  const fixed = fixedAddress(found);
  if (fixed) return { error: fixed };

  let to = `/${String(wanted ?? "").trim().replace(/^[#/]+|\/+$/g, "")}`;
  if (routes.base && routes.base !== "vite" && to.startsWith(`${routes.base}/`)) to = to.slice(routes.base.length);
  if (to === address) return { error: "That's its address already." };
  if (to === "/") return { error: "The app's first page is there. Pick another address." };
  const parts = to.split("/").slice(1);
  const params = (list: string[]) => list.filter((p) => /^[:$]/.test(p)).map((p) => p.slice(1));
  if (params(parts).join() !== params(address.split("/")).join()) return { error: params(address.split("/")).length ? `Keep ${params(address.split("/")).map((p) => `:${p}`).join(" and ")} in the address, in the same order: the page needs ${params(address.split("/")).length > 1 ? "them" : "it"}.` : "A part that changes, such as :id, has to be added in the code." };
  if (!parts.every((p) => /^[\w.~-]+$/.test(p.replace(/^[:$]/, "")))) return { error: "An address can have letters, numbers and dashes, such as /about-us." };
  to = `/${parts.map((p) => p.replace(/^\$/, ":")).join("/")}`;

  const goes = (a: string) => a === address || isUnder(a, address);
  const next = (a: string) => (goes(a) ? `${to}${a.slice(address.length)}` : a);
  const all = routes.groups.flatMap((g) => g.routes.map((r) => ({ g, r })));
  const moving = all.filter(({ r }) => goes(r.address));
  const kept = all.filter(({ r }) => !goes(r.address) && (r.kind === "page" || r.kind === "redirect"));
  for (const { r } of moving) {
    const taken = r.kind === "page" && kept.find((k) => samePlace(k.r.address, next(r.address)));
    if (taken) return { error: taken.r.kind === "redirect" ? `${next(r.address)} sends people to another page already. Pick another address.` : `${next(r.address)} is a page already. Pick another address.` };
  }

  const { files } = projectGraph(root);
  const edits = new Map<string, Insertion[]>();
  const edit = (file: string, change: Insertion) => edits.set(file, [...(edits.get(file) ?? []), change]);
  const renamed = new Map<string, { to: string; id: string; was: string }>();
  for (const { g, r } of moving) {
    const under = next(g.address);
    const full = next(r.address);
    if (full !== under && !full.startsWith(under === "/" ? "/" : `${under}/`)) return { error: `Its route is inside ${g.address}, so its address starts with that. Pick another one there, or change it in the code.` };
    if (r.id) {
      const at = fileParts(r, routes);
      if (!at) return { error: `The address of ${r.address} comes from where ${r.file} is, in a way that can't be read here. Move the file in the code.` };
      // The parts with no address of their own stay where they are.
      const seen = at.parts.flatMap((p, i) => (hidden(p) ? [] : [i]));
      const old = address.split("/").slice(1);
      let same = 0;
      while (same < Math.min(old.length, parts.length) && old[same] === parts[same].replace(/^\$/, ":")) same++;
      const [first, last] = [seen[same] ?? at.parts.length, seen[old.length - 1]];
      if (same < old.length && last - first !== old.length - 1 - same) return { error: `Part of ${r.file}'s place is about its layout, not its address. Move the file in the code.` };
      const fresh = parts.slice(same).map((p) => p.replace(/^:/, "$"));
      const from = same < old.length ? first : last + 1;
      const put = <T,>(list: T[], items: T[]) => [...list.slice(0, from), ...items, ...list.slice(from + (old.length - same))];
      const names = put(at.parts, fresh);
      const dot = at.between.at(-1) ?? "/";
      const file = `${r.file.slice(0, at.start)}${names.map((n, i) => n + (i < names.length - 1 ? (at.between[i] ?? dot) : "")).join("")}${at.end}`;
      if (files.has(file) || fs.existsSync(path.join(root, file))) return { error: `${file} is there already. Pick another address.` };
      const id = `/${names.join("/")}${/.\/$/.test(r.id) ? "/" : ""}`;
      renamed.set(r.file, { to: file, id, was: r.id });
      continue;
    }
    const value = r.props.get("path");
    const text = textOf(value);
    if (!value || value === true) continue;
    if (text === undefined) return { error: `The address of a route in ${r.file} is worked out in the code. Change it there.` };
    const end = /\/?\*$|(?<=.)\/$/.exec(text)?.[0] ?? "";
    const own = text.startsWith("/") ? full : full.slice(under === "/" ? 1 : under.length + 1);
    if (!own) return { error: `${under} is there already. Pick another address.` };
    if (own + end !== text) edit(r.file, { at: value.start!, drop: value.end! - value.start!, text: written(own + end, files.get(r.file)!.code.slice(value.start!, value.end!)) });
    // Where the first that fits wins, one before it may take the new address.
    if (g.node?.type === "JSXElement" && tagName(g.node.openingElement.name) === "Switch" && r.kind === "page") {
      const first = g.routes.slice(0, g.routes.indexOf(r)).find((o) => {
        if (goes(o.address) || o.kind === "redirect") return false;
        const [mine, theirs] = [full.split("/"), o.address.split("/")];
        return o.kind === "catch" || (theirs.every((p, i) => /^[:$]/.test(p) || p === mine[i]) && (theirs.length === mine.length || (theirs.length < mine.length && !o.props.has("exact"))));
      });
      if (first) return { error: `The route for ${first.address} comes first and would take ${full}. Move that one down in ${r.file} first.` };
    }
  }
  if (!edits.size && !renamed.size) return { error: "Its address is worked out in the code. Change it there." };

  const [links, loose] = [refs.filter((r) => goes(r.page) && r.kind !== "maybe"), refs.filter((r) => goes(r.page) && r.kind === "maybe")];
  for (const r of links) edit(r.file, pointed(r, fill(r.page, next(r.page), r.parts), files.get(r.file)!.code));
  // `getRouteApi("/_app/bills")`: a route's own name, where it isn't its address.
  if (renamed.size)
    for (const f of files.values()) {
      if (/\.gen\.[jt]sx?$/.test(f.file) || ![...renamed.values()].some((x) => f.code.includes(x.was))) continue;
      walk(parseCode(f.code, f.file), (n, up) => {
        if (n.type !== "StringLiteral" || links.some((r) => r.file === f.file && r.node.start === n.start)) return;
        const call = up.at(-1);
        const key = call?.type === "ObjectProperty" && call.key.type === "Identifier" ? call.key.name : "";
        const names = (call?.type === "CallExpression" && call.callee.type === "Identifier" && /Route(?:Api)?$/.test(call.callee.name)) || key === "from";
        const is = names && [...renamed.values()].find((x) => x.was === n.value);
        if (is) edit(f.file, { at: n.start!, drop: n.end! - n.start!, text: written(is.id, f.code.slice(n.start!, n.end!)) });
      });
    }
  const out: Entry[] = [];
  for (const [file, changes] of edits) {
    if (renamed.has(file)) continue;
    out.push({ file, after: insertAll(files.get(file)!.code, outer(changes)) });
  }
  for (const [file, { to: there }] of renamed) {
    const user = usersOf(root, file, { file: "", code: "" });
    if (user) return { error: `${user} uses ${file}, which has to move with the address. Change it in the code.` };
    const code = files.get(file)!.code;
    out.push({ file: there, after: insertAll(code, outer([...(edits.get(file) ?? []), ...moved(code, file, there)])), create: true, check: true, like: code });
    out.push({ file, after: null });
  }
  const main = renamed.get(route.file)?.to ?? out.find((e) => e.file === route.file)?.file ?? out[0].file;
  const under = moving.filter(({ r }) => r.kind === "page" && r.address !== address).map(({ r }) => r.address);
  const some = (list: string[]) => (list.length > 5 ? `${list.slice(0, 5).join(", ")} and ${list.length - 5} more` : list.join(", "));
  const note = [
    `${address} stops working, also for bookmarks and links from elsewhere.`,
    under.length && `${under.length > 1 ? "These move" : "This moves"} with it: ${some(under)}.`,
    loose.length && `Look at ${places(loose)}: ${loose.length > 1 ? "those may lead" : "that may lead"} there too, but it isn't sure, so nothing is changed there.`,
  ].filter(Boolean).join(" ");
  return { files: out, main, before: renamed.size ? (out.find((e) => e.file === main)!.like ?? files.get(main)!.code) : files.get(main)!.code, name: route.shows?.name ?? address, note, ...(renamed.size && { moves: true as const }) };
}

// ── Gone ─────────────────────────────────────────────────────────────────────

export function deletePage(root: string, address: string, /** The page the other links go to from now on. */ instead: string | undefined, drafts: Pick<Draft, "code" | "file" | "name">[]): PageChange | Why {
  const found = find(root, address);
  if (isWhy(found)) return found;
  const keep = stays(found);
  if (keep) return { error: keep };
  if (instead !== undefined && (instead === address || !found.pages.includes(instead) || /[:$*?]/.test(instead))) return { error: "Pick another page for the links to go to." };
  const { files } = projectGraph(root);
  const { route, group, refs, routes } = found;
  const cuts = new Map<string, { changes: Insertion[]; gone: t.Node[] }>();
  const at = (file: string) => {
    if (!cuts.has(file)) cuts.set(file, { changes: [], gone: [] });
    return cuts.get(file)!;
  };
  if (!route.id) {
    const top = alone(routes, group, route);
    const own = at(route.file);
    own.changes.push(cut(codeOf(root, route.file), top.route.node!, top.group.node));
    own.gone.push(top.route.node!);
  }
  const after = (file: string) => {
    const code = files.get(file)!.code;
    const { changes, gone } = cuts.get(file)!;
    return without(insertAll(code, outer(changes)), file, gone);
  };
  const { file, why } = fileOf(root, found, drafts, route.id ? "" : after(route.file));

  const mine = refs.filter((r) => r.page === address && r.file !== file);
  const items = itemsOf(found, address).filter((i) => i.ref.file !== file);
  for (const { menu, item } of items) {
    const code = files.get(menu.file)!.code;
    at(menu.file).changes.push(cut(code, item.node, item.node.type === "ObjectExpression" ? listOf(parseCode(code, menu.file), item.node) : undefined));
    at(menu.file).gone.push(item.node);
  }
  const gone = cuts.get(route.file)?.gone ?? [];
  const inRoute = (r: Ref) => r.file === route.file && gone.some((g) => g.start! <= r.node.start! && g.end! >= r.node.end!);
  const others = mine.filter((r) => !items.some((i) => i.ref === r) && !inRoute(r));
  const links = others.filter((r) => r.kind === "link");
  if (instead !== undefined) for (const r of links) at(r.file).changes.push(pointed({ ...r, tail: "" }, instead.split("/").slice(1), files.get(r.file)!.code));
  const left = instead === undefined ? others : others.filter((r) => r.kind !== "link");
  const out: Entry[] = [...cuts.keys()].map((f) => ({ file: f, after: after(f) }));
  if (file) out.push({ file, after: null });
  const main = out.find((e) => e.file === route.file && e.after !== null)?.file ?? out.find((e) => e.after !== null)?.file ?? file!;
  if (!out.length) return { error: "Its route is set up in a way that can't be changed here. Delete it in the code." };
  const note = [
    why && `Its file stays: ${why}.`,
    left.length && `Look at ${places(left)}: ${left.length > 1 ? "those have" : "that has"} its address, and nothing is changed there.`,
  ].filter(Boolean).join(" ");
  return { files: out, main, before: files.get(main)!.code, name: route.shows?.name ?? address, ...(note && { note }), ...(why && { why }) };
}
