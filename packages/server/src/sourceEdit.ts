import { parse } from "@babel/parser";
import type * as t from "@babel/types";
import { CHANGED_IN_CODE, GONE_FROM_CODE, type EditOutcome, type ElementLook, type SourceEdit, type SourceOp } from "@point-edit/core";
import { setDeclaration, styleHome, type StyleHome } from "./cssInJs.js";

/**
 * Writes class, style and text changes into JSX source, touching only the exact
 * characters that change: formatting, comments and everything else in the
 * file stay as they were. An edit that can't be made exactly fails with a
 * reason instead of guessing; the overlay sends those to a coding agent.
 */

type Splice = { start: number; end: number; text: string };

const CLASS_HELPERS = new Set(["cn", "clsx", "classNames", "classnames", "cx", "twMerge", "twJoin"]);

// ── Finding elements ─────────────────────────────────────────────────────────

type Found = { opening: t.JSXOpeningElement; element: t.JSXElement };

/** Every JSX element, keyed `line:column` with the 1-based column data-pe-id uses. */
function indexElements(ast: t.File): Map<string, Found> {
  const found = new Map<string, Found>();
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    const n = node as t.Node;
    if (n.type === "JSXElement" && n.openingElement.loc) {
      const { line, column } = n.openingElement.loc.start;
      found.set(`${line}:${column + 1}`, { opening: n.openingElement, element: n });
    }
    for (const key of Object.keys(n)) {
      if (key === "loc" || key === "leadingComments" || key === "trailingComments" || key === "innerComments") continue;
      visit((n as unknown as Record<string, unknown>)[key]);
    }
  };
  visit(ast.program);
  return found;
}

/** The whole of the element at a line and column, as written. */
export function elementCode(code: string, filename: string, line: number, column: number): { code: string; own: string[] } | null {
  try {
    const found = indexElements(parse(code, { sourceType: "module", plugins: /\.tsx?$/.test(filename) ? ["jsx", "typescript"] : ["jsx"] })).get(`${line}:${column}`);
    if (!found) return null;
    const { element } = found;
    return { code: code.slice(element.start!, element.end!), own: element.children.flatMap((c) => (c.type === "JSXText" && c.value.trim() ? [c.value.replace(/\s+/g, " ").trim()] : [])) };
  } catch {
    return null;
  }
}

/** An element's opening tag as written, whitespace collapsed, so reformatting alone isn't a change. */
export function lookOf(code: string, opening: t.JSXOpeningElement): string {
  return code
    .slice(opening.start!, opening.end!)
    .replace(/\s+/g, " ")
    .replace(/\s*(\/?>)$/, "$1");
}

/** How many elements in the file have this tag. */
const usesIn = (elements: Map<string, Found>) => (name: string) =>
  [...elements.values()].filter((f) => f.opening.name.type === "JSXIdentifier" && f.opening.name.name === name).length;

type At = { line: number; column: number; expect?: string; styles?: boolean };
type Placed = { status: "same" | "moved" | "changed"; key: string; found: Found } | { status: "gone" };

const lineOf = (key: string) => Number(key.split(":")[0]);

/**
 * The element an edit is for. Without `expect`, whatever is at that line and
 * column. With it: that element if it still looks the same; else the nearest
 * one that does (lines were added or removed above it); else one that is
 * mostly the same, reported as changed; else it's gone.
 */
