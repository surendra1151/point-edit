import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import { parseCode, walk } from "../code/checks.js";
import { projectFiles } from "../design/theme.js";
import { NOT_APP } from "../design/scan.js";

/**
 * Language files, whatever library reads them: objects of text, in JSON or in
 * code. Nothing here knows a library or a folder layout. An object counts as
 * the same text in another language when its place differs from the first
 * one's only by a language: `en/cart.json` and `de/cart.json`, or
 * `resources.en` and `resources.de`.
 */

export type Entry = { value: string; path: string[]; /** Where it's written, quotes included. */ start: number; end: number };
export type Table = {
  file: string;
  /** Counted from the top of the file. */
  index: number;
  /** The variable it's assigned to. */
  name: string;
  /** By path, joined with dots. */
  entries: Map<string, Entry>;
};

const FILE = /\.(?:json|[cm]?[jt]s)$/;
const NOT_WORDS = /(?:^|\/)(?:package(?:-lock)?|composer|[jt]sconfig[^/]*|components|vercel|firebase|manifest)\.json$|\.d\.ts$|\.config\.\w+$/;
const MAX_SIZE = 2_000_000;
/** Fewer texts than this isn't worth parsing for. */
const MIN_TEXTS = 3;
const PAIR = /["'`]?[\w$.-]["'`]?\s*:\s*["'`]/g;
/** A folder of language files may well be in `public`, where the browser fetches them. */
const skip = (name: string, depth: number) => name === "node_modules" || name === "dist" || (depth === 0 && /^(?:build|coverage|out)$/.test(name));

const bare = (node: t.Node): t.Node => (/^TS(?:As|Satisfies|NonNull|TypeAssertion)/.test(node.type) || node.type === "ParenthesizedExpression" ? bare((node as t.TSAsExpression).expression) : node);

/** The tables of one file. Throws when it doesn't parse. */
export function tablesIn(file: string, code: string): Table[] {
  const json = file.endsWith(".json");
  // As an expression, so one parser reads both.
  const lead = json ? 1 : 0;
  const ast = parseCode(json ? `(${code})` : code, json ? "words.js" : file);
  const tables: Table[] = [];
  const within = new Set<t.Node>();
  walk(ast.program, (node, ancestors) => {
    if (node.type !== "ObjectExpression" || within.has(node)) return;
    const entries: Table["entries"] = new Map();
    const read = (object: t.ObjectExpression, at: string[]) => {
      for (const p of object.properties) {
        if (p.type !== "ObjectProperty" || p.computed) continue;
        const name = p.key.type === "Identifier" ? p.key.name : p.key.type === "StringLiteral" || p.key.type === "NumericLiteral" ? String(p.key.value) : null;
        if (name === null) continue;
        const here = [...at, name];
        const value = bare(p.value);
        const text = value.type === "StringLiteral" ? value.value : value.type === "TemplateLiteral" && !value.expressions.length ? value.quasis[0].value.cooked : undefined;
        if (typeof text === "string") entries.set(here.join("."), { value: text, path: here, start: value.start! - lead, end: value.end! - lead });
        else if (value.type === "ObjectExpression") {
          within.add(value);
          read(value, here);
        }
      }
    };
    read(node, []);
    if (entries.size < MIN_TEXTS) return;
    const holder = [...ancestors].reverse().find((a) => a.type === "VariableDeclarator");
    tables.push({ file, index: tables.length, name: holder?.type === "VariableDeclarator" && holder.id.type === "Identifier" ? holder.id.name : "", entries });
  });
  return tables;
}

const known = new Map<string, Map<string, { stamp: string; tables: Table[] }>>();

/** Every table of the project as its files are now. Only files that changed are read again. */
export function tablesOf(root: string): Table[] {
  const before = known.get(root);
  const now: NonNullable<typeof before> = new Map();
  for (const file of projectFiles(root, FILE, undefined, skip)) {
    if (NOT_WORDS.test(file) || NOT_APP.test(file)) continue;
    const absolute = path.join(root, file);
    const s = fs.statSync(absolute, { throwIfNoEntry: false });
    if (!s || s.size > MAX_SIZE) continue;
    const stamp = `${s.mtimeMs} ${s.ctimeMs} ${s.size} ${s.ino}`;
    const old = before?.get(file);
    if (old?.stamp === stamp) {
      now.set(file, old);
      continue;
    }
    let tables: Table[] = [];
    try {
      const code = fs.readFileSync(absolute, "utf8");
      if ((code.match(PAIR)?.length ?? 0) >= MIN_TEXTS) tables = tablesIn(file, code);
    } catch {
      // Not readable as an object right now.
    }
    now.set(file, { stamp, tables });
  }
  known.set(root, now);
  return [...now.values()].flatMap((f) => f.tables);
}

// ── Languages ────────────────────────────────────────────────────────────────

const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/** `en`, `pt-BR` or `zh_Hant` as one spelling of the code, when it is one. Most words of three letters are some language's code too, so of those only languages without a shorter one.  Also at the start of a variable's name: `enMessages`. */
export function codeOf(token: string): string | undefined {
  const whole = /^([a-z]{2}|ast|ckb|fil|gsw|haw|hsb|kab|yue)(?:[-_]?([A-Z][a-z]{3}))?(?:[-_]?([A-Z]{2}|\d{3})|[-_]([a-z]{2}))?$/.exec(token);
  const code = whole ? [whole[1], whole[2], (whole[3] ?? whole[4])?.toUpperCase()].filter(Boolean).join("-") : /^([a-z]{2})(?=[A-Z_])/.exec(token)?.[1];
  if (!code) return undefined;
  try {
    return names.of(code) ? code : undefined;
  } catch {
    return undefined;
  }
}
export const languageName = (code: string | undefined) => (code ? (names.of(code) ?? code) : undefined);

type Place = { table: Table; path: string[] };
/** The words that say where an entry is, with its key last. */
const tokensOf = ({ table, path: at }: Place, sameFile: boolean) => [...(sameFile ? [table.name] : table.file.replace(/\.\w+$/, "").split(/[/.]/)), ...at];

/** The language each of two places is in, when a language is all they differ by. */
export function languagesApart(a: Place, b: Place): [string, string] | null {
  const same = a.table.file === b.table.file;
  const [x, y] = [tokensOf(a, same), tokensOf(b, same)];
  if (x.length !== y.length) return null;
  let apart: [string, string] | null = null;
  for (const [i, token] of x.entries()) {
    if (token === y[i]) continue;
    const [p, q] = [codeOf(token), codeOf(y[i])];
    // The key itself: a list of languages by code isn't the same text in each.
    if (i === x.length - 1 || !p || !q || p === q || (apart && (apart[0] !== p || apart[1] !== q))) return null;
    apart = [p, q];
  }
  return apart;
}

/** The same entry in the other languages, by their code. `own` is this one's. */
export function inOtherLanguages(tables: Table[], at: Place): { own?: string; others: { code: string; table: Table; entry: Entry }[]; missing: string[] } {
  const others = new Map<string, { code: string; table: Table; entry: Entry }>();
  const lacking = new Set<string>();
  let own: string | undefined;
  const look = (candidates: Table[], swaps: (table: Table) => string[][]) => {
    for (const table of candidates)
      for (const p of swaps(table)) {
        const apart = languagesApart(at, { table, path: p });
        if (!apart) continue;
        own ??= apart[0];
        const entry = table.entries.get(p.join("."));
        if (entry) others.set(apart[1], { code: apart[1], table, entry });
        else lacking.add(apart[1]);
      }
  };
  const elsewhere = tables.filter((t) => t.file !== at.table.file);
  // The language may be in the file's path, and in the entry's too.
  look(elsewhere, (table) => pathsLike(table, at.path));
  if (!others.size) look(tables.filter((t) => t.file === at.table.file), (table) => pathsLike(table, at.path));
  // Without another language to compare with, the file's own name may say it.
  own ??= [...at.table.file.replace(/\.\w+$/, "").split(/[/.]/)].reverse().map((s) => (/[-_A-Z]|^[a-z]{2}$/.test(s) ? codeOf(s) : undefined)).find(Boolean);
  return { own, others: [...others.values()].sort((a, b) => (a.code < b.code ? -1 : 1)), missing: [...lacking].filter((c) => !others.has(c)).sort() };
}

/** A path as it is, and with each language in it swapped for those the table has there. */
function pathsLike(table: Table, at: string[]): string[][] {
  const out = [at];
  for (const [i, token] of at.slice(0, -1).entries()) {
    if (!codeOf(token)) continue;
    const there = new Set([...table.entries.values()].filter((e) => e.path.length > i && at.slice(0, i).every((s, j) => e.path[j] === s)).map((e) => e.path[i]));
    for (const other of there) if (other !== token && codeOf(other)) out.push(at.map((s, j) => (j === i ? other : s)));
  }
  return out;
}
