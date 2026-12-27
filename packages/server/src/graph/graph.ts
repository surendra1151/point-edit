import fs from "node:fs";
import path from "node:path";
import { aliased, readAliases, type Alias } from "../code/aliases.js";
import { NOT_APP } from "../design/scan.js";
import { projectFiles } from "../design/theme.js";
import { readSource, type Definition, type From, type SourceFacts } from "./source.js";

/**
 * The project as a graph: its components and hooks, and what renders and uses
 * what. Read from the code, never guessed, and asked for anew each time: a
 * look at every file's size and dates takes milliseconds, and only files that
 * changed are read again. So it's right however they changed: here, in an
 * editor, by Git, or while nothing was running.
 *
 * What one file says is kept with that file. The links between files are made
 * again after any change, since a rename in one can break a link in another.
 */

export type SourceFile = {
  /** Path from the project's root. */
  file: string;
  code: string;
  facts: SourceFacts;
  /** The file doesn't parse right now; this is what it last said. */
  stale?: true;
};

/** `src/Card.tsx#Card`, or `pkg:@acme/ui#Button` for a package's. */
export type NodeId = string;
export type Edge = {
  /** The definition it's written in: `src/App.tsx#App`. */
  from: NodeId;
  kind: "renders" | "uses";
  /** Undefined when the code doesn't say which one it is. */
  to?: NodeId;
  /** As written: `Card.Root`. */
  name: string;
  file: string;
  line: number;
};

export type ProjectGraph = {
  /** The app's own source files in a fixed order, without tests and stories. */
  files: Map<string, SourceFile>;
  nodes: Map<NodeId, Definition & { file: string }>;
  edges: Edge[];
  /** Edges by where they start, and by where they lead. */
  out: Map<NodeId, Edge[]>;
  into: Map<NodeId, Edge[]>;
  /** What each file brings in from where: a file of the project, or `pkg:name`. */
  imports: Map<string, { to: string; name: string }[]>;
  /** What an import written in a file leads to: `src/pages/Home.tsx#Home`. */
  lead: (file: string, from: From) => NodeId | undefined;
};

const MAX_FILE = 512_000;
const CODE = /\.[cm]?[jt]sx?$/;
/** Built files and downloads. Deeper in, `build` or `public` may just as well be a folder of components. */
const skip = (name: string, depth: number) => name === "node_modules" || name === "dist" || (depth === 0 && /^(?:build|coverage|public|out)$/.test(name));

type Kept = { stamps: Map<string, string>; aliases: string; graph: ProjectGraph };
const known = new Map<string, Kept>();

const stampOf = (file: string) => {
  const s = fs.statSync(file, { throwIfNoEntry: false });
  // Both dates: a tool can put the first one back.
  return s && s.size <= MAX_FILE ? `${s.mtimeMs} ${s.ctimeMs} ${s.size} ${s.ino}` : undefined;
};

/** The graph as the files are now. Don't change what it returns: it's shared. */
export function projectGraph(root: string): ProjectGraph {
  const now = readGraph(root, known.get(root));
  known.set(root, now);
  return now.graph;
}

/** Reads what changed since `before`, or everything. */
export function readGraph(root: string, before?: Kept): Kept {
  const stamps = new Map<string, string>();
  const files = new Map<string, SourceFile>();
  let same = !!before;
  for (const file of projectFiles(root, CODE, undefined, skip)) {
    if (NOT_APP.test(file)) continue;
    const stamp = stampOf(path.join(root, file));
    if (!stamp) continue;
    stamps.set(file, stamp);
    const old = before?.graph.files.get(file);
    if (before?.stamps.get(file) === stamp) {
      if (old) files.set(file, old);
      continue;
    }
    same = false;
    try {
      const code = fs.readFileSync(path.join(root, file), "utf8");
      files.set(file, { file, code, facts: readSource(file, code) });
    } catch {
      // Half typed, most likely. What it said before is closer than nothing.
      if (old) files.set(file, { ...old, stale: true });
    }
  }
  const found = readAliases(root);
  const aliases = JSON.stringify(found);
  if (before && same && stamps.size === before.stamps.size && aliases === before.aliases) return before;
  return { stamps, aliases, graph: link(root, files, found) };
}

