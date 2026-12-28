import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import { LAYER_ATTR, type AppScreens, type GroupLayout, type PartEdit, type PlacePosition } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { giveRow } from "./aside.js";
import { locate, moveJsx, type Spot } from "./move.js";
import { beside, editPart, htmlTag, inList } from "./part.js";
import { classNameOf } from "./place.js";

/**
 * Edits to several parts at once, and the containers around them: delete,
 * duplicate, move or group what's selected, and take a group apart again.
 * Every step changes the lines the next one counts on, so the parts are
 * marked first and found again by their mark.
 */

type Done = { code: string } | { error: string };
type Edit = Extract<PartEdit, { do: "delete" | "duplicate" | "group" | "move" }>;

const MARK = "data-point-edit-part";
const MARKED = new RegExp(` ${MARK}="\\d+"`, "g");
const UNREADABLE = "That file doesn't parse right now. Fix it, then try again.";

const opening = (path: NodePath) => (path.node as t.JSXElement).openingElement;
/** Right after the tag's name, where an attribute can go. */
const afterName = (tag: t.JSXOpeningElement) => (tag.typeArguments ?? tag.typeParameters)?.end ?? tag.name.end!;

/** Where the marked part is now. A copy after it has the same mark, so the first one counts. */
function find(code: string, file: string, mark: number): { line: number; column: number } {
  let at: { line: number; column: number } | undefined;
  walk(parseCode(code, file), (n) => {
    if (n.type !== "JSXElement") return;
    const { attributes, loc } = n.openingElement;
    if (!attributes.some((a) => a.type === "JSXAttribute" && a.name.name === MARK && a.value?.type === "StringLiteral" && a.value.value === String(mark))) return;
    at ??= { line: loc!.start.line, column: loc!.start.column + 1 };
  });
  if (!at) throw new Error("Lost track of a part while changing the code. Nothing was changed.");
  return at;
}

const isBlank = (n: t.Node) => n.type === "JSXText" && !n.value.trim();
const isJsxParent = (n: t.Node | null | undefined): n is t.JSXElement | t.JSXFragment => n?.type === "JSXElement" || n?.type === "JSXFragment";
export const indentAt = (code: string, offset: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf("\n", offset - 1) + 1))![0];

/** Shifts the lines after the first one, but never a line inside a template string, where spaces are content. */
export function shift(code: string, file: string, start: number, end: number, change: (line: string) => string): string {
  const strings: [number, number][] = [];
  walk(parseCode(code, file), (n) => {
    if (n.type === "TemplateElement") strings.push([n.start!, n.end!]);
  });
  let at = start;
  return code
    .slice(start, end)
    .split("\n")
    .map((line, i) => {
      const from = at;
      at += line.length + 1;
      return !i || !line.trim() || strings.some(([a, b]) => from > a && from <= b) ? line : change(line);
    })
    .join("\n");
}

const space = (px: number) => (px % 4 === 0 && px <= 384 ? String(px / 4) : `[${px}px]`);
const ALIGN = { start: "flex-start", center: "center", end: "flex-end", baseline: "baseline" };

/** Narrower than this, two things that don't fit side by side stay so only when that's how they were put. */
const NARROW = 600;
/** The app's own name for the size from which there's room for two: the one nearest to a tablet. */
const roomFrom = (screens: AppScreens | undefined, width: number) =>
  screens && !screens.why
    ? Object.entries(screens.names)
        .filter(([, px]) => px >= NARROW && px <= Math.min(width, 1100))
        .sort((a, b) => Math.abs(a[1] - 768) - Math.abs(b[1] - 768))[0]?.[0]
    : undefined;

