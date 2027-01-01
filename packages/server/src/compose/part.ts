import type { NodePath } from "@babel/traverse";
import type * as t from "@babel/types";
import { MOVED_ON, type PartEdit } from "@point-edit/core";
import { parseCode } from "../code/checks.js";
import { editSource } from "../sourceEdit.js";
import { locate, moveJsx, type Spot } from "./move.js";
import { classNameOf, removeImportIfUnused } from "./place.js";

/**
 * Edits made right on the preview: delete, duplicate, retype or resize one
 * part. Each changes only that part's code, or says why it can't.
 */

type Done = { code: string } | { error: string };

/** What a part's size and showing are written as, with the screens it's for: `max-md:w-40`, `lg:hidden`. */
const SIZE = /^(?:(?:max-)?[a-z\d][\w-]*:){0,2}(?:(?:size|[wh]|(?:min|max)-[wh])-[\w./[\]%()+*,-]{1,40}|flex-(?:1|auto|initial|none)|grow|basis-[\w./[\]%()+*,-]{1,40}|!?hidden|block|inline|inline-block|flex|inline-flex|grid|inline-grid|contents|table|flow-root|list-item)$/;
/** Spacing, text size and alignment, and how a box arranges what's in it, on all screens or some. */
const LOOK = /^!?(?:(?:max-)?[a-z\d][\w-]*:){0,2}!?(?:-?[pm][xytrbl]?-[\w./[\]%()+*,-]{1,40}|gap-(?:[xy]-)?[\w./[\]%()+*,-]{1,40}|text-[\w./[\]%()+*,:-]{1,60}|leading-[\w./[\]%()-]{1,40}|flex-(?:row|col)(?:-reverse)?|grid-cols-[\w./[\]%()+*,-]{1,80}|items-[a-z-]{1,20})$/;
/** Color, font, border, corners and shadow (no pictures: those load something), also for a state: `hover:bg-brand/90`, `[&_svg]:text-red-500`. */
const VALUE = String.raw`-[\w./[\]%()+*,:#-]{1,80}`;
const STYLE = new RegExp(
  String.raw`^!?(?:[\w@*&>.=[\]()/~+-]{1,60}:){0,4}!?-?(?:` +
    `(?:bg|text|from|via|to|font|leading|tracking|ring|ring-offset|inset-ring|outline|outline-offset|opacity|decoration|underline-offset|backdrop|transition|duration|ease)${VALUE}|` +
    `(?:border|rounded|shadow|ring|transition|outline)(?:${VALUE})?|p[xytrblse]?${VALUE}|` +
    "underline|no-underline|line-through|overline|italic|not-italic|uppercase|lowercase|capitalize|normal-case|antialiased)!?$",
);

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Cuts a range, and its line when nothing else is on it. */
function without(code: string, start: number, end: number): string {
  const lineStart = code.lastIndexOf("\n", start - 1) + 1;
  const next = code.indexOf("\n", end);
  const lineEnd = next < 0 ? code.length : next;
  const alone = !code.slice(lineStart, start).trim() && !code.slice(end, lineEnd).trim();
  return alone
    ? code.slice(0, lineStart) + code.slice(Math.min(code.length, lineEnd + 1))
    : code.slice(0, start) + code.slice(end);
}

/** Names the JSX uses, for dropping imports nothing else needs. */
function namesIn(path: NodePath): string[] {
  const names = new Set<string>();
  const add = (node: t.Node) => {
    if (node.type === "JSXIdentifier" || node.type === "Identifier") names.add(node.name);
  };
  path.traverse({ JSXIdentifier: (p) => add(p.node), Identifier: (p) => add(p.node) });
  return [...names];
}

const isParent = (p: NodePath | null | undefined) => Boolean(p?.isJSXElement() || p?.isJSXFragment());

function remove(code: string, file: string, path: NodePath): Done {
  // `{open && <p />}` goes as a whole; one side of `a ? <p /> : <b />` leaves nothing in its place.
  let at: NodePath = path;
  while (at.parentPath?.isLogicalExpression() && at.key === "right") at = at.parentPath;
  let out: string;
  if (isParent(at.parentPath)) out = without(code, at.node.start!, at.node.end!);
  else if (at.parentPath?.isJSXExpressionContainer() && isParent(at.parentPath.parentPath))
    out = without(code, at.parentPath.node.start!, at.parentPath.node.end!);
  else if (at.parentPath?.isConditionalExpression() && at.key !== "test")
    out = `${code.slice(0, at.node.start!)}null${code.slice(at.node.end!)}`;
  else if (inList(path))
    return { error: "It's made from a list, once per item. Remove the item from the list in the code instead." };
  else if (at.findParent((p) => p.isJSXAttribute() || p.isFunction())?.isJSXAttribute())
    return { error: "It's passed to another component, so delete it in the code." };
  else return { error: "It's the outer element of its component, which has to show something. Delete what's inside it instead." };
  for (const name of namesIn(path)) out = removeImportIfUnused(out, file, name);
  return { code: out };
}