function link(root: string, files: Map<string, SourceFile>, aliases: Alias[]): ProjectGraph {
  const places = new Map<string, string | undefined>();
  /** The project file an import leads to, `pkg:name` for a package's, undefined when neither is there. */
  const resolve = (from: string, source: string): string | undefined => {
    const key = `${source.startsWith(".") ? path.posix.dirname(from) : ""}\0${source}`;
    if (places.has(key)) return places.get(key);
    const clean = source.replace(/[?#].*$/, "");
    const inProject = (base: string) => {
      const typed = base.replace(/\.([cm]?)jsx?$/, "");
      return [base, ...[base, typed].flatMap((b) => [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs"].map((e) => b + e)), ...[".ts", ".tsx", ".js", ".jsx"].map((e) => `${base === "." || !base ? "" : `${base}/`}index${e}`)].find((f) => files.has(f));
    };
    const local = clean.startsWith(".")
      ? inProject(path.posix.join(path.posix.dirname(from), clean).replace(/\/$/, ""))
      : aliased(aliases, clean).map((b) => inProject(path.relative(root, b).split(path.sep).join("/"))).find(Boolean) ?? (clean.startsWith("/") ? inProject(clean.slice(1)) : undefined);
    const isPackage = /^(?:@[a-z\d~][\w.~-]*\/)?[a-z\d][\w.~-]*(?:\/|$)/i.test(clean) && !aliases.some((a) => a.wildcard && a.prefix && clean.startsWith(a.prefix));
    const to = local ?? (isPackage ? `pkg:${clean.split("/").slice(0, clean.startsWith("@") ? 2 : 1).join("/")}` : undefined);
    places.set(key, to);
    return to;
  };
  const follow = (file: string, { from, name }: From, member: string | undefined, seen: Set<string>): NodeId | undefined => {
    const to = resolve(file, from);
    if (!to) return;
    // `import * as Card`, `<Card.Root>`
    const wanted = name === "*" ? member : name;
    if (to.startsWith("pkg:")) return `${to}#${wanted ?? "*"}`;
    return wanted ? offered(to, wanted, name === "*" ? undefined : member, seen) : undefined;
  };
  const here = (file: string, name: string, member: string | undefined, seen: Set<string>): NodeId | undefined => {
    const facts = files.get(file)!.facts;
    const from = facts.imports.get(name);
    if (from) return follow(file, from, member, seen);
    const own = facts.defines.get(name);
    if (own?.lazy) return follow(file, own.lazy, member, seen) ?? `${file}#${name}`;
    return own && `${file}#${name}`;
  };
  const offered = (file: string, name: string, member: string | undefined, seen: Set<string>): NodeId | undefined => {
    const key = `${file}#${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    const { exports, stars } = files.get(file)!.facts;
    const e = exports.get(name);
    if (e) return "local" in e ? here(file, e.local, member, seen) : follow(file, e, member, seen);
    if (name === "default") return;
    // Files of the project first: any package might have it.
    const from = stars.map((s) => ({ s, to: resolve(file, s) }));
    for (const { s, to } of from) {
      const found = to && !to.startsWith("pkg:") ? follow(file, { from: s, name }, member, seen) : undefined;
      if (found) return found;
    }
    const packages = from.filter(({ to }) => to?.startsWith("pkg:"));
    return packages.length === 1 ? `${packages[0].to}#${name}` : undefined;
  };

  const graph: ProjectGraph = { files, nodes: new Map(), edges: [], out: new Map(), into: new Map(), imports: new Map(), lead: (file, from) => follow(file, from, undefined, new Set()) };
  const add = (index: Map<NodeId, Edge[]>, id: NodeId, edge: Edge) => {
    const list = index.get(id);
    if (list) list.push(edge);
    else index.set(id, [edge]);
  };
  for (const { file, facts } of files.values()) {
    graph.imports.set(file, [...facts.imports.values()].flatMap(({ from, name }) => {
      const to = resolve(file, from);
      return to ? [{ to, name }] : [];
    }));
    for (const d of facts.defines.values()) if (d.kind !== "other") graph.nodes.set(`${file}#${d.name}`, { ...d, file });
    for (const m of facts.mentions) {
      const to = m.inner ? undefined : here(file, m.name, m.member, new Set());
      const edge: Edge = { from: `${file}#${m.in}`, kind: m.kind, ...(to && { to }), name: m.member ? `${m.name}.${m.member}` : m.name, file, line: m.line };
      graph.edges.push(edge);
      add(graph.out, edge.from, edge);
      if (to) add(graph.into, to, edge);
    }
  }
  return graph;
}

/** The files with the app's own components: those in `src`, when it has them there. */
export function componentFiles(root: string): SourceFile[] {
  const files = [...projectGraph(root).files.values()].filter((f) => /\.[jt]sx$/.test(f.file));
  const src = files.filter((f) => f.file.startsWith("src/"));
  return src.length ? src : files;
}

/** What `read` makes of a file, kept until that file changes. */
export function perFile<T>(read: (file: SourceFile) => T): (file: SourceFile) => T {
  const kept = new WeakMap<SourceFile, { value: T }>();
  return (file) => {
    let hit = kept.get(file);
    if (!hit) kept.set(file, (hit = { value: read(file) }));
    return hit.value;
  };
}