/** The opening tag of a new group. `outer`: classes that place it in what's around it. */
export function groupTag(layout: GroupLayout, tailwind: boolean, screens?: AppScreens, outer: string[] = []): string {
  if (!["row", "column", "grid"].includes(layout.flow)) return "<div>";
  const gap = Math.min(400, Math.max(0, Math.round(Number(layout.gap) || 0)));
  const align = layout.align && Object.hasOwn(ALIGN, layout.align) ? layout.align : undefined;
  const row = layout.flow === "row";
  const back = layout.reverse === true;
  const stack = Number(layout.stack) >= NARROW ? Number(layout.stack) : 0;
  if (layout.flow === "grid" || (row && stack)) {
    const from = stack ? roomFrom(screens, stack) : undefined;
    const FIT = "repeat(auto-fit, minmax(min(16rem, 100%), 1fr))";
    const [first, ...sides] =
      layout.flow === "grid"
        ? ["grid", "grid-cols-2"]
        : ["flex", "flex-row", align && `items-${align}`].filter((c): c is string => Boolean(c));
    // No name to go by: as many columns as there's room for.
    const sized = !stack ? sides : from ? [...(row ? ["flex-col"] : []), ...sides.map((c) => `${from}:${c}`)] : null;
    const classes = sized ? [first, ...sized] : ["grid", `grid-cols-[${FIT.replace(/, /g, ",").replace(/ /g, "_")}]`];
    if (tailwind) return `<div className="${[...outer, ...classes, gap && `gap-${space(gap)}`].filter(Boolean).join(" ")}">`;
    return `<div style={{ display: "grid", gridTemplateColumns: "${stack ? FIT : "1fr 1fr"}"${gap ? `, gap: ${gap}` : ""} }}>`;
  }
  if (tailwind) {
    const classes = [...outer, "flex", back ? (row ? "flex-row-reverse" : "flex-col-reverse") : !row && "flex-col", row && layout.wrap && "flex-wrap", align && `items-${align}`, gap && `gap-${space(gap)}`];
    return `<div className="${classes.filter(Boolean).join(" ")}">`;
  }
  const style = [
    'display: "flex"',
    (back || !row) && `flexDirection: "${row ? "row" : "column"}${back ? "-reverse" : ""}"`,
    row && layout.wrap && 'flexWrap: "wrap"',
    align && `alignItems: "${ALIGN[align]}"`,
    gap && `gap: ${gap}`,
  ];
  return `<div style={{ ${style.filter(Boolean).join(", ")} }}>`;
}

