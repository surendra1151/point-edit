import type * as t from "@babel/types";
import type { SettingValue } from "@point-edit/core";
import type { Insertion } from "./place.js";

/** Values written out in the code, and how to write them. */

/** What a value is once casts are off. */
export function bare(node: t.Node | null | undefined): t.Node | null | undefined {
  while (node && /^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ParenthesizedExpression|TSTypeAssertion)$/.test(node.type))
    node = (node as t.TSAsExpression).expression;
  return node;
}

/** The text, number or true/false a node stands for; undefined when code works it out. */
export function literalOf(node: t.Node | null | undefined): SettingValue | undefined {
  if (!node) return undefined;
  if (node.type === "JSXExpressionContainer") return literalOf(node.expression);
  if (node.type === "StringLiteral" || node.type === "NumericLiteral" || node.type === "BooleanLiteral") return node.value;
  if (node.type === "TemplateLiteral" && !node.expressions.length) return node.quasis[0].value.cooked ?? undefined;
  if (node.type === "UnaryExpression" && node.operator === "-" && node.argument.type === "NumericLiteral") return -node.argument.value;
  return undefined;
}

/** As an expression. `like` is the code it takes the place of, whose quotes it keeps. */
export function written(value: SettingValue, like = ""): string {
  if (typeof value !== "string") return String(value);
  const json = JSON.stringify(value);
  return like.startsWith("'") ? `'${json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'` : json;
}

/** As an attribute: `label="Save"`, `disabled`, `max={3}`. Text between quotes can't hold escapes. */
export function attribute(name: string, value: SettingValue): string {
  if (value === true) return name;
  if (typeof value === "string" && !/["&\\\n\r]/.test(value)) return `${name}="${value}"`;
  return `${name}={${written(value)}}`;
}

export const attributeName = (a: t.JSXAttribute) =>
  a.name.type === "JSXIdentifier" ? a.name.name : `${a.name.namespace.name}:${a.name.name.name}`;
export const attributesOf = (tag: t.JSXOpeningElement) => tag.attributes.filter((a): a is t.JSXAttribute => a.type === "JSXAttribute");
export const tagName = (name: t.JSXOpeningElement["name"]): string =>
  name.type === "JSXIdentifier" ? name.name : name.type === "JSXMemberExpression" ? `${tagName(name.object)}.${name.property.name}` : `${name.namespace.name}:${name.name.name}`;

const indentAt = (code: string, offset: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf("\n", offset - 1) + 1))![0];
const startsLine = (code: string, offset: number) => !code.slice(code.lastIndexOf("\n", offset - 1) + 1, offset).trim();

/** Sets, changes or (null) takes away one attribute of a tag. What code works out is left alone. */
export function setAttribute(code: string, tag: t.JSXOpeningElement, name: string, value: SettingValue | null): Insertion[] | { error: string } {
  const own = attributesOf(tag).filter((a) => attributeName(a) === name).at(-1);
  if (own) {
    if (own.value && literalOf(own.value) === undefined) return { error: `${name} is worked out in code here, so change it there.` };
    if (value !== null) return [{ at: own.start!, text: attribute(name, value), drop: own.end! - own.start! }];
    const from = own.start! - /\s*$/.exec(code.slice(0, own.start!))![0].length;
    return [{ at: from, text: "", drop: own.end! - from }];
  }
  if (value === null) return [];
  const last = tag.attributes.at(-1);
  const at = last?.end ?? (tag.typeArguments ?? tag.typeParameters)?.end ?? tag.name.end!;
  const line = last && startsLine(code, last.start!) ? `\n${indentAt(code, last.start!)}` : " ";
  return [{ at, text: `${line}${attribute(name, value)}` }];
}