/** Returned by a callback, as in `items.map((i) => <li />)`. */
export function inList(path: NodePath): boolean {
  const fn = path.getFunctionParent();
  const call = fn?.parentPath;
  if (!call?.isCallExpression() || fn!.listKey !== "arguments" || isParent(path.parentPath)) return false;
  const { callee } = call.node;
  return (
    callee.type === "MemberExpression" &&
    callee.property.type === "Identifier" &&
    /^(?:map|flatMap|from)$/.test(callee.property.name)
  );
}

/** A copy of something placed freely would cover it exactly: a little further along instead. */
export function beside(classes: string): string | undefined {
  const own = classes.split(/\s+/);
  if (!own.includes("absolute")) return undefined;
  // Placed in a way of its own (inset-0, left-1/2): the copy stays on top of it rather than go astray.
  if (
    own.some(
      (c) =>
        /^-?(?:inset|top|right|bottom|left|start|end)-/.test(c) &&
        !/^(?:top|left|right|bottom)-(?:\d{1,3}|\[\d{1,4}px\])$/.test(c),
    )
  )
    return undefined;
  const moved = own.flatMap((c) => {
    const at = /^(top|left|right|bottom)-(\d{1,3})$/.exec(c);
    const px = /^(top|left|right|bottom)-\[(\d{1,4})px\]$/.exec(c);
    if (!at && !px) return [];
    const side = (at ?? px)![1];
    const n = Number((at ?? px)![2]);
    const step = at ? 4 : 16;
    const far = side === "right" || side === "bottom";
    const to = far && n >= step ? n - step : n + step;
    // Only steps every Tailwind version has.
    if (at) return [to <= 12 ? `${side}-${to}` : `${side}-[${to * 4}px]`];
    return [`${side}-[${to}px]`];
  });
  return moved.length ? ["absolute", ...moved].join(" ") : undefined;
}

/** Text as it has to be written between tags. */
const asJsx = (text: string) => (/[{}<>&]/.test(text) ? `{${JSON.stringify(text)}}` : text);

