import { parseCode } from "../code/checks.js";
import { words } from "../code/retrieve.js";
import { projectGraph } from "../graph/graph.js";
import { readSource } from "../graph/source.js";
import { isServed, leadsTo, linksIn, projectPages, sharedWays, typeText, type Shared } from "../graph/ways.js";
import { importLine, importPath } from "./place.js";

/** What a request needs of the project's data, state and pages, and what a change got wrong about them. */

const MOST = 4;
const FIELDS = 14;
const stem = (w: string) => w.replace(/ies$/, "y").replace(/(?:es|s)$/, "");
const wordsOf = (text: string) => new Set([...words(text)].map(stem));
/** Say nothing about what it's for. */
const FILLER = new Set(["use", "store", "context", "provider", "hook", "state", "data", "get", "set", "the", "app", "is", "on", "with", "and", "for", "add", "show", "this", "value", "index", "src", "component", "list", "item", "new", "open", "name", "type"].map(stem));
const tellingOf = (text: string) => [...wordsOf(text)].filter((w) => !FILLER.has(w));

/** What the request is about, the closest first. Its name counts most, then what it gives: one of those by its full name, or two words of them. */
export function waysFor(root: string, topic: string, not = ""): Shared[] {
  const asked = wordsOf(topic);
  const lower = topic.toLowerCase();
  return sharedWays(root)
    .filter((w) => w.file !== not)
    .map((w) => {
      const named = tellingOf(w.name).filter((x) => asked.has(x)).length;
      const given = new Set(w.fields.flatMap((f) => tellingOf(f.name)).filter((x) => asked.has(x))).size;
      // `tables` for "the tables": all of a field's name, not a part of `openTableFromSidebar`.
      const whole = w.fields.some((f) => f.uses > 0 && tellingOf(f.name).length === 1 && wordsOf(f.name).size === 1 && asked.has(tellingOf(f.name)[0]));
      return { w, score: lower.includes(w.name.toLowerCase()) ? 100 : named * 3 + Math.min(given, 3) + Number(whole) };
    })
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, MOST)
    .map(({ w }) => w);
}

const cut = (s: string, most: number) => (s.length > most ? `${s.slice(0, most)}…` : s);

/** One of them, as code in `from` would use it. */
function describe(root: string, w: Shared, from: string, topic: string): string {
  const asked = wordsOf(topic);
  const about = (text: string) => tellingOf(text).some((x) => asked.has(x));
  const fields = [...w.fields].sort((a, b) => Number(about(b.name)) - Number(about(a.name))).slice(0, FIELDS);
  const shows = (e: string, some: typeof fields) => some.some((f) => new RegExp(`\\b${f.name.replace(/\$/g, "\\$")}\\b`).test(e));
  const example = w.examples.find((e) => shows(e, fields.filter((f) => about(f.name)))) ?? w.examples.find((e) => shows(e, fields)) ?? w.examples[0];
  // What `Note[]` holds, or the AI has to guess.
  const types = new Map<string, string>();
  for (const [name] of `${fields.map((f) => cut(f.text, 90).replace(/^\w+/, "")).join(" ")} ${w.params}`.matchAll(/\b[A-Z]\w*\b/g)) {
    const text = types.size < 4 && !types.has(name) ? typeText(root, name, w.file) : undefined;
    if (text) types.set(name, cut(text, 300));
  }
  return [
    `${w.name}(${cut(w.params, 120)}) — ${importLine(w.as.name, w.as.kind, importPath(from, w.file))} (${w.files === 1 ? "1 file uses" : `${w.files} files use`} it)`,
    fields.length ? `  gives: ${fields.map((f) => cut(f.text, 90)).join("; ")}${w.fields.length > fields.length ? "; …" : ""}` : "",
    types.size ? `  types: ${[...types].map(([n, text]) => `${n} = ${text}`).join("; ")}` : "",
    example ? `  used in this project as: ${example}` : "",
  ].filter(Boolean).join("\n");
}

