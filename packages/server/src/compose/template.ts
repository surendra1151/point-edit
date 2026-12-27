import type * as t from "@babel/types";
import type { SettingValue } from "@point-edit/core";
import { walk } from "../code/checks.js";
import { attributeName, tagName } from "./literals.js";

/**
 * Parts that are the same but for their texts and values: one can be made
 * from all of them (a list's item, a component), with what differs filled in.
 */

export type Leaf = {
  start: number;
  end: number;
  value: SettingValue;
  /** What to call it, from where it stands. */
  name: string;
  /** Where it stands: between tags, as an attribute's value, or inside other code. */
  as: "text" | "attribute" | "code";
  /** Words or an address, and not a class or a type. */
  content: boolean;
  /** An element's own id, or a reference to one: each copy needs its own. */
  id: boolean;
};

const CONTENT = /^(?:alt|src|href|title|placeholder|label|aria-label|value|defaultValue|name|description|text|heading|caption|subtitle)$/;
const ID = /^(?:id|htmlFor|aria-(?:labelledby|describedby|controls))$/;
const camel = (name: string) => name.replace(/[-:_ ]+(\w)/g, (_, c: string) => c.toUpperCase()).replace(/[^\w$]/g, "");
const RESERVED = /^(?:key|ref|children|class|default|new|in|do|if|for|case|this|null|true|false|return|delete|switch|enum|function|const|let|var|import|export|typeof|void|with|while|try|catch|throw|super|static|yield|await)$/;

const textName = (holder: t.JSXElement | undefined) => {
  const tag = holder ? tagName(holder.openingElement.name) : "";
  if (/^h[1-6]$/.test(tag)) return "title";
  if (/^(?:button|a|label)$/.test(tag)) return "label";
  if (/[A-Z]/.test(tag)) {
    const own = tag.split(".").at(-1)!;
    return own[0].toLowerCase() + own.slice(1);
  }
  return "text";
};

/** The words and values written out in an element, in order, and what's left of it without them. */
export function leavesOf(code: string, element: t.JSXElement): { leaves: Leaf[]; rest: string } {
  const leaves: Leaf[] = [];
  walk(element, (n, up) => {
    const parent = up.at(-1);
    if (n.type === "JSXText") {
      const raw = code.slice(n.start!, n.end!);
      if (!raw.trim()) return;
      const start = n.start! + raw.length - raw.trimStart().length;
      const holder = [...up].reverse().find((x): x is t.JSXElement => x.type === "JSXElement") ?? element;
      leaves.push({ start, end: n.end! - (raw.length - raw.trimEnd().length), value: n.value.trim().replace(/\s*\n\s*/g, " "), name: textName(holder), as: "text", content: true, id: false });
      return;
    }
    if (n.type !== "StringLiteral" && n.type !== "NumericLiteral" && n.type !== "BooleanLiteral") return;
    if (up.some((x) => x.type.startsWith("TS") && !/^TS(?:As|Satisfies|NonNull)Expression$/.test(x.type))) return;
    if (parent?.type === "ObjectProperty" && parent.key === n) return;
    const direct = parent?.type === "JSXExpressionContainer" ? up.at(-2) : parent;
    const attribute = direct?.type === "JSXAttribute" ? direct : undefined;
    const between = parent?.type === "JSXExpressionContainer" && !attribute;
    if (between && !String(n.value).trim()) return;
    const name = attribute ? attributeName(attribute) : "";
    const holder = [...up].reverse().find((x): x is t.JSXElement => x.type === "JSXElement") ?? element;
    const component = !/^[a-z]/.test(tagName(holder.openingElement.name));
    const inTag = attribute ? { as: attribute.value === n ? ("attribute" as const) : ("code" as const) } : { as: "code" as const };
    leaves.push({
      start: n.start!,
      end: n.end!,
      value: n.value,
      name: attribute ? camel(name) : between ? textName(holder) : "value",
      ...inTag,
      content: between || CONTENT.test(name) || Boolean(attribute && component && n.type === "StringLiteral" && !/^(?:className|class|id|type|variant|size|color|tone)$/.test(name)),
      id: ID.test(name) && typeof n.value === "string",
    });
  });
  leaves.sort((a, b) => a.start - b.start);
  let rest = "";
  let at = element.start!;
  for (const l of leaves) {
    rest += `${code.slice(at, l.start)}\0${l.as[0]}`;
    at = l.end;
  }
  rest += code.slice(at, element.end!);
  return { leaves, rest: rest.replace(/\s*\n\s*/g, "").replace(/\s+/g, " ") };
}

/** Different names for all of them, none of them `taken`. */
export function nameLeaves(leaves: Leaf[], taken: Set<string>): string[] {
  const used = new Set(taken);
  return leaves.map((l) => {
    const base = !l.name || RESERVED.test(l.name) || !/^[A-Za-z_$]/.test(l.name) ? `${l.name && /^[A-Za-z]/.test(l.name) ? l.name : "item"}Value` : l.name;
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}${i}`;
    used.add(name);
    return name;
  });
}

/** `expression` where the leaf stands. */
export const inPlaceOf = (leaf: Leaf, expression: string) => (leaf.as === "code" ? expression : `{${expression}}`);
