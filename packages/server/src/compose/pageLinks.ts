import type * as t from "@babel/types";
import type { PageLink } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { perFile, projectGraph } from "../graph/graph.js";
import type { Insertion } from "./place.js";

/**
 * Where the code has the address of a page: in links, in lists of links, in
 * files that hold the app's addresses, and where the address you're at is
 * looked at. An address is told by where it stands, since `"/team"` can be a
 * request to a server just as well. What isn't sure is shown, never changed.
 */

/** `link` goes to the page, `use` is compared with where you are, `maybe` could be either or neither. */
type Kind = "link" | "use" | "maybe";
type Found = {
  file: string;
  node: t.StringLiteral | t.TemplateLiteral;
  /** The address as parts; the ones that are worked out hold `\0` and the number of their expression. */
  parts: string[];
  /** Before and after them: `#`, `?tab=1`. */
  head: string;
  tail: string;
  kind: Kind;
  /** Only sure when enough of the texts next to it are addresses of pages too. */
  among?: string[];
  line: number;
  code: string;
  /** In `to`, without a slash: goes on from where you are. */
  relative?: true;
};
export type Ref = Found & {
  /** The page it leads to. */
  page: string;
};

const keyOf = (n: t.Node) => (n.type === "Identifier" || n.type === "JSXIdentifier" ? n.name : n.type === "StringLiteral" ? n.value : "");
const PLACE = /path|locat|route|href|url|match|page/i;
const LINKS = /^(?:to|href|pathname|link|redirect\w*|return\w*)$|(?:Href|To|Path|Link|Route)$/;
const GOES = /^(?:navigate|redirect|push|replace|prefetch|preload|assign|visit|goto|setLocation)$/;
const MATCHES = /^(?:useMatch|matchPath|useRouteMatch|generatePath|resolvePath|useHref|matchRoute|isActive)$/;
const ASKS = /^(?:fetch|axios|request|ajax|ky|got|get|post|put|patch|delete|del|head|useSWR|query|mutate|on|emit|join|log|warn|error|require|resolve|readFile\w*)$/;