function place(elements: Map<string, Found>, code: string, at: At): Placed {
  const key = `${at.line}:${at.column}`;
  const here = elements.get(key);
  if (!at.expect) return here ? { status: "same", key, found: here } : { status: "gone" };
  if (here && lookOf(code, here.opening) === at.expect) return { status: "same", key, found: here };
  const nearest = (list: [string, Found][]) =>
    list.sort((a, b) => Math.abs(lineOf(a[0]) - at.line) - Math.abs(lineOf(b[0]) - at.line))[0];
  const all = [...elements];
  const alike = all.filter(([, f]) => lookOf(code, f.opening) === at.expect);
  if (alike.length) {
    const [k, found] = nearest(alike);
    return { status: "moved", key: k, found };
  }
  // Edited, not gone: the same tag, and at least half of what its attributes say (class names,
  // values) unchanged. The one at its old place first, then the nearest.
  const tag = /^<([^\s/>]+)/.exec(at.expect)?.[1];
  const valuesOf = (look: string) =>
    look
      .replace(/^<[^\s/>]+/, "")
      .replace(/[\w:-]+=/g, " ")
      .split(/[\s"'{}`<>/()]+/)
      .filter(Boolean);
  const words = new Set(valuesOf(at.expect));
  const like = (f: Found) => {
    if (code.slice(f.opening.name.start!, f.opening.name.end!) !== tag) return false;
    const now = valuesOf(lookOf(code, f.opening));
    const shared = now.filter((w) => words.has(w)).length;
    return shared > 0 && shared * 2 >= Math.max(now.length, words.size);
  };
  if (here && like(here)) return { status: "changed", key, found: here };
  const edited = all.filter(([, f]) => like(f));
  if (!edited.length) return { status: "gone" };
  const [k, found] = nearest(edited);
  return { status: "changed", key: k, found };
}

/** How each element looks in the code now, for the overlay to notice edits made elsewhere. */
/** Where the words shown for an element come from, when it isn't text written in it. */
function textFrom(element: t.JSXElement, shown: string): ElementLook["textFrom"] {
  const squash = (text: string) => text.replace(/\s+/g, " ").trim();
  // The piece textSplice changes.
  const node = element.children.find((c): c is t.JSXText => c.type === "JSXText" && c.value.trim() !== "");
  if (node && squash(node.value) === squash(shown)) return undefined;
  if (element.children.some((c) => c.type === "JSXExpressionContainer" && c.expression.type !== "JSXEmptyExpression")) return "expression";
  return element.children.some((c) => c.type === "JSXElement" || c.type === "JSXFragment") ? "component" : "elsewhere";
}

export function lookUp(code: string, filename: string, at: (At & { id: string; text?: string })[]): ElementLook[] {
  let ast: t.File;
  try {
    ast = parse(code, {
      sourceType: "module",
      plugins: filename.endsWith(".tsx") || filename.endsWith(".ts") ? ["jsx", "typescript"] : ["jsx"],
    });
  } catch {
    return at.map((a) => ({ id: a.id, status: "unreadable" }));
  }
  const elements = indexElements(ast);
  return at.map((a) => {
    const placed = place(elements, code, a);
    if (placed.status === "gone") return { id: a.id, status: "gone" };
    const [line, column] = placed.key.split(":").map(Number);
    const home = a.styles && styleHome(ast, code, placed.found.opening, usesIn(elements));
    const from = a.text === undefined ? undefined : textFrom(placed.found.element, a.text);
    return {
      id: a.id,
      status: placed.status,
      line,
      column,
      look: lookOf(code, placed.found.opening),
      ...(home && "error" in home && { noStyles: home.error }),
      ...(from && { textFrom: from }),
    };
  });
}


// ── Class names ──────────────────────────────────────────────────────────────

/** A piece of source text that holds class names: a string literal, or one quasi of a template. */
type Segment = {
  start: number;
  end: number;
  raw: string;
  tokens: string[];
  /** Expressions touch it on that side (template quasis), so a space must separate new tokens. */
  exprBefore: boolean;
  exprAfter: boolean;
  /** Inside a template literal, where `${` would start an expression. */
  template: boolean;
};

type ClassModel =
  | { kind: "none"; insertAt: number; tokens: string[] }
  | { kind: "segments"; segments: Segment[]; addTo: number; insertArgAt?: number; insertComma?: boolean; extra: string[] };

const split = (raw: string) => raw.split(/\s+/).filter(Boolean);

function stringSegment(node: t.StringLiteral): Segment {
  // The value between the quotes; class tokens never contain escapes (the patch schema refuses backslashes).
  const raw = node.extra?.raw ? String(node.extra.raw).slice(1, -1) : node.value;
  return { start: node.start! + 1, end: node.end! - 1, raw, tokens: split(node.value), exprBefore: false, exprAfter: false, template: false };
}

function templateSegments(node: t.TemplateLiteral): Segment[] {
  return node.quasis.map((q, i) => ({
    start: q.start!,
    end: q.end!,
    raw: q.value.raw,
    tokens: split(q.value.raw),
    exprBefore: i > 0,
    exprAfter: i < node.quasis.length - 1,
    template: true,
  }));
}

function classModel(opening: t.JSXOpeningElement, source: string): ClassModel | { error: string } {
  const attr = opening.attributes.find(
    (a): a is t.JSXAttribute => a.type === "JSXAttribute" && a.name.type === "JSXIdentifier" && a.name.name === "className",
  );
  if (!attr) {
    if (opening.attributes.some((a) => a.type === "JSXSpreadAttribute")) {
      return { error: "This element gets its props from a spread ({...props}), so its className may come from there." };
    }
    return { kind: "none", insertAt: opening.name.end!, tokens: [] };
  }
  const value = attr.value;
  if (!value) return { error: "className has no value." };
  if (value.type === "StringLiteral") return { kind: "segments", segments: [stringSegment(value)], addTo: 0, extra: [] };
  if (value.type !== "JSXExpressionContainer") return { error: "className isn't a string." };

  const expr = value.expression;
  if (expr.type === "StringLiteral") return { kind: "segments", segments: [stringSegment(expr)], addTo: 0, extra: [] };
  if (expr.type === "TemplateLiteral") {
    const segments = templateSegments(expr);
    return { kind: "segments", segments, addTo: segments.length - 1, extra: [] };
  }
  if (expr.type === "CallExpression" && expr.callee.type === "Identifier" && CLASS_HELPERS.has(expr.callee.name)) {
    // Plain string arguments take new classes; conditional ones (`on && "ring"`, `on ? "a" : "b"`)
    // can still lose a class, but new classes never go inside a condition.
    const segments: Segment[] = [];
    const conditional: Segment[] = [];
    const collect = (node: t.Node, into: Segment[]) => {
      if (node.type === "StringLiteral") into.push(stringSegment(node));
      else if (node.type === "TemplateLiteral") into.push(...templateSegments(node));
      else if (node.type === "LogicalExpression") collect(node.right, conditional);
      else if (node.type === "ConditionalExpression") {
        collect(node.consequent, conditional);
        collect(node.alternate, conditional);
      }
    };
    for (const arg of expr.arguments) collect(arg, segments);
    const plain = segments.length;
    segments.push(...conditional);
    const first = expr.arguments[0];
    return {
      kind: "segments",
      segments,
      addTo: 0,
      extra: [],
      // No string argument to add to: insert one as the first argument.
      insertArgAt: plain === 0 ? (first ? first.start! : expr.end! - 1) : undefined,
      insertComma: first !== undefined,
    };
  }
  const snippet = source.slice(expr.start!, expr.end!).replace(/\s+/g, " ");
  return { error: `className is computed (${snippet.length > 50 ? `${snippet.slice(0, 49)}…` : snippet}), so it can't be edited exactly.` };
}

function cloneModel(model: ClassModel): ClassModel {
  return model.kind === "none"
    ? { ...model, tokens: [...model.tokens] }
    : { ...model, segments: model.segments.map((s) => ({ ...s, tokens: [...s.tokens] })), extra: [...model.extra] };
}

function hasToken(model: ClassModel, token: string): boolean {
  return model.kind === "none"
    ? model.tokens.includes(token)
    : model.extra.includes(token) || model.segments.some((s) => s.tokens.includes(token));
}

/** Applies one class op to the model; returns an error when it can't be done exactly. */
function applyClassOp(model: ClassModel, op: Extract<SourceOp, { op: "addClass" | "removeClass" }>): string | null {
  for (const token of op.classes) {
    if (op.op === "addClass") {
      if (hasToken(model, token)) continue;
      if (model.kind === "none") model.tokens.push(token);
      else if (model.insertArgAt !== undefined) model.extra.push(token);
      else {
        const target = model.segments[model.addTo];
        if (target.template && token.includes("${")) return `\`${token}\` can't go inside a template string.`;
        target.tokens.push(token);
      }
    } else {
      let removed = false;
      if (model.kind === "none") {
        const i = model.tokens.indexOf(token);
        if (i >= 0) model.tokens.splice(i, 1), (removed = true);
      } else {
        const i = model.extra.indexOf(token);
        if (i >= 0) model.extra.splice(i, 1), (removed = true);
        for (const s of model.segments) {
          const before = s.tokens.length;
          s.tokens = s.tokens.filter((x) => x !== token);
          if (s.tokens.length !== before) removed = true;
        }
      }
      if (!removed) {
        return `\`${token}\` isn't written in this element's className, so it likely comes from props or a variable.`;
      }
    }
  }
  return null;
}

function renderSegment(s: Segment): string {
  if (s.tokens.length === 0) {
    // Keep one space between neighbouring expressions so `${a} ${b}` doesn't become `${a}${b}`.
    return s.exprBefore && s.exprAfter ? " " : "";
  }
  let lead = s.raw.match(/^\s*/)![0];
  let trail = s.raw.match(/\s*$/)![0];
  if (s.raw.trim() === "") {
    lead = "";
    trail = "";
  }
  if (s.exprBefore && !lead) lead = " ";
  if (s.exprAfter && !trail) trail = " ";
  return `${lead}${s.tokens.join(" ")}${trail}`;
}

function classSplices(original: ClassModel, model: ClassModel): Splice[] {
  if (model.kind === "none") {
    return model.tokens.length ? [{ start: model.insertAt, end: model.insertAt, text: ` className="${model.tokens.join(" ")}"` }] : [];
  }
  const splices: Splice[] = [];
  const before = original as Extract<ClassModel, { kind: "segments" }>;
  model.segments.forEach((s, i) => {
    if (s.tokens.join(" ") !== before.segments[i].tokens.join(" ")) splices.push({ start: s.start, end: s.end, text: renderSegment(s) });
  });
  if (model.extra.length && model.insertArgAt !== undefined) {
    splices.push({ start: model.insertArgAt, end: model.insertArgAt, text: `"${model.extra.join(" ")}"${model.insertComma ? ", " : ""}` });
  }
  return splices;
}

// ── Text ─────────────────────────────────────────────────────────────────────

/** JSX text needs braces for characters JSX would read as syntax. */
const jsxText = (text: string) => (/[{}<>&]/.test(text) || text !== text.trim() ? `{${JSON.stringify(text)}}` : text);

function textSplice(element: t.JSXElement, text: string): Splice | { error: string } {
  const node = element.children.find((c): c is t.JSXText => c.type === "JSXText" && c.value.trim() !== "");
  if (node) {
    const raw = node.extra?.raw ? String(node.extra.raw) : node.value;
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    return { start: node.start! + lead, end: node.end! - trail, text: jsxText(text) };
  }
  const expr = element.children.find((c) => c.type === "JSXExpressionContainer");
  if (expr) return { error: "The text comes from an expression in braces (a prop or variable), so change it where it's defined." };
  if (element.children.some((c) => c.type === "JSXElement")) return { error: "This element has no text of its own; select the child that holds the text." };
  // An empty element: add the text as its only child.
  const closing = element.closingElement;
  if (!closing) return { error: "This element is self-closing, so it has no text to change." };
  return { start: closing.start!, end: closing.start!, text: jsxText(text) };
}

// ── Putting it together ──────────────────────────────────────────────────────

export type EditResult = { code: string; outcomes: EditOutcome[] };

/** Applies every edit aimed at this file. Edits run in order; one that fails leaves the others in place. */
export function editSource(code: string, filename: string, edits: SourceEdit[]): EditResult {
  let ast: t.File;
  try {
    ast = parse(code, {
      sourceType: "module",
      plugins: filename.endsWith(".tsx") || filename.endsWith(".ts") ? ["jsx", "typescript"] : ["jsx"],
    });
  } catch (err) {
    const reason = `Couldn't parse ${filename}: ${err instanceof Error ? err.message : String(err)}`;
    return { code, outcomes: edits.map((e) => ({ id: e.id, ok: false, reason })) };
  }
  const elements = indexElements(ast);
  const outcomes: EditOutcome[] = [];

  // Per element: the class model as edits change it, and the latest text.
  type State = { found: Found; original: ClassModel | null; classes: ClassModel | null; classError?: string; text?: Splice; styles?: StyleHome };
  const states = new Map<string, State>();

  for (const edit of edits) {
    const placed = place(elements, code, edit);
    if (placed.status === "gone" || placed.status === "changed") {
      const reason = !edit.expect
        ? `No JSX element at ${filename}:${edit.line}:${edit.column}; the file may have changed. Reload the page.`
        : placed.status === "gone"
          ? GONE_FROM_CODE
          : CHANGED_IN_CODE;
      outcomes.push({ id: edit.id, ok: false, reason });
      continue;
    }
    const { key, found } = placed;
    let state = states.get(key);
    if (!state) {
      const model = classModel(found.opening, code);
      state =
        "error" in model
          ? { found, original: null, classes: null, classError: model.error }
          : { found, original: model, classes: cloneModel(model) };
      states.set(key, state);
    }

    // Try the whole edit on copies; keep it only if every op works.
    let classes = state.classes ? cloneModel(state.classes) : null;
    let text = state.text;
    let styles = state.styles;
    const notes: string[] = [];
    let failure: string | null = null;
    for (const op of edit.ops) {
      if (op.op === "setText") {
        const splice = textSplice(found.element, op.text);
        if ("error" in splice) failure = splice.error;
        else text = splice;
      } else if (op.op === "setStyle") {
        const home: StyleHome | { error: string } = styles ?? styleHome(ast, code, found.opening, usesIn(elements));
        const set = "error" in home ? home : setDeclaration(home.css, op.property, op.value);
        if ("error" in home || "error" in set) failure = (set as { error: string }).error;
        else {
          if (set.note) notes.push(set.note);
          if (home.note && !notes.includes(home.note)) notes.push(home.note);
          styles = { ...home, css: set.css };
        }
      } else if (!classes) {
        failure = state.classError ?? "className can't be edited.";
      } else {
        failure = applyClassOp(classes, op);
      }
      if (failure) break;
    }
    if (failure) {
      outcomes.push({ id: edit.id, ok: false, reason: failure });
      continue;
    }
    state.classes = classes;
    state.text = text;
    state.styles = styles;
    outcomes.push({ id: edit.id, ok: true, ...(notes.length && { note: notes.join(" ") }) });
  }

  const splices: Splice[] = [];
  for (const state of states.values()) {
    if (state.original && state.classes) splices.push(...classSplices(state.original, state.classes));
    if (state.text) splices.push(state.text);
    if (state.styles) splices.push({ start: state.styles.start, end: state.styles.end, text: state.styles.css.source });
  }
  splices.sort((a, b) => b.start - a.start);
  let out = code;
  for (const s of splices) out = out.slice(0, s.start) + s.text + out.slice(s.end);
  return { code: out, outcomes };
}
