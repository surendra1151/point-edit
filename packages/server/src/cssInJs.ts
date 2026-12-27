import type * as t from "@babel/types";
import { statements, withoutComments } from "./design/theme.js";

/**
 * Style changes written into CSS-in-JS: the `styled.div\`…\`` that an
 * element's tag names, in the same file (styled-components, Emotion,
 * Linaria). One declaration is changed or added and nothing else. Anything
 * that would also change something the preview didn't show is refused.
 */

/** Inside a template, each `${…}` stands as one of these characters, so the CSS around it can be read. */
const FIXED = "\u0001";
/** One that depends on props. */
const COMPUTED = "\u0002";

/** A template's CSS. `masked` is the same text, at the same positions, without code or comments. */
export type Css = { source: string; masked: string };
export type StyleHome = { name: string; start: number; end: number; css: Css; note?: string };

type Declared = { name: string; init?: t.Node | null; exported: boolean };

function topLevel(ast: t.File): Declared[] {
  return ast.program.body.flatMap((node) => {
    const exported = node.type === "ExportNamedDeclaration";
    const declaration = exported ? node.declaration : node;
    if (declaration?.type !== "VariableDeclaration") return [];
    return declaration.declarations.flatMap((d) => (d.id.type === "Identifier" ? [{ name: d.id.name, init: d.init, exported }] : []));
  });
}

/** What `styled(X)` or `styled.div` is made from: the name X, "" for an HTML tag, null when it isn't styled at all. */
function madeFrom(tag: t.Node): string | null {
  let node: t.Node = tag;
  let base = "";
  for (let hops = 0; hops < 10; hops++) {
    if (node.type === "TSInstantiationExpression" || node.type === "TSAsExpression") node = node.expression;
    else if (node.type === "MemberExpression") node = node.object;
    else if (node.type === "CallExpression") {
      if (node.callee.type === "Identifier" && node.arguments[0]?.type === "Identifier") base = node.arguments[0].name;
      node = node.callee;
    } else break;
  }
  return node.type === "Identifier" && node.name === "styled" ? base : null;
}

const isFunction = (node: t.Node | null | undefined) =>
  node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression";

function cssOf(code: string, quasi: t.TemplateLiteral, declared: Declared[]): Css {
  const start = quasi.quasis[0].start!;
  const end = quasi.quasis[quasi.quasis.length - 1].end!;
  let masked = code.slice(start, end);
  for (const expr of quasi.expressions) {
    const from = code.lastIndexOf("${", expr.start!) - start;
    const to = code.indexOf("}", expr.end!) + 1 - start;
    const named = expr.type === "Identifier" ? declared.find((d) => d.name === expr.name)?.init : undefined;
    const computed = isFunction(expr) || isFunction(named);
    masked = masked.slice(0, from) + (computed ? COMPUTED : FIXED).repeat(to - from) + masked.slice(to);
  }
  // `//` comments too: these libraries drop them.
  masked = withoutComments(masked).replace(/^([ \t]*)\/\/.*$/gm, (line) => " ".repeat(line.length));
  return { source: code.slice(start, end), masked };
}

/** Where an element's styles are written in this file, or why a style change can't be. */
export function styleHome(ast: t.File, code: string, opening: t.JSXOpeningElement, uses: (name: string) => number): StyleHome | { error: string } {
  const tag = opening.name;
  if (tag.type !== "JSXIdentifier" || /^[a-z]/.test(tag.name))
    return { error: "Its styles aren't written in this file as a styled component, so there's no exact place for a style change." };
  const { name } = tag;
  const declared = topLevel(ast);
  const own = declared.filter((d) => d.name === name);
  if (own.length !== 1) return { error: `${name} is defined in another file or a library, so its styles can't be written here.` };
  const { init, exported } = own[0];
  if (init?.type !== "TaggedTemplateExpression" || madeFrom(init.tag) === null)
    return { error: `${name} isn't written as styled CSS text, so its styles can't be changed exactly.` };
  if (exported) return { error: `${name} is exported, so other files may use it and would change too.` };
  const count = uses(name);
  if (count > 1) return { error: `${name} is used in ${count} places in this file, and all of them would change. Give this one its own styles.` };
  const css = cssOf(code, init.quasi, declared);
  const heirs = declared.filter((d) => d.init?.type === "TaggedTemplateExpression" && madeFrom(d.init.tag) === name).map((d) => d.name);
  const start = init.quasi.quasis[0].start!;
  return {
    name,
    start,
    end: start + css.source.length,
    css,
    ...(heirs.length && { note: `${heirs.join(" and ")} ${heirs.length === 1 ? "builds" : "build"} on ${name}, so ${heirs.length === 1 ? "it changes" : "they change"} too unless ${heirs.length === 1 ? "it sets" : "they set"} their own.` }),
  };
}

/** Whether setting one property can change what the other comes to. */
const related = (a: string, b: string) =>
  a.startsWith(`${b}-`) || b.startsWith(`${a}-`) || (a === "font" && b === "line-height") || (a === "line-height" && b === "font");

/** Sets one declaration in a template's own rules (not in `&:hover` or `@media`). */
export function setDeclaration({ source, masked }: Css, property: string, value: string): { css: Css; note?: string } | { error: string } {
  if (/[`\\]|\$\{/.test(value)) return { error: `\`${value}\` can't go inside a template string.` };
  const splice = (at: number, to: number, text: string): Css => ({
    source: source.slice(0, at) + text + source.slice(to),
    masked: masked.slice(0, at) + text + masked.slice(to),
  });
  const own = statements(masked).flatMap((s) => {
    // `${mixin}` can stand before a declaration with no semicolon.
    const m = s.body === null && /^((?:[\u0001\u0002]+\s*)?)([a-z-]+)(\s*:\s*)([\s\S]+)$/i.exec(s.prelude);
    if (!m) return [];
    const start = s.offset + m[1].length;
    const valueStart = start + m[2].length + m[3].length;
    return [{ property: m[2].toLowerCase(), start, valueStart, end: s.offset + s.prelude.length }];
  });
  const same = own.filter((d) => d.property === property).pop();
  const clash = own.filter((d) => related(d.property, property)).pop();
  if (same && !(clash && clash.start > same.start)) {
    const old = masked.slice(same.valueStart, same.end);
    const was = source.slice(same.valueStart, same.end);
    if (old.includes(COMPUTED)) return { error: `\`${property}\` depends on a prop here, so change it in the code.` };
    const important = /!important$/.test(old) && !/!important$/.test(value) ? " !important" : "";
    return {
      css: splice(same.valueStart, same.end, value + important),
      ...(old.includes(FIXED) && { note: `\`${property}\` was ${was.replace(/\s+/g, " ")}; now it's a fixed value.` }),
    };
  }
  const last = clash ?? own[own.length - 1];
  if (!last) return { css: splice(0, 0, `\n  ${property}: ${value};${/^\s*\n/.test(source) ? "" : "\n"}`) };
  const indent = /(?:^|\n)([ \t]*)$/.exec(source.slice(0, last.start))?.[1];
  const closed = masked[last.end] === ";";
  const at = closed ? last.end + 1 : last.end;
  return { css: splice(at, at, `${closed ? "" : ";"}${indent === undefined ? " " : `\n${indent}`}${property}: ${value};`) };
}