const read = perFile(({ file, code }): Found[] => {
  if (!/\.[cm]?[jt]sx?$/.test(file) || !/["'`#]\/|\bto=/.test(code)) return [];
  const out: Found[] = [];
  const textsIn = (n: t.Node) => {
    const texts: string[] = [];
    walk(n, (x) => void (x.type === "StringLiteral" && x.value.startsWith("/") && texts.push(x.value)));
    return [...new Set(texts)];
  };
  const says = (n: t.Node) => code.slice(n.start!, n.end!);
  const lines = code.split("\n");
  /** What an address at the end of `up` is for. Nothing when it's something else for sure. */
  const role = (node: t.Node, up: t.Node[]): Pick<Found, "kind" | "among"> | undefined => {
    let at = node;
    for (let i = up.length - 1; i >= 0; i--) {
      const over = up[i];
      const child = at;
      at = over;
      switch (over.type) {
        case "ConditionalExpression":
          if (over.test === child) return { kind: "maybe" };
          continue;
        case "LogicalExpression":
        case "TSAsExpression":
        case "TSSatisfiesExpression":
        case "ParenthesizedExpression":
        case "JSXExpressionContainer":
          continue;
        // `item: (id) => `/items/${id}``
        case "ArrowFunctionExpression":
          if (over.body !== child) return { kind: "maybe" };
          continue;
        case "ReturnStatement": {
          const fn = up.slice(0, i).reverse().find((u) => /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod)$/.test(u.type));
          return { kind: fn?.type === "FunctionDeclaration" && fn.id && PLACE.test(fn.id.name) ? "link" : "maybe" };
        }
        case "JSXAttribute": {
          const name = keyOf(over.name);
          return name === "key" || name === "src" ? undefined : { kind: LINKS.test(name) ? "link" : "maybe" };
        }
        case "ObjectProperty": {
          // `{ "/about": "About us" }`
          const holder = up[i - 1] ?? over;
          if (over.key === child) return over.computed ? { kind: "maybe" } : { kind: "use", among: holder.type === "ObjectExpression" ? holder.properties.flatMap((p) => (p.type === "ObjectProperty" && p.key.type === "StringLiteral" ? [p.key.value] : [])) : [] };
          const name = keyOf(over.key);
          if (/^(?:to|href|link|pathname)$/.test(name)) return { kind: "link" };
          if (/^(?:endpoint|api|baseURL|src|file|icon|image)$/i.test(name)) return undefined;
          // The whole list or file of addresses it's in.
          let top = i - 1;
          while (top > 0 && /^(?:ObjectExpression|ObjectProperty|ArrayExpression|TSAsExpression|TSSatisfiesExpression)$/.test(up[top - 1].type)) top--;
          return { kind: "link", among: textsIn(up[top] ?? holder) };
        }
        case "ArrayExpression":
          return { kind: "use", among: textsIn(over) };
        case "TSLiteralType":
          return { kind: "use", among: textsIn(up[i - 1] ?? over) };
        case "VariableDeclarator":
          return { kind: over.id.type === "Identifier" && PLACE.test(over.id.name) && !/api|url|endpoint/i.test(over.id.name) ? "link" : "maybe" };
        case "AssignmentExpression":
          return { kind: /\b(?:location|href)$/.test(says(over.left)) ? "link" : "maybe" };
        case "BinaryExpression": {
          if (!/^[!=]==?$/.test(over.operator)) return { kind: "maybe" };
          return { kind: PLACE.test(says(over.left === child ? over.right : over.left)) ? "use" : "maybe" };
        }
        case "SwitchCase": {
          const on = up[i - 1];
          return { kind: on?.type === "SwitchStatement" && PLACE.test(says(on.discriminant)) ? "use" : "maybe" };
        }
        case "CallExpression":
        case "NewExpression":
        case "OptionalCallExpression": {
          if (over.callee === child) return undefined;
          const { callee } = over;
          const member = callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression" ? callee : undefined;
          const name = keyOf(member ? member.property : callee);
          const on = member ? says(member.object) : "";
          if (GOES.test(name) && (!member || (/rout|hist|navig|locat/i.test(on) && over.arguments[0] === child))) return { kind: "link" };
          if (MATCHES.test(name)) return { kind: "use" };
          if (/^(?:startsWith|endsWith|includes|indexOf|match)$/.test(name) && PLACE.test(on)) return { kind: "use" };
          return ASKS.test(name) || /FileRoute$/.test(name) || callee.type === "Import" ? undefined : { kind: "maybe" };
        }
        case "ImportDeclaration":
        case "ExportNamedDeclaration":
        case "ExportAllDeclaration":
        case "ImportExpression":
        case "Directive":
          return undefined;
        default:
          return { kind: "maybe" };
      }
    }
    return { kind: "maybe" };
  };
  walk(parseCode(code, file), (node, up) => {
    if (node.type !== "StringLiteral" && node.type !== "TemplateLiteral") return;
    const text = node.type === "StringLiteral" ? node.value : node.quasis.map((q, i) => q.value.raw + (i < node.expressions.length ? `\0${i}\0` : "")).join("");
    const parent = up.at(-1);
    const relative = parent?.type === "JSXAttribute" && keyOf(parent.name) === "to" && /^(?:\.\.?\/)*[\w-]/.test(text);
    const m = /^(#|https?:\/\/[^/]+)?(\/[^?#]*)?(.*)$/s.exec(relative ? `/${text.replace(/^(?:\.\.?\/)+/, "")}` : text)!;
    if (!m[2] || m[2].startsWith("//") || /\s/.test(m[2]) || m[1]?.startsWith("http")) return;
    const found = role(node, up);
    if (!found) return;
    const line = node.loc!.start.line;
    out.push({ file, node, parts: m[2].split("/").slice(1), head: m[1] ?? "", tail: m[3], ...found, line, code: lines[line - 1].trim().slice(0, 160), ...(relative && { relative: true as const }) });
  });
  return out;
});

const free = (part: string) => /^[:$]/.test(part);
const open = (part: string | undefined) => part?.includes("\0") ?? false;
const whole = (part: string) => /^\0\d+\0$/.test(part);

/** Every place that has the address of one of `pages`, with the one it leads to. Not the routes' own. */
export function pageRefs(root: string, pages: string[], { base, hash }: { base?: string; hash?: boolean }, routes: (file: string, node: t.Node) => boolean): Ref[] {
  const split = pages.map((page) => ({ page, parts: page.split("/").slice(1) }));
  const start = base && base !== "vite" ? base.split("/").slice(1) : [];
  /** The page these parts lead to: the one with the most of them written out. */
  const leads = (parts: string[]): { page: string; sure: boolean } | undefined => {
    const own = parts.length > 1 && !parts.at(-1) ? parts.slice(0, -1) : parts;
    const fits = split.flatMap(({ page, parts: theirs }) => {
      if (theirs.length !== own.length) return [];
      let [score, sure] = [0, true];
      for (const [i, p] of theirs.entries()) {
        if (free(p)) {
          if (!own[i]) return [];
          if (open(own[i]) && !whole(own[i])) sure = false;
        } else if (own[i] === p) score += 1;
        else if (open(own[i])) sure = false;
        else return [];
      }
      return [{ page, score, sure }];
    });
    return fits.sort((a, b) => Number(b.sure) - Number(a.sure) || b.score - a.score)[0];
  };
  const out: Ref[] = [];
  for (const source of projectGraph(root).files.values()) {
    // A router writes this one by itself.
    if (/\.gen\.[jt]sx?$/.test(source.file)) continue;
    let found: Found[];
    try {
      found = read(source);
    } catch {
      continue;
    }
    for (const f of found) {
      if (routes(f.file, f.node)) continue;
      let [parts, head] = [f.parts, f.head];
      // A plain link has the sub-address too, and the `#`.
      if (start.length && start.every((p, i) => parts[i] === p)) {
        head += `/${start.join("/")}`;
        parts = parts.slice(start.length);
        if (!parts.length) parts = [""];
      }
      if (f.head === "#" && !hash) continue;
      const to = leads(parts);
      if (!to) continue;
      const beside = f.among?.filter((x) => leads(x.replace(/[?#].*$/, "").split("/").slice(1))?.sure).length;
      const guess = !to.sure || (beside !== undefined && (beside < 2 || beside < f.among!.length / 2)) || (f.relative && pages.some((p) => p !== to.page && p.endsWith(to.page)));
      out.push({ ...f, head, parts, page: to.page, kind: guess ? "maybe" : f.kind });
    }
  }
  return out;
}

export const asLink = ({ file, line, code }: Ref): PageLink => ({ file, line, code });

/** `to` with the parts that change filled in as they are in `parts`, an address of `from`. */
export function fill(from: string, to: string, parts: string[]): string[] {
  const values = new Map(from.split("/").slice(1).flatMap((p, i) => (free(p) ? [[p, parts[i]] as const] : [])));
  const next = to.split("/").slice(1).map((p) => values.get(p) ?? p);
  return parts.length > 1 && !parts.at(-1) ? [...next, ""] : next;
}

/** The change that has it lead to `parts`, written the way it is. */
export function pointed(ref: Ref, parts: string[], code: string): Insertion {
  const { node } = ref;
  let text = `${ref.head}/${parts.join("/")}${ref.tail}`;
  if (ref.relative) text = text.slice(1);
  const at = { at: node.start!, drop: node.end! - node.start! };
  if (node.type === "TemplateLiteral") {
    const now = text.replace(/\0(\d+)\0/g, (_, i: string) => `\${${code.slice(node.expressions[Number(i)].start!, node.expressions[Number(i)].end!)}}`);
    return { ...at, text: `\`${now}\`` };
  }
  const quote = code[node.start!];
  return { ...at, text: `${quote}${text}${quote}` };
}