export function editParts(spots: Spot[], edit: Edit | PartEdit, { to, tailwind, screens }: { to?: Spot; tailwind: boolean; screens?: () => AppScreens }): Done {
  const { file } = spots[0];
  let code = spots[0].code;
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return { error: UNREADABLE };
  }
  const found: { path: NodePath; slot: NodePath; inJsx: boolean }[] = [];
  for (const spot of spots) {
    const hit = locate(ast, spot);
    if ("error" in hit) return hit;
    // The same code can be selected twice (two items of a list); it's changed once.
    if (!found.some((f) => f.path.node === hit.path.node)) found.push(hit);
  }
  // What's inside another selected part goes along with it.
  const holds = (a: NodePath, b: NodePath) => a !== b && a.node.start! <= b.node.start! && a.node.end! >= b.node.end!;
  const parts = found
    .filter((f) => !found.some((g) => holds(g.path, f.path)))
    .sort((a, b) => a.path.node.start! - b.path.node.start!);
  const together = parts.every((p) => p.inJsx && p.slot.parent === parts[0].slot.parent);

  if (edit.do === "group") {
    if (spots.length > 1 && parts.length < 2) return { error: "These are the same code, shown more than once. Group the whole list instead." };
    if (!together)
      return {
        error: parts.some((p) => inList(p.path))
          ? "It's made from a list, once per item. Group the whole list, or what's inside an item."
          : parts.length === 1
            ? "It's the outer element of its component. Group what's inside it instead."
            : "Only parts that sit side by side in the same container can be grouped.",
      };
  }

  let target: number | undefined;
  const marks = parts.map((p, i) => ({ at: afterName(opening(p.path)), mark: i }));
  if (edit.do === "move") {
    if (!to) return { error: "Nowhere to move them." };
    if (to.at !== "root") {
      const there = locate(ast, to);
      if ("error" in there) return there;
      target = parts.findIndex((p) => p.path.node === there.path.node);
      const inside = edit.position === "inside-start" || edit.position === "inside-end";
      if (parts.some((p) => holds(p.path, there.path)) || (target >= 0 && inside)) return { error: "They can't move inside themselves." };
      if (target < 0) {
        target = parts.length;
        marks.push({ at: afterName(opening(there.path)), mark: target });
      }
    }
  }
  code = marks.sort((a, b) => b.at - a.at).reduce((s, m) => `${s.slice(0, m.at)} ${MARK}="${m.mark}"${s.slice(m.at)}`, code);
  const at = (mark: number): Spot => ({ file, code, at: find(code, file, mark) });
  /** Puts a part right after or before another; answers why when it can't. */
  const move = (mark: number, there: Spot, position: PlacePosition, spacing?: string): string | null => {
    const moved = moveJsx(at(mark), there, position, false, spacing);
    if ("error" in moved) return moved.error === "It's already there." ? null : moved.error;
    code = moved.to;
    return null;
  };

  switch (edit.do) {
    case "delete":
      for (const i of parts.keys()) {
        const done = editPart(at(i), edit);
        if ("error" in done) return done;
        code = done.code;
      }
      break;
    case "duplicate": {
      // Together after the last one when they sit together, else each after itself. Last first, so they keep their order.
      for (const i of [...parts.keys()].reverse()) {
        if (inList(parts[i].path)) return { error: "One of them is made from a list, once per item. Add an item to the list in the code instead." };
        const cls = classNameOf(parts[i].path.node as t.JSXElement);
        const free = cls && cls !== "computed" ? beside(cls.value) : undefined;
        const copied = moveJsx(at(i), at(together ? parts.length - 1 : i), "after", true, undefined, free ? { classes: free } : undefined);
        if ("error" in copied) return { error: copied.error };
        code = copied.to;
      }
      break;
    }
    case "move": {
      const from = code;
      const own = target !== undefined && target < parts.length;
      const first = own ? target! : 0;
      if (edit.aside && target !== undefined) {
        const row = giveRow({ file, code, at: find(code, file, target) }, edit.aside, { tailwind, screens: screens?.() });
        if ("error" in row) return row;
        code = row.code;
      }
      if (!own) {
        const there: Spot = { file, code, at: target === undefined ? "root" : { ...find(code, file, target), outside: (to!.at as { outside?: boolean }).outside } };
        const problem = move(0, there, edit.position, edit.spacing);
        if (problem) return { error: problem };
      }
      // Dropped beside one of themselves: that one stays, and the others come to it.
      for (let i = first - 1; i >= 0; i--) {
        const problem = move(i, at(i + 1), "before", edit.spacing);
        if (problem) return { error: problem };
      }
      for (let i = first + 1; i < parts.length; i++) {
        const problem = move(i, at(i - 1), "after", edit.spacing);
        if (problem) return { error: problem };
      }
      if (code === from) return { error: "They're already there." };
      break;
    }
    case "group": {
      const holder = parts[0].slot.parent as t.JSXElement;
      const index = (p: (typeof parts)[number]) => holder.children.indexOf(p.slot.node as t.JSXElement);
      for (let i = 1; i < parts.length; i++) {
        const between = holder.children.slice(index(parts[i - 1]) + 1, index(parts[i]));
        if (between.some((n) => n.type === "JSXText" && n.value.trim()))
          return { error: "There's text between them, which would end up in another place. Group what holds them instead." };
        if (!between.some((n) => !isBlank(n) && !(n.type === "JSXExpressionContainer" && n.expression.type === "JSXEmptyExpression"))) continue;
        const problem = move(i, at(i - 1), "after");
        if (problem) return { error: problem };
      }
      const now = parseCode(code, file);
      const ends = [0, parts.length - 1].map((i) => locate(now, at(i)));
      if ("error" in ends[0] || "error" in ends[1]) return { error: "Couldn't find those parts." };
      const start = ends[0].slot.node.start!;
      const end = ends[1].slot.node.end!;
      const indent = indentAt(code, start);
      const body = shift(code, file, start, end, (line) => `  ${line}`);
      code = `${code.slice(0, start)}${groupTag(edit.layout, tailwind)}\n${indent}  ${body}\n${indent}</div>${code.slice(end)}`;
      break;
    }
    default:
      return { error: "Select one part for that." };
  }
  return { code: code.replace(MARKED, "") };
}

