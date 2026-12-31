import type * as t from "@babel/types";
import { MOVED_ON, type PartEdit, type PartSettings } from "@point-edit/core";
import { parseCode } from "../code/checks.js";
import { optionJsx, jsxText } from "./elements.js";
import { attribute, attributeName, attributesOf, literalOf, setAttribute, tagName } from "./literals.js";
import { locate, type Spot } from "./move.js";
import { insertAll, type Insertion } from "./place.js";

/** What people can pick in a dropdown: the `<option>` tags in a select, or in a component that passes them on to one. */

type Option = { node: t.JSXElement; text: string; value?: t.JSXAttribute };
const MOST = 200;
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const blank = (c: t.Node) => (c.type === "JSXText" && !c.value.trim()) || (c.type === "JSXExpressionContainer" && c.expression.type === "JSXEmptyExpression");
const isOption = (c: t.Node): c is t.JSXElement => c.type === "JSXElement" && tagName(c.openingElement.name) === "option";

/** Its words, when they're written out. */
function wordsOf(option: t.JSXElement): string | undefined {
  const inside = option.children.filter((c) => !blank(c));
  if (!inside.length) return "";
  if (inside.length > 1) return undefined;
  const text = inside[0].type === "JSXText" ? inside[0].value : literalOf(inside[0]);
  return text === undefined ? undefined : squash(String(text));
}

/** Undefined when it isn't a dropdown. */
function read(element: t.JSXElement): Option[] | { why: string } | undefined {
  const inside = element.children.filter((c) => !blank(c));
  if (tagName(element.openingElement.name) !== "select" && !inside.some(isOption)) return undefined;
  if (inside.some((c) => c.type === "JSXElement" && tagName(c.openingElement.name) === "optgroup")) return { why: "Its options are in groups. Change them under Code." };
  if (!element.closingElement || inside.some((c) => !isOption(c))) return { why: "Its options are worked out in code. Change them under Code." };
  const options: Option[] = [];
  for (const node of inside as t.JSXElement[]) {
    const text = wordsOf(node);
    if (text === undefined) return { why: "Some of its options are worked out in code. Change them under Code." };
    options.push({ node, text, value: attributesOf(node.openingElement).find((a) => attributeName(a) === "value") });
  }
  return options;
}

export function optionsIn(element: t.JSXElement): PartSettings["options"] {
  const found = read(element);
  return Array.isArray(found) ? found.map((o) => o.text) : found;
}

/** Writes the options as they should be. Each one that stays keeps what else it has, such as its value. */
export function changeOptions(spot: Spot, now: string[], next: Extract<PartEdit, { do: "options" }>["options"]): { code: string } | { error: string } {
  const { code, file } = spot;
  let hit: ReturnType<typeof locate>;
  try {
    hit = locate(parseCode(code, file), spot);
  } catch {
    return { error: "That file doesn't parse right now. Fix it, then try again." };
  }
  if ("error" in hit) return hit;
  const element = hit.path.node as t.JSXElement;
  const old = read(element);
  if (!old) return { error: "That isn't a dropdown." };
  if ("why" in old) return { error: old.why };
  if (!Array.isArray(now) || !Array.isArray(next) || next.length > MOST) return { error: "Those options can't be used." };
  if (now.length !== old.length || old.some((o, i) => o.text !== now[i])) return { error: MOVED_ON };
  const kept = next.flatMap((o) => (o.from === undefined ? [] : [o.from]));
  if (kept.some((i) => !old[i]) || new Set(kept).size !== kept.length) return { error: MOVED_ON };
  if (!next.length) return { error: "A dropdown needs at least one option. Delete the dropdown instead." };
  const texts = next.map((o) => squash(String(o.text)).slice(0, 200));
  // An empty one that was there may be on purpose, such as for "nothing picked".
  if (next.some((o, i) => !texts[i] && (o.from === undefined || old[o.from].text))) return { error: "An option needs some text." };

  const valueOf = (o: Option) => (o.value ? literalOf(o.value.value) : o.text);
  const taken = new Set(kept.map((i) => valueOf(old[i])));
  /** A value for a new one, where the others have values of their own. */
  const fresh = (text: string) => {
    const base = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "option";
    let value = base;
    for (let n = 2; taken.has(value); n++) value = `${base}-${n}`;
    taken.add(value);
    return value;
  };
  const valued = old.some((o) => o.value);
  /** What a value that said the same as the words becomes, for what the dropdown starts on. */
  const became = new Map<unknown, string>();
  const written = next.map(({ from }, i) => {
    const text = texts[i];
    if (from === undefined) return optionJsx(text, valued ? fresh(text) : undefined);
    const { node, text: was, value } = old[from];
    const own = code.slice(node.start!, node.end!);
    if (text === was) return own;
    const edits: Insertion[] = [];
    const [start, end] = [node.openingElement.end!, node.closingElement?.start ?? undefined];
    if (end === undefined) return optionJsx(text, value && String(literalOf(value.value) ?? ""));
    edits.push({ at: start - node.start!, text: jsxText(text), drop: end - start });
    if (!value) became.set(was, text);
    else if (literalOf(value.value) === was) {
      edits.push({ at: value.start! - node.start!, text: attribute("value", text), drop: value.end! - value.start! });
      became.set(was, text);
    }
    return insertAll(own, edits);
  });

  const lineStart = code.lastIndexOf("\n", element.start! - 1) + 1;
  const outer = /^[ \t]*/.exec(code.slice(lineStart))![0];
  const first = old[0]?.node.start;
  const before = first == null ? "" : code.slice(code.lastIndexOf("\n", first - 1) + 1, first);
  const inner = first != null && !before.trim() ? before : `${outer}${outer.includes("\t") ? "\t" : "  "}`;
  const comments = element.children.filter((c) => c.type === "JSXExpressionContainer" && blank(c)).map((c) => code.slice(c.start!, c.end!));
  const [from, to] = [element.openingElement.end!, element.closingElement!.start!];
  const edits: Insertion[] = [{ at: from, text: `\n${[...comments, ...written].map((o) => inner + o).join("\n")}\n${outer}`, drop: to - from }];

  // What it starts on goes along with its option, or goes when that does.
  const start = attributesOf(element.openingElement).find((a) => attributeName(a) === "defaultValue");
  const on = start?.value ? literalOf(start.value) : undefined;
  const picked = on === undefined ? -1 : old.findIndex((o) => valueOf(o) === on);
  if (picked >= 0) {
    const change = became.has(on) ? became.get(on)! : kept.includes(picked) ? undefined : null;
    if (change !== undefined) {
      const done = setAttribute(code, element.openingElement, "defaultValue", change);
      if ("error" in done) return done;
      edits.push(...done);
    }
  }
  return { code: insertAll(code, edits) };
}