/** For a change: the shared hooks, stores and requests it could need. */
export function dataText(root: string, from: string, topic: string): string {
  const close = waysFor(root, topic, from);
  // A hook that fits already makes the request.
  const fit = close.some((w) => w.kind === "hook") ? close.filter((w) => w.kind === "hook") : close;
  // By name, for what a request says in other words.
  const others = sharedWays(root).filter((w) => w.kind === "hook" && w.file !== from && !fit.includes(w)).slice(0, 12);
  if (!fit.length && !others.length) return "";
  return [
    "Where this project keeps its data and state. If the request needs any of it, read and change it there. Never invent sample data or a second state for something that's here, and use only what is listed or shown in the code.",
    ...fit.map((w) => describe(root, w, from, topic)),
    others.length ? `Also shared: ${others.map((w) => `${w.name} (${w.file}${w.fields.length ? `; gives ${w.fields.slice(0, 3).map((f) => f.name).join(", ")}` : ""})`).join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

const APPS_OWN = /\b(?:my|our|the|this) (?:app|application|project|store|site)(?:'s)?\b|\b(?:real|actual|live|current|existing|saved|shared|global) (?:\w+ )?(?:data|state|store|values?|settings?|items?|entries|user|account)\b|\bstore\b|\bcontext\b|\buse[A-Z]\w+/;

/**
 * For a new component, which is otherwise complete on its own: only when the
 * request asks for the app's own data. What needs a provider or a request
 * wouldn't draw in a preview, so that comes in as props.
 */
export function draftDataText(root: string, from: string, topic: string): string {
  if (!APPS_OWN.test(topic)) return "";
  const fit = waysFor(root, topic);
  const [alone, given] = [fit.filter((w) => w.alone), fit.filter((w) => !w.alone && w.kind === "hook")];
  return [
    alone.length ? `The request asks for the app's own data. Read and change it here instead of making up items:\n${alone.map((w) => describe(root, w, from, topic)).join("\n")}` : "",
    given.length ? `These need the running app around them, so don't call them here. Take what they give as optional props of the same names, with sample defaults, and say in the summary which hook to pass them from:\n${given.map((w) => describe(root, w, from, topic)).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

const ABOUT_PAGES = /\b(?:links?|pages?|navigat\w*|routes?|redirects?|sidebar|breadcrumbs?|nav(?:bar)?|go(?:es)? (?:back )?to|takes? (?:me|you|us|them|people|users?) to|leads? to)\b/i;

/** The pages there are and how to link to one, for a request about that. */
export function pagesText(root: string, topic: string): string {
  if (!ABOUT_PAGES.test(topic)) return "";
  const { paths, link, go } = projectPages(root);
  if (paths.length < 2) return "";
  const asked = wordsOf(topic);
  const near = [...paths].sort((a, b) => Number(tellingOf(b).some((w) => asked.has(w))) - Number(tellingOf(a).some((w) => asked.has(w)))).slice(0, 30);
  return [
    `Pages of this app: ${near.join(", ")}${paths.length > near.length ? `, and ${paths.length - near.length} more` : ""}.`,
    link ? `Linked to like this: ${cut(link.text, 200)}${link.from ? ` (${link.tag} is from "${link.from}")` : ""}.` : "",
    go ? `Gone to from code like this: ${cut(go, 120)}.` : "",
    "Link only to these pages.",
  ].filter(Boolean).join("\n");
}

/** The shared ones that code uses, in full: it may have used them by name alone. */
export function usedText(root: string, file: string, code: string, topic: string): string {
  const used = sharedWays(root).filter((w) => w.file !== file && new RegExp(`\\b${w.name.replace(/\$/g, "\\$")}\\b`).test(code)).slice(0, MOST);
  return used.length ? `This project's own hooks, used in this code, and what they really give:\n${used.map((w) => describe(root, w, file, topic)).join("\n")}` : "";
}

/** What to use instead of a request of its own, which a change can't add. */
export function requestHint(root: string, from: string, topic: string): string {
  const all = sharedWays(root).filter((w) => w.file !== from);
  const fit = waysFor(root, topic, from);
  const pick = fit.length ? fit : all.filter((w) => w.kind === "request").slice(0, 3);
  return pick.length ? `This project gets its data through these. Use the one that fits instead of a request of your own:\n${pick.map((w) => describe(root, w, from, topic)).join("\n")}` : "";
}

/** Clear mistakes: a link to no page, and a package brought in where the project keeps it behind a file of its own. */
export function wayFindings(root: string, { file, before, after, request, links = true }: { file: string; before: string; after: string; request: string; links?: boolean }): string[] {
  const out: string[] = [];
  let was: ReturnType<typeof readSource> | undefined;
  let is: ReturnType<typeof readSource>;
  try {
    is = readSource(file, after);
    was = before ? readSource(file, before) : undefined;
  } catch {
    return out;
  }
  const { paths, sure } = projectPages(root);
  if (links && sure) {
    const had = new Set(before ? linksIn(parseCode(before, file), before).map((l) => l.to) : []);
    for (const l of linksIn(parseCode(after, file), after)) {
      if (had.has(l.to) || request.includes(l.to) || leadsTo(paths, l.to) || isServed(root, l.to)) continue;
      const parts = tellingOf(l.to);
      const near = paths.filter((p) => tellingOf(p).some((w) => parts.includes(w)));
      out.push(`Line ${l.line} links to "${l.to}", and this app has no such page. ${near.length ? "Close to it" : "It has"}: ${(near.length ? near : paths).slice(0, 8).join(", ")}.`);
    }
  }
  const graph = projectGraph(root);
  const known = new Set([...(was?.imports.values() ?? [])].map((i) => i.from));
  for (const [local, { from, name }] of is.imports) {
    if (known.has(from) || /^[.@~#/]/.test(from) && !/^@[\w-]+\//.test(from)) continue;
    const pkg = from.split("/").slice(0, from.startsWith("@") ? 2 : 1).join("/");
    if (pkg === "react" || request.toLowerCase().includes(pkg.toLowerCase())) continue;
    const users = [...graph.imports].filter(([f, list]) => f !== file && list.some((i) => i.to === `pkg:${pkg}`)).map(([f]) => f);
    const same = users.length === 1 && graph.imports.get(users[0])!.some((i) => i.to === `pkg:${pkg}` && i.name === name);
    // The same thing, behind one file that isn't a component and that everything else goes through.
    if (!same || /\.[jt]sx$/.test(users[0])) continue;
    const through = [...graph.imports].filter(([, list]) => list.some((i) => i.to === users[0]));
    const offers = [...graph.files.get(users[0])!.facts.exports.keys()].filter((e) => e !== "default").slice(0, 6);
    if (through.length < 3 || !offers.length) continue;
    out.push(`It brings in ${local} from "${from}". This project uses that only inside ${users[0]}, and ${through.length} files go through it (it offers ${offers.join(", ")}). Use that file instead (from "${importPath(file, users[0])}").`);
    known.add(from);
  }
  return out.slice(0, 5);
}