const HOLDERS = /^(?:div|section|article|aside|header|footer|main|nav|span)$/;

/** Takes a container away and leaves what's in it, unless something would be lost with it. */
export function ungroup(spot: Spot): Done {
  const { code, file } = spot;
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return { error: UNREADABLE };
  }
  const hit = locate(ast, spot);
  if ("error" in hit) return hit;
  const element = hit.path.node as t.JSXElement;
  const tag = element.openingElement;
  if (tag.name.type !== "JSXIdentifier" || !HOLDERS.test(tag.name.name)) return { error: "Only a group or another plain container can be ungrouped." };
  const kept = element.children.filter((c) => !isBlank(c));
  if (!kept.length) return { error: "There's nothing in it. Delete it instead." };
  for (const a of tag.attributes) {
    const name = a.type === "JSXAttribute" ? String(a.name.name) : "";
    if (name === LAYER_ATTR || (name === "className" && classNameOf(element) !== "computed")) continue;
    if (name === "style" && a.type === "JSXAttribute" && a.value?.type === "JSXExpressionContainer" && a.value.expression.type === "ObjectExpression") continue;
    return { error: `It has ${name ? `its own ${name === "className" ? "look, worked out in code" : name}` : "props passed on to it"}, which would be lost with it. Change it in the code instead.` };
  }
  const placed = kept.some((c) => {
    const cls = c.type === "JSXElement" ? classNameOf(c) : null;
    return cls && cls !== "computed" && /(?:^|\s)absolute(?:\s|$)/.test(cls.value);
  });
  if (placed) return { error: "Something in it has an exact position inside it, and would end up somewhere else." };

  const inner = { start: tag.end!, end: element.closingElement!.start! };
  const first = inner.start + /^\s*/.exec(code.slice(inner.start, inner.end))![0].length;
  const last = inner.start + code.slice(inner.start, inner.end).trimEnd().length;
  const outer = indentAt(code, element.start!);
  const deeper = indentAt(code, first);
  // On its own, one element can stand where the container did; anything else needs a fragment around it.
  const bare = isJsxParent(hit.path.parent) || (kept.length === 1 && kept[0].type === "JSXElement");
  const indent = bare ? outer : `${outer}  `;
  const body = shift(code, file, first, last, (line) => (line.startsWith(deeper) ? indent + line.slice(deeper.length) : line));
  const wrapped = bare ? body : `<>\n${indent}${body}\n${outer}</>`;
  return { code: code.slice(0, element.start!) + wrapped + code.slice(element.end!) };
}

/** A layer's name is written on its element, so it stays when the code moves and everyone sees it. */
export function namePart(spot: Spot, name: string): Done {
  const { code, file } = spot;
  let ast: t.File;
  try {
    ast = parseCode(code, file);
  } catch {
    return { error: UNREADABLE };
  }
  const hit = locate(ast, spot);
  if ("error" in hit) return hit;
  const tag = opening(hit.path);
  if (!htmlTag(tag.name, hit.path.scope)) return { error: "A component goes by its own name. Rename an element inside it instead." };
  const to = String(name)
    .replace(/["{}<>\\&]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  const own = tag.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === LAYER_ATTR);
  if (own) return { code: `${code.slice(0, to ? own.start! : own.start! - 1)}${to ? `${LAYER_ATTR}="${to}"` : ""}${code.slice(own.end!)}` };
  if (!to) return { code };
  const at = afterName(tag);
  return { code: `${code.slice(0, at)} ${LAYER_ATTR}="${to}"${code.slice(at)}` };
}