function retype(code: string, element: t.JSXElement, from: string, to: string): Done {
  const splice = (start: number, end: number, text: string) => ({ code: code.slice(0, start) + text + code.slice(end) });
  const was = squash(from);
  const texts = element.children.filter((c) => c.type === "JSXText" && squash(c.value));
  const same = texts.filter((c) => squash((c as t.JSXText).value) === was);
  const hit = same.length === 1 ? (same[0] as t.JSXText) : undefined;
  if (hit) {
    const raw = code.slice(hit.start!, hit.end!);
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    return splice(hit.start! + lead, hit.end! - trail, asJsx(to));
  }
  const strings: t.StringLiteral[] = [];
  for (const c of element.children)
    if (c.type === "JSXExpressionContainer" && c.expression.type === "StringLiteral") strings.push(c.expression);
  for (const a of element.openingElement.attributes) {
    if (a.type !== "JSXAttribute" || a.name.name === "className") continue;
    if (a.value?.type === "StringLiteral") strings.push(a.value);
    else if (a.value?.type === "JSXExpressionContainer" && a.value.expression.type === "StringLiteral")
      strings.push(a.value.expression);
  }
  const equal = strings.filter((s) => squash(s.value) === was);
  if (equal.length !== 1)
    return {
      error: "This text comes from data or a variable, so change it where that's set. Edit on the code panel opens the file.",
    };
  const [found] = equal;
  // label="…" holds no escapes, so anything with a quote goes in braces.
  const isAttribute = element.openingElement.attributes.some((a) => a.type === "JSXAttribute" && a.value === found);
  const text = isAttribute
    ? /["&\\]/.test(to)
      ? `{${JSON.stringify(to)}}`
      : `"${to}"`
    : JSON.stringify(found.value.replace(/\S[\s\S]*\S|\S/, () => to));
  return splice(found.start!, found.end!, text);
}

/** The HTML tag a JSX name renders: itself, motion.div's `div`, or what a styled.div in this file is made from. */
export function htmlTag(name: t.JSXOpeningElement["name"], scope: NodePath["scope"]): string | undefined {
  if (name.type === "JSXMemberExpression") return name.property.name;
  if (name.type !== "JSXIdentifier") return undefined;
  if (/^[a-z]/.test(name.name)) return name.name;
  let binding = scope.getBinding(name.name);
  for (let hops = 0; binding?.path.isVariableDeclarator() && hops < 10; hops++) {
    let node: t.Node | null | undefined = binding.path.node.init;
    while (node) {
      if (node.type === "TaggedTemplateExpression") node = node.tag;
      else if (node.type === "TSInstantiationExpression" || node.type === "TSAsExpression") node = node.expression;
      else if (node.type === "MemberExpression") {
        // styled.div, or further in: styled.div.attrs
        if (node.object.type === "Identifier") return node.property.type === "Identifier" ? node.property.name : undefined;
        node = node.object;
      } else if (node.type === "CallExpression") {
        // styled("div"), styled(motion.div), styled(Other), or styled.div.attrs(…)
        node = node.callee.type === "Identifier" ? node.arguments[0] : node.callee;
      } else break;
    }
    if (node?.type === "StringLiteral") return node.value;
    if (node?.type !== "Identifier") return undefined;
    binding = binding.scope.getBinding(node.name);
  }
  return undefined;
}

/** Does the tag the page shows there match the code? The page says the HTML tag or, for a library's component, its name. */
const sameTag = (code: string, name: t.JSXOpeningElement["name"], scope: NodePath["scope"], tag: string) => {
  const html = htmlTag(name, scope);
  return html === tag || code.slice(name.start!, name.end!) === tag;
};
/** False when the element at a spot is surely another one than the page shows: the file changed meanwhile. */
export function showsTag(code: string, at: { file: string; line: number; column: number }, tag: string): boolean {
  try {
    const { file, line, column } = at;
    const hit = locate(parseCode(code, file), { code, file, at: { line, column } });
    return !("error" in hit) && sameTag(code, (hit.path.node as t.JSXElement).openingElement.name, hit.path.scope, tag);
  } catch {
    return true; // It doesn't parse: that has its own message.
  }
}

export function editPart(spot: Spot, edit: PartEdit, tag?: string): Done {
  let ast: t.File;
  try {
    ast = parseCode(spot.code, spot.file);
  } catch {
    return { error: "That file doesn't parse right now. Fix it, then try again." };
  }
  const hit = locate(ast, spot);
  if ("error" in hit) return hit;
  const element = hit.path.node as t.JSXElement;
  const { name } = element.openingElement;
  if (tag && !sameTag(spot.code, name, hit.path.scope, tag))
    return { error: MOVED_ON };

  switch (edit.do) {
    case "delete":
      return remove(spot.code, spot.file, hit.path);
    case "duplicate": {
      const cls = classNameOf(element);
      const free = cls && cls !== "computed" ? beside(cls.value) : undefined;
      if (inList(hit.path))
        return { error: "It's made from a list, once per item. Add an item to the list in the code instead." };
      const copied = moveJsx(spot, spot, "after", true, undefined, free ? { classes: free } : undefined);
      return "error" in copied ? { error: copied.error } : { code: copied.to };
    }
    case "text": {
      const to = squash(String(edit.to)).slice(0, 2000);
      if (!to) return { error: "Text can't be empty. Press Delete to remove the element." };
      return retype(spot.code, element, String(edit.from), to);
    }
    case "size": {
      const add = (edit.add ?? []).map(String);
      const odd = add.find((c) => !SIZE.test(c) && !LOOK.test(c) && !STYLE.test(c) || /url\(/i.test(c));
      if (odd) return { error: `\`${odd}\` isn't a class for how something looks.` };
      const { line, column } = element.openingElement.loc!.start;
      const result = editSource(spot.code, spot.file, [
        {
          id: "size",
          file: spot.file,
          line,
          column: column + 1,
          ops: [
            { op: "removeClass", classes: (edit.remove ?? []).map(String) },
            { op: "addClass", classes: add },
          ],
        },
      ]);
      const [outcome] = result.outcomes;
      return outcome.ok ? { code: result.code } : { error: `${outcome.reason} Change it in its code, or ask with /code.` };
    }
    default:
      return { error: "Unknown edit." };
  }
}
