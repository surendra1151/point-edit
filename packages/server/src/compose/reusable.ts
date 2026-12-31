import type * as t from "@babel/types";
import { inFlow, respace } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { attributeName, attributesOf, tagName } from "./literals.js";
import { onlyElement } from "./move.js";
import { addImport, classNameOf, findJsxAt, importLine, importPath, insertAll, type Insertion } from "./place.js";
import { elementComponent } from "./elements.js";

/**
 * A draft of one element as a component of the project: its look is written
 * once, in its own file, and each use brings its own words, margins and what
 * it does. The copies that were added before can become uses of it.
 */

type Source = { code: string; file: string };
const html = (tag: string) => /^[a-z]/.test(tag);
/** Without what its place gave it: margins, and keeping its own size there. */
const ownLook = (classes: string) => respace(inFlow(classes), "").split(/\s+/).filter((c) => c && !/^self-(?:start|center|end)$/.test(c));
/** The look, whatever place it's in. */
const look = (classes: string) => ownLook(classes).sort().join(" ");
/** What its place gave it. */
const margins = (classes: string) => {
  const own = new Set(ownLook(classes));
  return classes.split(/\s+/).filter((c) => c && !own.has(c)).join(" ");
};
/** Its words, when that's all there is in it; null when there's more. */
function wordsOf(element: t.JSXElement, code: string): string | null {
  const inside = element.children.filter((c) => c.type !== "JSXText" || c.value.trim());
  if (!inside.length || inside.some((c) => c.type !== "JSXText")) return null;
  return code.slice(element.openingElement.end!, element.closingElement!.start!).trim().replace(/\s*\n\s*/g, " ");
}
const only = ({ code, file }: Source) => {
  const at = onlyElement(code, file);
  return at && (findJsxAt(parseCode(code, file), at.line, at.column)?.node as t.JSXElement | undefined);
};

/** What a use can bring of its own. */
export type Takes = { className: boolean; words: boolean; props: boolean };
export type Reusable = {
  /** Ways to write it, the one that lets a use change the most first. */
  ways: { code: string; takes: Takes }[];
  /** The words a use starts with. */
  words: string | null;
  /** It has more in it than words, the same for every use. */
  fixed: boolean;
};

const LINE = /[`\\]|\$\{/g;
const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": "\u00a0" };
const plain = (words: string) => words.replace(/&\w+;/g, (e) => ENTITIES[e] ?? e);

/** The component file for a draft, or why there's no point in one. */
export function reusableFrom(draft: Source & { name: string }, name: string): Reusable | { error: string } {
  const element = only(draft);
  const { code } = draft;
  const none: Takes = { className: false, words: false, props: false };
  const asIs = { code: code.replace(new RegExp(`(export\\s+default\\s+function\\s+)${draft.name}\\b`), `$1${name}`), takes: none };
  // One with state or conditions is a component as it is.
  if (!element) return { ways: [asIs], words: null, fixed: false };
  const { name: tagNode, attributes } = element.openingElement;
  const tag = tagName(tagNode);
  const words = wordsOf(element, code);
  if (!html(tag) && !attributes.length && (words !== null || !element.children.length))
    return { error: `It's your own ${tag} already, so it can be used again as it is. Change its look first to save it as another one.` };

  const typed = draft.file.endsWith(".tsx");
  const base = element.start!;
  const cls = classNameOf(element);
  const write = (withClass: boolean, withWords: boolean): Reusable["ways"][number] => {
    const edits: Insertion[] = [{ at: attributes.at(-1)?.end ?? tagNode.end!, text: `${withClass && !cls ? " className={className}" : ""} {...props}` }];
    if (withClass && cls && cls !== "computed") {
      // Margins belong to a place, not to the look.
      const own = ownLook(cls.value).join(" ").replace(LINE, "\\$&");
      const text = `\`${own ? `${own} ` : ""}\${className}\``;
      edits.push({ at: cls.start, text: code[cls.start - 1] === "=" ? `{${text}}` : text, drop: cls.end - cls.start });
    }
    if (withWords) edits.push({ at: element.openingElement.end!, text: "{children}", drop: element.closingElement!.start! - element.openingElement.end! });
    const jsx = insertAll(code.slice(base, element.end!), edits.map((e) => ({ ...e, at: e.at - base })));
    const taken = [withClass && 'className = ""', withWords && `children = ${JSON.stringify(plain(words!))}`, "...props"].filter(Boolean).join(", ");
    const type = typed ? `: ComponentProps<${html(tag) ? `"${tag}"` : `typeof ${tag}`}>` : "";
    const head = code.slice(0, code.search(/export\s+default\s+function/));
    const out = `${head}export default function ${name}({ ${taken} }${type}) {\n  return (\n    ${jsx}\n  );\n}\n`;
    const done = typed ? addImport(out, draft.file, "ComponentProps", 'import type { ComponentProps } from "react";') : { code: out };
    return { code: "error" in done ? out : done.code, takes: { className: withClass, words: withWords, props: true } };
  };
  const can = cls !== "computed";
  const said = words !== null;
  return { ways: [...(can ? [write(true, said)] : []), write(false, said), ...(said ? [...(can ? [write(true, false)] : []), write(false, false)] : []), asIs], words, fixed: !said && element.children.some((c) => c.type !== "JSXText" || Boolean(c.value.trim())) };
}

