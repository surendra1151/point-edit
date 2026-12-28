import type * as t from "@babel/types";
import type { AppScreens, GroupLayout } from "@point-edit/core";
import { parseCode } from "../code/checks.js";
import { locate, type Spot } from "./move.js";
import { besideOf, classNameOf, type Point } from "./place.js";
import { groupTag, indentAt, shift } from "./several.js";

/**
 * Something dropped to the side of a part that has others above and below
 * it (or above a part in a row): the part gets a row of its own first, and
 * what's dropped then goes before or after it like anywhere else.
 */

/** Tells an element how it sits in what's around it, which is the new row's job now. */
const OUTER = /^(?:-?m[tby]-|-?m-|flex-(?:1|auto|initial|none|\[)|grow|shrink|basis-|self-|justify-self-|place-self-|-?order-|col-|row-)/;
const STATE = /(?:^|:)(?:group|peer|hover|focus|active|disabled|aria|data)(?:[-:[]|$)/;
const isOuter = (name: string) => {
  const at = name.lastIndexOf(":");
  return OUTER.test(name.slice(at + 1)) && !STATE.test(name.slice(0, at + 1));
};

const isHtml = (el: t.JSXElement) => el.openingElement.name.type === "JSXIdentifier" && /^[a-z]/.test(el.openingElement.name.name);

/** The code with the part at `spot` in a row (or column) of its own, and where it and `also` are in there. */
export function giveRow(
  spot: Spot,
  layout: GroupLayout,
  { tailwind, screens }: { tailwind: boolean; screens?: AppScreens },
  also?: Spot,
): { code: string; at: Point; also?: Point } | { error: string } {
  const { code, file } = spot;
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return { error: "That file doesn't parse right now. Fix it, then try again." };
  }
  const hit = locate(ast, spot);
  if ("error" in hit) return hit;
  const other = also && locate(ast, also);
  if (other && "error" in other) return other;
  const el = hit.path.node as t.JSXElement;
  const beside = besideOf(ast, el);
  const [start, end] = [beside.slot.start!, beside.slot.end!];

  // What changes, as pieces of the old code, so every place can be followed.
  const cuts: { from: number; to: number; text: string }[] = [];
  let outer: string[] = [];
  const cls = classNameOf(el);
  // A component decides itself what its classes do, so they stay with it.
  if (tailwind && cls && cls !== "computed" && isHtml(el)) {
    const own = cls.value.split(/\s+/).filter(Boolean);
    outer = own.filter(isOuter);
    if (outer.length) {
      const rest = own.filter((c) => !isOuter(c)).join(" ");
      const attr = el.openingElement.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === "className")!;
      if (rest) cuts.push({ from: cls.start, to: cls.end, text: `"${rest}"` });
      else cuts.push({ from: attr.start! - (/\s/.test(code[attr.start! - 1]) ? 1 : 0), to: attr.end!, text: "" });
    }
  }
  // A list's items need their key on what's around them.
  const key = beside.perItem && el.openingElement.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === "key");
  if (key) cuts.push({ from: key.start! - (/\s/.test(code[key.start! - 1]) ? 1 : 0), to: key.end!, text: "" });

  const indent = indentAt(code, start);
  const open = groupTag(layout, tailwind, screens, outer).replace(/^<div/, `<div${key ? ` ${code.slice(key.start!, key.end!)}` : ""}`);
  // The lines inside go one step in.
  const moved = shift(code, file, start, end, (line) => `  ${line}`).split("\n");
  let line = start;
  code
    .slice(start, end)
    .split("\n")
    .forEach((was, i) => {
      if (moved[i] !== was) cuts.push({ from: line, to: line, text: "  " });
      line += was.length + 1;
    });
  cuts.push({ from: start, to: start, text: `${open}\n${indent}  ` }, { from: end, to: end, text: `\n${indent}</div>` });
  cuts.sort((a, b) => a.from - b.from || a.to - b.to);

  let next = "";
  let at = 0;
  for (const c of cuts) {
    next += code.slice(at, c.from) + c.text;
    at = c.to;
  }
  next += code.slice(at);
  const point = (node: t.Node): Point => {
    // What's added right where it starts comes before it.
    const by = cuts.filter((c) => c.to <= node.start!).reduce((n, c) => n + c.text.length - (c.to - c.from), 0);
    const before = next.slice(0, node.start! + by);
    const from = before.lastIndexOf("\n") + 1;
    return { line: before.split("\n").length, column: before.length - from + 1 };
  };
  return { code: next, at: point(el), ...(other && { also: point(other.path.node) }) };
}