/** What the draft is from then on: one use of the component. */
export const useOfIt = (example: string, exampleFile: string, name: string, file: string, words: string | null) =>
  elementComponent(example, words === null ? `<${name} />` : `<${name}>${words}</${name}>`, importLine(name, "default", importPath(exampleFile, file)));

export type Copy = { start: number; end: number; element: t.JSXElement };
/** Elements in a file that are this draft: the same look and make. Words, margins and what they do can differ. */
export function copiesIn(draft: Source, target: Source): Copy[] {
  const mine = only(draft);
  if (!mine) return [];
  const tag = tagName(mine.openingElement.name);
  if (!target.code.includes(`<${tag}`)) return [];
  const value = (code: string, a: t.JSXAttribute) => (a.value ? code.slice(a.value.start!, a.value.end!).replace(/^\{(["'])(.*)\1\}$/, '"$2"').replace(/^'(.*)'$/, '"$1"') : "");
  const given = (code: string, e: t.JSXElement) => new Map(attributesOf(e.openingElement).filter((a) => attributeName(a) !== "className").map((a) => [attributeName(a), value(code, a)]));
  const squeeze = (code: string, e: t.JSXElement) => (e.closingElement ? code.slice(e.openingElement.end!, e.closingElement.start!).replace(/\s+/g, " ").replace(/> | </g, (s) => s.trim()).trim() : "");
  const own = given(draft.code, mine);
  const cls = classNameOf(mine);
  if (cls === "computed" || mine.openingElement.attributes.some((a) => a.type === "JSXSpreadAttribute")) return [];
  // With no look of its own, every plain one would be a copy.
  if (html(tag) ? !cls || !look(cls.value) : !own.size && !cls) return [];
  const words = wordsOf(mine, draft.code);
  const inner = squeeze(draft.code, mine);
  const found: Copy[] = [];
  let ast: t.File;
  try {
    ast = parseCode(target.code, target.file);
  } catch {
    return [];
  }
  walk(ast, (n) => {
    if (n.type !== "JSXElement" || tagName(n.openingElement.name) !== tag || n.openingElement.attributes.some((a) => a.type === "JSXSpreadAttribute")) return;
    const theirs = classNameOf(n);
    if (theirs === "computed" || look(theirs?.value ?? "") !== look(cls?.value ?? "")) return;
    const has = given(target.code, n);
    if ([...own.keys()].some((k) => !has.has(k))) return;
    // The project's own component is used for many things: only the very same is this one.
    if (!html(tag) && [...has].some(([k, v]) => own.get(k) !== v)) return;
    if (words === null ? squeeze(target.code, n) !== inner : wordsOf(n, target.code) === null) return;
    // One in another goes with it.
    if (found.some((f) => f.start <= n.start! && f.end >= n.end!)) return;
    found.push({ start: n.start!, end: n.end!, element: n });
  });
  return found;
}

/** A file with its copies of the draft as uses of the component. */
export function useInstead(draft: Source, target: Source, component: { name: string; file: string; takes: Takes }): { code: string; count: number } | null {
  const copies = copiesIn(draft, target);
  const mine = only(draft)!;
  const own = new Map(attributesOf(mine.openingElement).map((a) => [attributeName(a), a.value ? draft.code.slice(a.value.start!, a.value.end!) : ""]));
  const { name, takes } = component;
  const edits: Insertion[] = [];
  for (const { element, start, end } of copies) {
    const rest = attributesOf(element.openingElement).filter((a) => attributeName(a) !== "className" && own.get(attributeName(a)) !== (a.value ? target.code.slice(a.value.start!, a.value.end!) : ""));
    const cls = classNameOf(element);
    const place = cls && cls !== "computed" ? margins(cls.value) : "";
    const words = wordsOf(element, target.code);
    const stays = rest.filter((a) => attributeName(a) !== "key");
    // What this one has of its own must not get lost.
    if ((place && !takes.className) || (stays.length && !takes.props) || (words !== null && words !== wordsOf(mine, draft.code) && !takes.words)) continue;
    const attributes = [...rest.map((a) => target.code.slice(a.start!, a.end!)), place && `className="${place}"`].filter(Boolean).join(" ");
    const open = `<${name}${attributes ? ` ${attributes}` : ""}`;
    edits.push({ at: start, text: words !== null && takes.words ? `${open}>${words}</${name}>` : `${open} />`, drop: end - start });
  }
  if (!edits.length) return null;
  const done = addImport(insertAll(target.code, edits), target.file, name, importLine(name, "default", importPath(target.file, component.file)));
  return "error" in done ? null : { code: done.code, count: edits.length };
}
