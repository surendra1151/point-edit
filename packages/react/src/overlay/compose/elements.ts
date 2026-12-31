import {
  asDropdown,
  atPosition,
  cantGo,
  inFlow,
  isAbsolute,
  isBlockKind,
  respace,
  withoutHiding,
  type BlockKind,
  type ComponentUse,
  type ElementKind,
  type ElementSpec,
  type FreePosition,
  type GroupLayout,
  type PlacePosition,
} from "@point-edit/core";
import { POINT_EDIT, runtimeConfig } from "../../config";
import { instancesOf, isListed, sourceOf } from "../../inspect/componentInfo";
import { drawnBy } from "../../inspect/notes";
import { kindName } from "../../inspect/title";
import { ensureCss } from "../../patch/css";

/** Nearest tagged element at or above `el`. */
export function taggedAt(el: Element | null): Element | null {
  for (let at = el; at; at = at.parentElement) if (sourceOf(at)) return at;
  return null;
}

/**
 * When `el` is an outer element of its component: where that component may
 * be used, nearest first. Each entry is an element of another component above
 * it and which copy this is inside it. There can be several because of
 * children (`<Card><Foo /></Card>` puts Foo inside Card's element, but App
 * uses it); the server takes the first file that really renders it.
 */
export function usagesOf(el: Element): ComponentUse[] | undefined {
  const own = sourceOf(el);
  if (!own?.component || own.file.includes(".point-edit/drafts/")) return undefined;
  const isOwn = (e: Element) => {
    const s = sourceOf(e);
    return s?.file === own.file && s.component === own.component;
  };
  const isOuter = (e: Element) => {
    const up = taggedAt(e.parentElement);
    return !up || !isOwn(up);
  };
  if (!isOuter(el)) return undefined;
  const uses: ComponentUse[] = [];
  for (let holder = taggedAt(el.parentElement); holder; holder = taggedAt(holder.parentElement)) {
    const at = sourceOf(holder)!;
    if (uses.some((u) => u.file === at.file)) continue;
    // Copies in page order. A fragment's outer elements are one copy: a new one starts when a tag repeats.
    let copy = -1;
    let nth = 0;
    let seen = new Set<string>();
    for (const e of holder.querySelectorAll(`[${POINT_EDIT.attr}]`)) {
      if (!isOwn(e) || !isOuter(e)) continue;
      const id = e.getAttribute(POINT_EDIT.attr)!;
      if (copy < 0 || seen.has(id)) {
        copy++;
        seen = new Set();
      }
      seen.add(id);
      if (e === el) nth = copy;
    }
    uses.push({ file: at.file, nth, within: { line: at.line, column: at.column } });
  }
  // Alone in a draft, nothing around it says so: the draft's own code uses it, not the component's file.
  const host = (el.getRootNode() as Partial<ShadowRoot>).host as HTMLElement | undefined;
  if (!uses.length && host?.dataset?.draftFile) return [{ file: host.dataset.draftFile, nth: 0 }];
  return uses.length ? uses : undefined;
}

/**
 * New elements from the canvas palette: where a drop puts one (an insertion
 * line between the elements under the pointer), how it should look (copied
 * from a similar element nearby), and whether it fits: before anything is
 * written, a stand-in element is put in the real layout for a moment and
 * measured for overlaps, spilling out of its container and clipping.
 */

export const PALETTE: { kind: ElementKind; label: string }[] = [
  { kind: "heading", label: "Heading" },
  { kind: "text", label: "Text" },
  { kind: "button", label: "Button" },
  { kind: "link", label: "Link" },
  { kind: "input", label: "Field" },
  { kind: "select", label: "Dropdown" },
  { kind: "image", label: "Image" },
  { kind: "badge", label: "Badge" },
  { kind: "list", label: "List" },
  { kind: "divider", label: "Divider" },
  { kind: "box", label: "Box" },
];
/** Empty, for other things to go in. */
export const LAYOUT_PALETTE: { kind: ElementKind; label: string }[] = [
  { kind: "row", label: "Row" },
  { kind: "column", label: "Column" },
  { kind: "grid", label: "Grid" },
  { kind: "section", label: "Section" },
];
/** Several parts that work together, ready to fill in. */
export const BLOCK_PALETTE: { kind: BlockKind; label: string }[] = [
  { kind: "card", label: "Card" },
  { kind: "accordion", label: "Accordion" },
  { kind: "tabs", label: "Tabs" },
  { kind: "modal", label: "Modal" },
  { kind: "tooltip", label: "Tooltip" },
];
/** About what the server writes, to measure whether it fits. A modal and a tooltip are a button until they open. */
const BLOCK_LOOK: Record<BlockKind, string> = {
  card: '<h3>Card title</h3><p style="margin:4px 0 0">Say what this card is about.</p>',
  accordion: "First question<br><br>Second question<br><br>Third question",
  tabs: "First tab&emsp;Second tab&emsp;Third tab<br><br>What the first tab shows.",
  modal: '<button type="button" style="padding:8px 16px">Open modal</button>',
  tooltip: '<button type="button" style="padding:8px 16px">Hover me</button>',
};
export const kindLabel = (kind: ElementKind) => [...PALETTE, ...BLOCK_PALETTE, ...LAYOUT_PALETTE].find((p) => p.kind === kind)?.label ?? kind;

// Must match the server's templates (packages/server/src/compose/elements.ts), so the stand-in is measured as written.
const DEFAULTS: Record<ElementKind, { tag: string; className: string; text?: string }> = {
  heading: { tag: "h2", className: "text-xl font-semibold text-slate-900", text: "New heading" },
  text: { tag: "p", className: "text-sm text-slate-600", text: "New text. Say what this part is about." },
  button: {
    tag: "button",
    className: "rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700",
    text: "New button",
  },
  link: { tag: "a", className: "text-sm font-medium text-indigo-600 hover:underline", text: "New link" },
  input: { tag: "input", className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" },
  select: { tag: "select", className: "w-48 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" },
  image: { tag: "img", className: "h-auto max-w-full rounded-lg" },
  badge: {
    tag: "span",
    className: "inline-flex w-fit items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700",
    text: "New",
  },
  divider: { tag: "hr", className: "border-slate-200" },
  list: { tag: "ul", className: "list-disc space-y-1 pl-5 text-sm text-slate-600" },
  box: { tag: "div", className: "min-h-16 rounded-lg border border-dashed border-slate-300 p-4", text: "New box" },
  row: { tag: "div", className: "flex min-h-16 flex-wrap items-center gap-4" },
  column: { tag: "div", className: "flex min-h-16 flex-col gap-4" },
  grid: { tag: "div", className: "grid min-h-16 gap-4 sm:grid-cols-2" },
  section: { tag: "section", className: "flex min-h-32 flex-col gap-4 px-4 py-8" },
  card: { tag: "div", className: "" },
  accordion: { tag: "div", className: "" },
  tabs: { tag: "div", className: "" },
  modal: { tag: "div", className: "" },
  tooltip: { tag: "span", className: "" },
};

/**
 * Finds what was put at a place, once it's there. By where it is in what holds
 * it: React often turns the element that was there into the new one, and makes
 * another for the old.
 */
export function newAt(anchor: Element, position: PlacePosition, again: (el: Element) => () => Element | null, aside = false) {
  const inside = position === "inside-start" || position === "inside-end";
  const holder = inside ? anchor : anchor.parentElement;
  if (!holder) return () => null;
  const find = again(holder);
  const count = holder.children.length;
  const at = Array.from(holder.children).indexOf(anchor);
  return () => {
    const now = find();
    if (!now) return null;
    const more = now.children.length > count;
    if (inside) return !more ? null : position === "inside-start" ? now.firstElementChild : now.lastElementChild;
    if (more) return now.children[position === "before" ? at : at + 1] ?? null;
    // As many as before: the two went into a row of their own, or it isn't there yet.
    const row = aside && now.children[at]?.children.length === 2 ? now.children[at] : null;
    return (position === "before" ? row?.firstElementChild : row?.lastElementChild) ?? null;
  };
}

/** What a new element says until it's given its own words. */
export const firstText = (kind: ElementKind) => DEFAULTS[kind].text;

/** Without Tailwind these classes mean nothing, so a new element starts with the page's own styles for its tag. */
const defaultClass = (kind: ElementKind) => (runtimeConfig().tailwind === false ? "" : DEFAULTS[kind].className);

const FIELD = 'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="range"])';
const SIMILAR: Record<ElementKind, string[]> = {
  heading: ["h2", "h3", "h4", "h1", "h5", "h6"],
  text: ["p"],
  button: ["button"],
  link: ["a[href]"],
  input: [FIELD, "textarea"],
  // With none to look like, it looks like the fields it will be among.
  select: ["select", FIELD],
  image: ["img"],
  badge: ['span[class*="rounded-full"]', 'span[class*="rounded-md"][class*="px-"]'],
  divider: ["hr"],
  list: ["ul", "ol"],
  box: [],
  row: [],
  column: [],
  grid: [],
  section: [],
  card: [],
  accordion: [],
  tabs: [],
  modal: [],
  tooltip: [],
};

export const tagged = (el: Element) => el.hasAttribute(POINT_EDIT.attr) && !el.closest(`[${POINT_EDIT.overlayAttr}]`);

/**
 * The element to add: classes (and heading level) copied from a similar
 * element, nearest first (the one it's dropped next to, its siblings, then
 * the component, then the page), else defaults.
 */
export function matchStyle(kind: ElementKind, near: Element[], scopes: ParentNode[]): ElementSpec & { matched: boolean } {
  // A library's classes are its own business: they aren't written in anyone's code.
  const like = (el: Element) => tagged(el) && !drawnBy(el) && el.getAttribute("class") && SIMILAR[kind].some((sel) => el.matches(sel));
  const found =
    near.find(like) ??
    scopes
      .map((scope) => SIMILAR[kind].map((sel) => Array.from(scope.querySelectorAll(sel)).find(like)).find(Boolean))
      .find(Boolean);
  if (!found) return { kind, matched: false };
  const look = withoutHiding(found.getAttribute("class")!);
  return {
    kind,
    tag: kind === "heading" ? found.tagName.toLowerCase() : undefined,
    className: kind === "select" && found.tagName !== "SELECT" ? asDropdown(look) : look,
    matched: true,
  };
}

/** Tags that go on in a line of text unless told otherwise. */
const INLINE = /^(?:A|BUTTON|IMG|INPUT|LABEL|SELECT|SMALL|SPAN|STRONG|SVG|TEXTAREA|VIDEO|CANVAS|EM|B|I)$/i;
/** Where a drop is written with classes of its own: exactly there, or in the layout's empty space. */
export function freeOf({ free, loose }: Pick<Insertion, "free" | "loose">, classes?: string, tag = ""): FreePosition | undefined {
  if (free || !loose) return free;
  const own = (classes ?? "").split(/\s+/);
  const has = (...names: string[]) => names.some((n) => own.includes(n));
  // In a line of text a distance above means nothing, so it gets a line of its own.
  const inline = loose.block && classes !== undefined && (has("inline-flex", "inline-block", "inline") || (INLINE.test(tag) && !has("block", "flex", "grid", "table")));
  return { classes: [loose.classes, inline && (has("inline-flex") ? "flex" : "block"), inline && !loose.classes.includes("w-fit") && "w-fit"].filter(Boolean).join(" ") };
}
/** What has a size of its own. A card or a text may well be as tall as its neighbors. */
const OWN_SIZE = /^(?:A|BUTTON|INPUT|SELECT|SPAN|TEXTAREA)$/;
/**
 * A grid, or a row, makes everything in it as tall as the tallest. A button or
 * a dropdown beside a card would be as tall as the card, so it keeps its own
 * height there. Buttons in a row do match each other. Tried in the layout itself,
 * as only that knows what shares its row.
 */
export function ownHeight(drop: Pick<Insertion, "anchor" | "position">, make: () => Element, spacing?: string): FreePosition | undefined {
  const holder = holderOf(drop);
  if (!holder?.isConnected) return undefined;
  const { display, flexDirection, alignItems } = getComputedStyle(holder);
  if (!/grid/.test(display) && !(/flex/.test(display) && !flexDirection.startsWith("column"))) return undefined;
  if (!/^(?:normal|stretch)$/.test(alignItems)) return undefined;
  const el = make() as HTMLElement;
  if (!OWN_SIZE.test(el.tagName)) return undefined;
  const tall = tryOut(() => {
    insert(drop.anchor, drop.position, el);
    try {
      const there = el.offsetHeight;
      el.style.alignSelf = "start";
      const own = el.offsetHeight + 12;
      const at = el.getBoundingClientRect();
      return there > own && Array.from(holder.children).some((k) => {
        const r = k.getBoundingClientRect();
        return k !== el && !OWN_SIZE.test(k.tagName) && (k as HTMLElement).offsetHeight > own && r.top < at.bottom && r.bottom > at.top;
      });
    } finally {
      el.remove();
    }
  });
  return tall ? { classes: [spacing, "self-start"].filter(Boolean).join(" ") } : undefined;
}
/** The outer tag and classes of a draft's code, for how it joins the place it goes to. */
export function outerOf(code: string): { tag: string; classes: string } {
  const [, tag = "div", rest = ""] = /return\s*\(?\s*<([\w.]+)([^>]*)/.exec(code) ?? [];
  return { tag, classes: /className="([^"]*)"/.exec(rest)?.[1] ?? "" };
}
/** Which element of the palette something is, if any. */
export const kindOf = (el: Element) => PALETTE.find(({ kind }) => kind !== "box" && kind !== "badge" && SIMILAR[kind].some((sel) => el.matches(sel)))?.kind;
export const tagFor = (spec: ElementSpec) => DEFAULTS[spec.kind].tag;

/** A stand-in for the element as it will be written, to measure in the real layout. */
export function standIn(spec: ElementSpec): HTMLElement {
  const d = DEFAULTS[spec.kind];
  const tag = spec.kind === "heading" && /^h[1-6]$/.test(spec.tag ?? "") ? spec.tag! : d.tag;
  const el = document.createElement(tag);
  el.className = spec.className ?? defaultClass(spec.kind);
  if (spec.kind === "list") el.innerHTML = "<li>First item</li><li>Second item</li>";
  else if (spec.kind === "select") el.append(...(spec.text ?? "First option\nSecond option\nThird option").split("\n").map((o) => new Option(o)));
  else if (isBlockKind(spec.kind)) {
    el.innerHTML = BLOCK_LOOK[spec.kind];
    if (/^(?:card|accordion|tabs)$/.test(spec.kind)) el.style.padding = "16px";
  } else if (d.text) el.textContent = spec.text ?? d.text;
  if (spec.kind === "image") {
    el.setAttribute("width", "320");
    el.setAttribute("height", "180");
    el.setAttribute("alt", "");
  }
  if (spec.kind === "input") el.setAttribute("placeholder", "Type here");
  if (spec.kind === "button") el.setAttribute("type", "button");
  el.setAttribute("data-pe-standin", "");
  return el;
}
export const classesOf = (spec: ElementSpec) => (spec.className ?? defaultClass(spec.kind)).split(/\s+/).filter(Boolean);

// ── Where a drop goes ─────────────────────────────────────────────────────────

export type Rect = { left: number; top: number; width: number; height: number };
export type Insertion = {
  anchor: Element;
  position: PlacePosition;
  /** The insertion line (or the box, when dropping into an empty container), in the same coordinates as `rectOf`. */
  line: Rect;
  /** Set for a free position: `anchor` is the container and `line` the box the element will fill. */
  free?: FreePosition;
  /** Set in empty space: it stays in the layout there, and `line` is the box it will fill. */
  loose?: Loose;
  /** The container's inside, and how far the line or box is from each of its borders, in the page's pixels. */
  within?: Rect;
  gaps?: Gaps;
  /** Beside the whole list that makes the anchor, not in it once per item. */
  outside?: boolean;
  /** To the side of a part that has others above and below it, or above or below one in a row: both go in a new row or column. */
  aside?: "row" | "column";
  /** Why it isn't where the pointer is; with `refused`, why it can't go anywhere here. */
  why?: string;
  refused?: boolean;
  /** How many places on the page show the code it goes into. */
  copies?: number;
};
/** `px`: from `from` down to it; none in a row. `block`: things are under each other there without a flex container. */
export type Loose = {
  classes: string;
  px?: number;
  from: number;
  at: "left" | "center" | "right" | "exact";
  /** How far it is from a side of its container, or in a row from what's before it, which ends at `from`. `line`: what it's in line with. */
  inset?: { side: "left" | "right"; px: number; from?: number; line?: number };
  block: boolean;
};
/** What's being dragged, as tags: its outer one and those inside it. `own`: the component it is, which can't hold itself. */
export type Carry = { top: string; within: string[]; own?: Element };
export const carryOf = (what: Element | ElementKind): Carry =>
  typeof what === "string"
    ? { top: DEFAULTS[what].tag, within: [] }
    : { top: tagName(what), within: [...new Set(Array.from(what.querySelectorAll("*"), tagName))] };
const tagName = (el: Element) => el.tagName.toLowerCase();
export type Gaps = { top: number; right: number; bottom: number; left: number };

export const LEAF = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BUTTON",
  "A",
  "INPUT",
  "IMG",
  "SPAN",
  "HR",
  "LABEL",
  "TEXTAREA",
  "SELECT",
  "SVG",
  "LI",
  "CANVAS",
  "VIDEO",
]);
const fileOf = (el: Element | null) => (el ? sourceOf(el)?.file : undefined);
export const contains = (r: Rect, x: number, y: number) =>
  x >= r.left && y >= r.top && x <= r.left + r.width && y <= r.top + r.height;

/** Do these children flow left to right (a row) rather than top to bottom? */
export function flowsAcross(kids: Rect[]): boolean {
  if (kids.length < 2) return false;
  const [a, b] = kids;
  return Math.abs(a.top - b.top) < Math.min(a.height, b.height) / 2 && b.left >= a.left + a.width / 2;
}

const edge = (r: Rect, across: boolean, end: boolean): Rect =>
  across
    ? { left: end ? r.left + r.width : r.left, top: r.top, width: 0, height: r.height }
    : { left: r.left, top: end ? r.top + r.height : r.top, width: r.width, height: 0 };

/** Which way the things in a container follow each other; `back` for reversed rows and right-to-left pages. */
type Flow = { across: boolean; back: boolean };
function flowOf(parent: Element, rectOf: (el: Element) => Rect | null): Flow {
  // The one being moved counts too: without it a row of two looks like no row at all.
  const rects = Array.from(parent.children)
    .filter((k) => tagged(k) && !/absolute|fixed/.test(getComputedStyle(k).position))
    .map(rectOf)
    .filter((k): k is Rect => Boolean(k && k.width > 0 && k.height > 0));
  if (rects.length < 2) {
    const s = getComputedStyle(parent);
    const row = /flex/.test(s.display) && !/column/.test(s.flexDirection);
    return { across: row, back: row && /reverse/.test(s.flexDirection) !== (s.direction === "rtl") };
  }
  if (flowsAcross(rects)) return { across: true, back: false };
  const [a, b] = rects;
  if (flowsAcross([b, a])) return { across: true, back: true };
  return { across: false, back: b.top + b.height <= a.top + 1 };
}
/** Whether a point is on the side of a box where something before it goes. */
const isBefore = (r: Rect, { across, back }: Flow, x: number, y: number) =>
  (across ? x < r.left + r.width / 2 : y < r.top + r.height / 2) !== back;
/** The line at a box's start or end, the way things flow. */
const side = (r: Rect, { across, back }: Flow, end: boolean) => edge(r, across, end !== back);

/** Which side of a part a drop goes to, as it shows on the page. */
export function sideOf({ anchor, position, aside }: { anchor: Element; position: PlacePosition; aside?: "row" | "column" }): string {
  const after = position === "after";
  if (aside === "column") return after ? "Below" : "Above";
  const rtl = getComputedStyle(anchor.parentElement ?? anchor).direction === "rtl";
  return after !== rtl ? "To the right of" : "To the left of";
}

const isBeside = (position: PlacePosition) => position === "before" || position === "after";
/** The element whose children a place is among. */
export const holderOf = ({ anchor, position }: Pick<Insertion, "anchor" | "position">) => (isBeside(position) ? anchor.parentElement : anchor);
export const tagsUp = (el: Element | null) => {
  const out: string[] = [];
  for (let at = el; at; at = at.parentElement) out.push(tagName(at));
  return out;
};

/**
 * Where a drop at x,y inside `root` goes: the nearest gap, or why it can't go
 * there when HTML doesn't allow it. Beside the first or last thing a list
 * makes it goes outside the list.
 */
export function insertionAt(
  root: Element,
  x: number,
  y: number,
  rectOf: (el: Element) => Rect | null,
  skip?: Element,
  carry: Carry | undefined = skip && carryOf(skip),
): Insertion | null {
  const edge = edgeAt(root, x, y, rectOf, skip) ?? nextToAt(root, x, y, rectOf, skip);
  // Both go in a `div`, which has to be allowed there, and to hold them.
  if (edge?.aside) {
    const around = tagsUp(edge.anchor.parentElement);
    const fits = !cantGo(around, "div", []) && !cantGo(["div", ...around], tagName(edge.anchor), []) && !(carry && cantGo(["div", ...around], carry.top, carry.within));
    if (fits) return { ...edge, copies: copiesOf(edge) };
  }
  const at = edge && !edge.aside ? edge : gapAt(root, x, y, rectOf, skip);
  if (!at) return null;
  const holder = holderOf(at);
  const why = carry && holder && cantGo(tagsUp(holder), carry.top, carry.within);
  if (why) return { ...at, why, refused: true };
  const beside = besideList(at, x, y, rectOf, skip);
  return { ...beside, copies: copiesOf(beside) };
}

/** How many places on the page show the code something dropped there goes into. */
export function copiesOf(at: Pick<Insertion, "anchor" | "position" | "outside">): number {
  // Beside a component, or outside a list, the code around it changes.
  const own = isBeside(at.position) && !at.outside && !usagesOf(at.anchor) ? at.anchor : taggedAt(holderOf(at));
  return own ? Math.max(1, instancesOf(own.getAttribute(POINT_EDIT.attr)!).length) : 1;
}

/** A place beside something a list makes. Between two of its components nothing can go, so it's the list's nearer end. */
function besideList(at: Insertion, x: number, y: number, rectOf: (el: Element) => Rect | null, skip?: Element): Insertion {
  const parent = isBeside(at.position) && at.anchor.parentElement;
  if (!parent) return at;
  const id = at.anchor.getAttribute(POINT_EDIT.attr);
  const same = Array.from(parent.children).filter((k) => k !== skip && k.getAttribute(POINT_EDIT.attr) === id);
  if (same.length < 2) return at;
  const first = same[0];
  const last = same[same.length - 1];
  if (at.position === "before" ? at.anchor === first : at.anchor === last) return { ...at, outside: true };
  // Uses written one after the other have a place between them; only a list doesn't.
  if (!usagesOf(at.anchor) || !isListed(at.anchor)) return at;
  const [a, b] = [rectOf(first), rectOf(last)];
  if (!a || !b) return at;
  const flow = flowOf(parent, rectOf);
  const far = (r: Rect) => Math.hypot(x - r.left - r.width / 2, y - r.top - r.height / 2);
  const start = far(a) < far(b);
  return {
    anchor: start ? first : last,
    position: start ? "before" : "after",
    line: side(start ? a : b, flow, !start),
    outside: true,
    why: "A list makes these, so it goes before or after all of them",
  };
}

export const layoutSize = (el: Element) => {
  const { offsetWidth: w, offsetHeight: h } = el as HTMLElement;
  const r = el.getBoundingClientRect();
  return { w: w || r.width, h: h || r.height };
};
export const TEXT = /^(?:P|H[1-6]|LI|LABEL)$/;

/** What an element really covers: a heading is as wide as its container, but its words aren't. */
export function inkOf(el: Element, rectOf: (el: Element) => Rect | null): Rect | null {
  const box = rectOf(el);
  if (!box || !TEXT.test(el.tagName) || !el.textContent?.trim()) return box;
  const own = el.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(el);
  const ink = range.getBoundingClientRect?.();
  if (!ink?.width || !own.width) return box;
  const k = box.width / own.width;
  return {
    left: box.left + (ink.left - own.left) * k,
    top: box.top + (ink.top - own.top) * k,
    width: ink.width * k,
    height: ink.height * k,
  };
}

/** This near a container's edge, on the screen, is beside it and not in it. */
const BAND = 10;
/** And this near an edge several share, it is beside the outermost of them. */
const RIM = 4;

/** The smallest tagged element under a point that a part can go next to or into. */
function hitAt(root: Element, x: number, y: number, rectOf: (el: Element) => Rect | null, skip?: Element): Element | null {
  let hit: Element | null = null;
  let area = Infinity;
  for (const el of [root, ...root.querySelectorAll(`[${POINT_EDIT.attr}]`)]) {
    if (!tagged(el) && el !== root) continue;
    if (skip?.contains(el)) continue;
    // Tooltips, menus and badges positioned over the layout aren't places in it.
    if (el !== root && /absolute|fixed/.test(getComputedStyle(el).position)) continue;
    const r = rectOf(el);
    if (!r || r.width < 1 || r.height < 1 || !contains(r, x, y)) continue;
    const a = r.width * r.height;
    if (a <= area) {
      area = a;
      hit = el;
    }
  }
  return hit;
}

/** At the very edge of an element that ends where the boxes around it do: the outermost of those. */
function outermostAt(el: Element, root: Element, x: number, y: number, rectOf: (el: Element) => Rect | null): Element {
  const sides = (r: Rect) => [r.left, r.left + r.width, r.top, r.top + r.height];
  const r = rectOf(el)!;
  const far = sides(r).map((at, i) => Math.abs(at - (i < 2 ? x : y)));
  const side = far.indexOf(Math.min(...far));
  if (far[side] > Math.min(RIM, (side < 2 ? r.width : r.height) * 0.1)) return el;
  let out = el;
  for (let up = el.parentElement; up && up !== root && root.contains(up); up = up.parentElement) {
    if (!tagged(up)) continue;
    const at = rectOf(up);
    if (!at || Math.abs(sides(at)[side] - sides(r)[side]) > 1) break;
    out = up;
  }
  return out;
}

/**
 * The side of an element the pointer is at: its left or right quarter (for
 * text, also the empty space next to its words), and its top or bottom one
 * in a row. Along the way things flow that's just before or after it; across
 * it, the two get a row or column of their own (`aside`).
 */
function edgeAt(root: Element, x: number, y: number, rectOf: (el: Element) => Rect | null, skip?: Element): Insertion | null {
  let hit = hitAt(root, x, y, rectOf, skip);
  // An icon in a button, or a word in a heading: the whole of it.
  for (let up = hit?.parentElement; hit && hit !== root && up; up = up.parentElement) if (up !== root && tagged(up) && LEAF.has(up.tagName.toUpperCase())) hit = up;
  // An item is put in order by its list's first and last ones too.
  const same = skip && hit?.parentElement === skip.parentElement && hit?.getAttribute(POINT_EDIT.attr) === skip.getAttribute(POINT_EDIT.attr);
  hit = hit && hit !== root && !same ? outermostAt(hit, root, x, y, rectOf) : hit;
  const parent = hit?.parentElement;
  if (!hit || hit === root || !parent || !root.contains(parent) || !sourceOf(hit)) return null;
  const used = usagesOf(hit);
  if (fileOf(parent) !== fileOf(hit) && !used) return null;
  const r = rectOf(hit)!;
  const flow = flowOf(parent, rectOf);
  const leaf = LEAF.has(hit.tagName.toUpperCase());
  const [w, h] = [r.width, r.height];
  const inX = Math.min(x - r.left, r.left + w - x);
  const inY = Math.min(y - r.top, r.top + h - y);
  const end = { x: x > r.left + w / 2, y: y > r.top + h / 2 };
  const along = flow.across ? inX / w : inY / h;
  let box = r;
  let atSide: boolean;
  if (leaf) {
    const near = (flow.across ? inY / h : inX / w) < 0.25;
    const ink = !flow.across && inkOf(hit, rectOf);
    const past = ink && (x > ink.left + ink.width || x < ink.left);
    if (past) end.x = x > ink.left + ink.width;
    if (ink) box = { ...r, left: ink.left, width: ink.width };
    atSide = along >= 0.25 && (near || Boolean(past));
    if (!atSide) return null;
  } else {
    const band = Math.min(BAND, w * 0.2, h * 0.2);
    const [off, way] = flow.across ? [inY, inX] : [inX, inY];
    if (way <= band && way <= off) return { anchor: hit, position: isBefore(r, flow, x, y) ? "before" : "after", line: side(r, flow, !isBefore(r, flow, x, y)) };
    if (off > band) return null;
  }
  return asideOf(hit, flow, box, flow.across ? end.y : end.x, skip);
}

/** The row or column needed to go to that side of a part; none when things there go that way already. */
export const besideNow = (el: Element, side?: "row" | "column") =>
  side && el.parentElement && flowOf(el.parentElement, (e) => e.getBoundingClientRect()).across !== (side === "row") ? side : undefined;

/** Beside a part across the way things flow. `last`: at its right, or under it in a row. */
function asideOf(hit: Element, flow: Flow, box: Rect, last: boolean, skip?: Element): Insertion | null {
  const used = usagesOf(hit);
  // A list makes these, so one can't have a neighbour of its own; and an item stays in its list.
  if (used && isListed(hit)) return null;
  if (skip && skip.getAttribute(POINT_EDIT.attr) === hit.getAttribute(POINT_EDIT.attr) && !used) return null;
  const style = getComputedStyle(hit.parentElement!);
  // Words in a line of text have no row around them.
  if (flow.across && !/flex|grid/.test(style.display)) return null;
  const after = flow.across || style.direction !== "rtl" ? last : !last;
  return { anchor: hit, position: after ? "after" : "before", line: edge(box, !flow.across, last), aside: flow.across ? "column" : "row" };
}

/**
 * The empty space next to a part that's narrower than what it's in, such as a
 * button in a form: at its height, that's beside it. Nearer its top or bottom
 * it's still above or below.
 */
function nextToAt(root: Element, x: number, y: number, rectOf: (el: Element) => Rect | null, skip?: Element): Insertion | null {
  const holder = hitAt(root, x, y, rectOf, skip);
  if (!holder || LEAF.has(holder.tagName.toUpperCase())) return null;
  const flow = flowOf(holder, rectOf);
  if (flow.across) return null;
  const off = (r: Rect) => Math.max(r.left - x, x - r.left - r.width);
  const near = Array.from(holder.children)
    .filter((el) => el !== skip && tagged(el) && !/absolute|fixed/.test(getComputedStyle(el).position))
    .map((el) => ({ el, r: rectOf(el) }))
    .filter((k): k is { el: Element; r: Rect } => Boolean(k.r && k.r.width > 0 && y > k.r.top + k.r.height * 0.15 && y < k.r.top + k.r.height * 0.85 && off(k.r) > 0))
    .sort((a, b) => off(a.r) - off(b.r))[0];
  if (!near || !sourceOf(near.el) || (fileOf(holder) !== fileOf(near.el) && !usagesOf(near.el))) return null;
  return asideOf(near.el, flow, near.r, x > near.r.left + near.r.width, skip);
}

/**
 * The gap under a point inside `root`: before or after the element under
 * the pointer, or between a container's children. Only tagged elements count.
 * Next to a child component means next to where it's used, so the element
 * lands in the file you're looking at, never in the child's. `skip` is the
 * element being moved: it isn't a place for itself.
 */
function gapAt(
  root: Element,
  x: number,
  y: number,
  rectOf: (el: Element) => Rect | null,
  skip?: Element,
): Insertion | null {
  let hit = hitAt(root, x, y, rectOf, skip);
  if (!hit || !sourceOf(hit)) return null;

  const visibleKids = (parent: Element) =>
    Array.from(parent.children)
      .filter((el) => tagged(el) && el !== skip)
      .map((el) => ({ el, r: rectOf(el) }))
      .filter((k): k is { el: Element; r: Rect } => Boolean(k.r && k.r.width > 0 && k.r.height > 0));

  // On a leaf (a button, a heading…): before or after it, unless it's another file's root.
  if (hit !== root && (LEAF.has(hit.tagName.toUpperCase()) || visibleKids(hit).length === 0)) {
    const parent = hit.parentElement;
    if (parent && fileOf(parent) === fileOf(hit)) {
      const flow = flowOf(parent, rectOf);
      const r = rectOf(hit)!;
      const before = isBefore(r, flow, x, y);
      if (LEAF.has(hit.tagName.toUpperCase()) || !contains(inset(r, 12), x, y)) {
        return { anchor: hit, position: before ? "before" : "after", line: side(r, flow, !before) };
      }
    }
    if (!LEAF.has(hit.tagName.toUpperCase())) return { anchor: hit, position: "inside-end", line: rectOf(hit)! };
    if (parent && (root.contains(parent) || parent === root)) hit = parent;
  }

  // In a container: between its children, along the way they flow.
  const kids = visibleKids(hit);
  if (!kids.length) return { anchor: hit, position: "inside-end", line: rectOf(hit)! };
  const flow = flowOf(hit, rectOf);
  // Things that wrap make several rows: only the one the pointer is in, or nearest to, counts.
  const off = ({ r }: { r: Rect }) => (flow.across ? Math.max(r.top - y, y - r.top - r.height, 0) : 0);
  const least = Math.min(...kids.map(off));
  const row = kids.filter((k) => off(k) <= least + 1);
  const next = row.find((k) => isBefore(k.r, flow, x, y));
  const last = row[row.length - 1];
  const index = next ? kids.indexOf(next) : kids.indexOf(last) + 1;
  const line = side((next ?? last).r, flow, !next);
  const file = fileOf(hit);
  // Anchors whose place is known: from this file, or a component used in it.
  const same = kids.map((k) => fileOf(k.el) === file || Boolean(usagesOf(k.el)));
  // The nearest one: the one after the gap, else the one before it.
  const nextSame = same.findIndex((ok, i) => ok && i >= index);
  if (nextSame !== -1) return { anchor: kids[nextSame].el, position: "before", line };
  const prevSame = [...kids.keys()].reverse().find((i) => i < index && same[i]);
  if (prevSame !== undefined) return { anchor: kids[prevSame].el, position: "after", line };
  return { anchor: hit, position: index === 0 ? "inside-start" : "inside-end", line };
}

const inset = (r: Rect, by: number): Rect => ({
  left: r.left + by,
  top: r.top + by,
  width: Math.max(0, r.width - by * 2),
  height: Math.max(0, r.height - by * 2),
});

// ── Does it fit? ──────────────────────────────────────────────────────────────

type Box = { left: number; top: number; right: number; bottom: number };
const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};
const overlapArea = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const visible = (b: Box) => b.right - b.left >= 1 && b.bottom - b.top >= 1;
const sticksOut = (inner: Box, outer: Box) =>
  inner.left < outer.left - 1 || inner.top < outer.top - 1 || inner.right > outer.right + 1 || inner.bottom > outer.bottom + 1;
const clips = (el: Element) => /hidden|clip|auto|scroll/.test(getComputedStyle(el).overflow);

/** Takes no part in the layout now: what's in a closed `<details>` still has a size, and so does a tooltip waiting to fade in. */
export const waiting = (el: Element) => {
  if (el.checkVisibility && !el.checkVisibility()) return true;
  const { opacity, position } = getComputedStyle(el);
  return opacity === "0" && /^(?:absolute|fixed)$/.test(position);
};

/** A short name for an element in a problem: `the button “Read the docs”`. */
export function nameOf(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const kind = /^h[1-6]$/.test(tag)
    ? "heading"
    : tag === "a"
      ? "link"
      : tag === "p"
        ? "text"
        : tag === "img"
          ? "image"
          : tag === "input"
            ? "field"
            : kindName(el).toLowerCase();
  const text = (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
  return text ? `the ${kind} “${text.length > 28 ? `${text.slice(0, 27)}…` : text}”` : `the ${kind}`;
}

/**
 * Overlaps and spills among the tagged elements in `scope`, as readable
 * strings, so a layout can be compared before and after a change.
 */
export function layoutIssues(scope: Element, skip?: Element): Set<string> {
  const els = [scope, ...scope.querySelectorAll(`[${POINT_EDIT.attr}]`)]
    .filter((el) => el !== skip && !skip?.contains(el) && tagged(el) && !waiting(el))
    .slice(0, 250)
    .map((el) => ({ el, box: boxOf(el) }))
    .filter((x) => visible(x.box));
  const out = new Set<string>();
  for (let i = 0; i < els.length; i++) {
    const a = els[i];
    const parent = a.el.parentElement;
    if (parent && a.el !== scope && !clips(parent) && sticksOut(a.box, boxOf(parent)))
      out.add(`${nameOf(a.el)} sticks out of its container`);
    for (let j = i + 1; j < els.length; j++) {
      const b = els[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      // Report a pair once, as the outermost elements that overlap.
      if (
        overlapArea(a.box, b.box) > 4 &&
        !(
          a.el.parentElement &&
          els.some((p) => p.el === a.el.parentElement && overlapArea(p.box, b.box) > 4 && !p.el.contains(b.el))
        )
      ) {
        out.add(`${nameOf(a.el)} overlaps ${nameOf(b.el)}`);
      }
    }
  }
  return out;
}

/** Puts the stand-in where the element would go. */
function insert(anchor: Element, position: PlacePosition, el: Element) {
  if (position === "before") anchor.before(el);
  else if (position === "after") anchor.after(el);
  else if (position === "inside-start") anchor.prepend(el);
  else anchor.append(el);
}

async function cssText(classes: string[]): Promise<string | null> {
  const endpoint = runtimeConfig().cssEndpoint;
  if (!endpoint) return null;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classes }),
    });
    return ((await res.json()) as { css: string | null }).css;
  } catch {
    return null;
  }
}

/**
 * Measures the element in the real layout before it's written: a stand-in
 * goes in for a moment (styled, with CSS compiled for classes the page
 * doesn't use yet) and comes straight out. Returns what would go wrong.
 */
export async function checkFit(
  anchor: Element,
  position: PlacePosition,
  spec: ElementSpec,
  scope: Element,
  free?: FreePosition,
  aside?: GroupLayout,
  took?: (place: Rect) => void,
): Promise<string[]> {
  if (!anchor.isConnected) return ["The spot it was dropped on is gone. Try again."];
  const root = anchor.getRootNode();
  let extra: CSSStyleSheet | null = null;
  if (root instanceof ShadowRoot) {
    const css = await cssText(classesOf(spec));
    if (css) {
      extra = new CSSStyleSheet();
      try {
        extra.replaceSync(css);
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, extra];
      } catch {
        extra = null;
      }
    }
  } else {
    await ensureCss(classesOf(spec));
  }
  const el = standIn(spec);
  try {
    // While it's dragged this comes again and again.
    return (took ? tryOut : (measure: () => string[]) => measure())(() => measureAt(el, anchor, position, scope, `The new ${kindLabel(spec.kind).toLowerCase()}`, free, aside, took));
  } finally {
    if (extra && root instanceof ShadowRoot) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== extra);
  }
}

/** The classes of a free position as inline styles (the page may not have CSS for them yet). Returns the undo. */
function freeStyles(el: Element, container: Element, free: FreePosition): () => void {
  const own = el.getAttribute("style");
  const outer = container.getAttribute("style");
  const style = (el as HTMLElement).style;
  const put = (e: Element, value: string | null) => (value === null ? e.removeAttribute("style") : e.setAttribute("style", value));
  if (!isAbsolute(free)) {
    for (const c of free.classes.split(" ")) {
      // The last distance is the one for a screen as large as this.
      const m = /(?:^|:)m([tlr])-(?:\[(\d+)px\]|([\d.]+))$/.exec(c);
      if (m) style[m[1] === "t" ? "marginTop" : m[1] === "l" ? "marginLeft" : "marginRight"] = `${m[2] ?? Number(m[3]) * 4}px`;
      else if (c === "w-fit") style.width = "fit-content";
      else if (c === "block" || c === "flex") style.display = c;
      else if (c.startsWith("self-")) style.alignSelf = CSS_OF[c.slice(5) as "start"];
      else {
        if (c !== "ml-auto") style.marginRight = "auto";
        if (c !== "mr-auto") style.marginLeft = "auto";
      }
    }
    return () => put(el, own);
  }
  style.position = "absolute";
  for (const c of free.classes.split(" ")) {
    const m = /^(top|right|bottom|left|w)-(?:\[(\d+)px\]|([\d.]+)|(full))$/.exec(c);
    if (m) style.setProperty(m[1] === "w" ? "width" : m[1], m[4] ? "100%" : `${m[2] ?? Number(m[3]) * 4}px`);
  }
  if (free.relative) (container as HTMLElement).style.position = "relative";
  return () => {
    put(el, own);
    put(container, outer);
  };
}

const CSS_OF = { start: "flex-start", center: "center", end: "flex-end", baseline: "baseline" };
/** Puts a container like the one that will be written around an element. Returns the undo. */
function giveRow(anchor: Element, layout: GroupLayout): () => void {
  const box = anchor.ownerDocument.createElement("div");
  const own = getComputedStyle(anchor);
  const grid = layout.flow === "grid";
  Object.assign(box.style, {
    display: grid ? "grid" : "flex",
    gap: `${layout.gap ?? 0}px`,
    // It sits in what's around it the way the element did.
    flex: own.flex,
    alignSelf: own.alignSelf,
    gridColumn: own.gridColumn,
    gridRow: own.gridRow,
    ...(grid && { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }),
    ...(layout.flow === "column" && { flexDirection: "column" }),
    ...(layout.wrap && { flexWrap: "wrap" }),
    ...(layout.align && { alignItems: CSS_OF[layout.align] }),
  });
  anchor.before(box);
  box.append(anchor);
  return () => {
    box.before(anchor);
    box.remove();
  };
}

/**
 * How a part and what's dropped to its side (or above or below it, in a row)
 * are laid out: in a row that wraps when both fit as they are, else sharing
 * the width, and under each other where that's too narrow. Two boxes share it equally.
 */
export function asideLayout(aside: "row" | "column", anchor: Element, position: PlacePosition, size: { w: number; h: number }, isBox: boolean): GroupLayout {
  const filled = !LEAF.has(anchor.tagName.toUpperCase());
  if (aside === "column") return { flow: "column", gap: filled ? 16 : 8, ...(!filled && { align: "start" }) };
  const stack = (anchor.ownerDocument.defaultView ?? window).innerWidth;
  const own = layoutSize(anchor);
  const room = anchor.parentElement ? layoutSize(anchor.parentElement).w : own.w;
  if (filled && isBox && own.w >= room * 0.6) return { flow: "grid", gap: 16, stack };
  const layout: GroupLayout = { flow: "row", gap: 16, align: Math.max(own.h, size.h) > 64 ? "start" : "center", wrap: true };
  const box = anchor.ownerDocument.createElement("div");
  Object.assign(box.style, { width: `${size.w}px`, height: `${size.h}px`, flexShrink: "0" });
  const undo = giveRow(anchor, layout);
  let fits: boolean;
  try {
    insert(anchor, position, box);
    const [a, b] = [boxOf(anchor), boxOf(box)];
    fits = a.top < b.bottom && b.top < a.bottom;
  } finally {
    box.remove();
    undo();
  }
  return fits ? layout : { flow: "row", gap: 16, align: layout.align, stack };
}

/** Whether the page changes only for a moment, to measure it while something is dragged. */
let trying = false;
export const isTrying = () => trying;
/** Measures without the canvas taking it for a change of the page. */
export function tryOut<T>(measure: () => T): T {
  trying = true;
  try {
    return measure();
  } finally {
    // Those who watch the page hear of it first.
    queueMicrotask(() => (trying = false));
  }
}

/**
 * Where a box measured at its new place shows on the page as it is now, where
 * nothing has made room yet: from where its new neighbour starts, or after where that ends.
 */
function placeNow(box: Box, position: PlacePosition, was: Box, is: Box): Rect {
  let [dx, dy] = [was.left - is.left, was.top - is.top];
  if (position === "before") {
    if (box.bottom <= is.top + 1) dy = was.top - box.top;
    else if (box.right <= is.left + 1) dx = was.left - box.left;
    else if (box.left >= is.right - 1) dx = was.right - box.right;
  }
  return { left: box.left + dx, top: box.top + dy, width: box.right - box.left, height: box.bottom - box.top };
}

/** In a full row the others get narrower for it. They haven't yet, but it doesn't stick out for that. */
function keepIn(place: Rect, box: Box, was: Box, is: Box): Rect {
  const same = Math.abs(was.right - was.left - (is.right - is.left)) < 1;
  if (!same || box.left < is.left - 1 || box.right > is.right + 1) return place;
  return { ...place, left: Math.max(was.left, Math.min(place.left, was.right - place.width)) };
}

/** Puts an element (a stand-in, or one that moves) at its new place for a moment and returns what would go wrong there. */
function measureAt(
  el: Element,
  anchor: Element,
  position: PlacePosition,
  scope: Element,
  name: string,
  free?: FreePosition,
  aside?: GroupLayout,
  took?: (place: Rect) => void,
): string[] {
  const before = layoutIssues(scope, el);
  const was = boxOf(anchor);
  const holder = position === "before" || position === "after" ? anchor.parentElement! : anchor;
  const room = boxOf(holder);
  // Where it was, for an element that only moves here to be measured.
  const home = el.parentNode && { parent: el.parentNode, next: el.nextSibling };
  const restore = free ? freeStyles(el, anchor, free) : aside && giveRow(anchor, aside);
  insert(anchor, position, el);
  const problems: string[] = [];
  try {
    const box = boxOf(el);
    took?.(keepIn(placeNow(box, position, was, boxOf(anchor)), box, room, boxOf(holder)));
    if (!visible(box)) problems.push(`${name} would have no size, so nobody would see it.`);
    else {
      const parent = el.parentElement!;
      let cut: Element | null = null;
      for (let a: Element | null = parent; a && a !== a.ownerDocument.body && a !== a.ownerDocument.documentElement; a = a.parentElement) {
        if (clips(a) && sticksOut(box, boxOf(a))) {
          cut = a;
          break;
        }
      }
      if (cut) problems.push(`${name} would be cut off by ${cut === parent ? "its container" : nameOf(cut)}.`);
      else if (sticksOut(box, boxOf(parent))) problems.push(`${name} would stick out of its container.`);
      const hits = [scope, ...scope.querySelectorAll(`[${POINT_EDIT.attr}]`)]
        .filter((other) => tagged(other) && !other.contains(el) && !el.contains(other) && visible(boxOf(other)))
        .filter((other) => overlapArea(box, boxOf(other)) > 4);
      // Only the outermost of the elements it overlaps.
      for (const other of hits.filter((o) => !hits.some((p) => p !== o && p.contains(o))).slice(0, 3)) {
        problems.push(`${name} would overlap ${nameOf(other)}.`);
      }
      for (const issue of layoutIssues(scope, el))
        if (!before.has(issue)) problems.push(`It would push things around: ${issue}.`);
    }
  } finally {
    // The row goes first: what was next to the element may be in it.
    restore?.();
    if (home) home.parent.insertBefore(el, home.next);
    else el.remove();
  }
  return problems;
}

/** The same for an element that's already there: moved (or, for a copy, cloned), measured and put back. */
export function checkMove(
  el: Element,
  anchor: Element,
  position: PlacePosition,
  scope: Element,
  options: { copy?: boolean; spacing?: string; free?: FreePosition; aside?: GroupLayout; took?: (place: Rect) => void } = {},
): string[] {
  if (!anchor.isConnected || !el.isConnected) return ["That element is gone. Try again."];
  const moving = options.copy ? (el.cloneNode(true) as Element) : el;
  const classes = moving.getAttribute("class");
  const { free, spacing } = options;
  if (free) moving.setAttribute("class", atPosition(classes ?? "", free.classes));
  else if (spacing !== undefined) moving.setAttribute("class", respace(inFlow(classes ?? ""), spacing));
  else if (classes) moving.setAttribute("class", inFlow(classes));
  const name = nameOf(el);
  try {
    return measureAt(moving, anchor, position, scope, name[0].toUpperCase() + name.slice(1), free, options.aside, options.took);
  } finally {
    if (classes === null) moving.removeAttribute("class");
    else moving.setAttribute("class", classes);
  }
}

/** A component whose code may not run here yet: a box of its size. */
export function checkBox(
  anchor: Element,
  position: PlacePosition,
  size: { w: number; h: number },
  scope: Element,
  name: string,
  { free, aside, took }: { free?: FreePosition; aside?: GroupLayout; took?: (place: Rect) => void },
) {
  if (!anchor.isConnected) return ["The spot it was dropped on is gone. Try again."];
  const box = document.createElement("div");
  Object.assign(box.style, { width: `${size.w}px`, height: `${size.h}px`, ...(!isAbsolute(free) && { maxWidth: "100%" }) });
  return measureAt(box, anchor, position, scope, name, free, aside, took);
}

// ── Spacing ───────────────────────────────────────────────────────────────────

const MARGIN = /^-?m[tby]-/;

/**
 * The vertical margins an element should have among its new neighbours, so
 * the spacing stays on the component's own scale: none where the container
 * spaces its children (gap, space-y), else what most neighbours use.
 * Undefined when the element's own margins are fine as they are.
 */
export function spacingAt(anchor: Element, position: PlacePosition, el?: Element): string | undefined {
  const parent = position === "before" || position === "after" ? anchor.parentElement : anchor;
  if (!parent) return undefined;
  const style = getComputedStyle(parent);
  const spaced = /flex|grid/.test(style.display) && (parseFloat(style.rowGap) > 0 || parseFloat(style.columnGap) > 0);
  if (spaced || /(?:^|\s)space-[xy]-/.test(parent.getAttribute("class") ?? ""))
    return el?.parentElement === parent ? undefined : "";
  const margins = Array.from(parent.children)
    .filter((k) => k !== el && tagged(k))
    .map((k) =>
      (k.getAttribute("class") ?? "")
        .split(/\s+/)
        .filter((c) => MARGIN.test(c))
        .join(" "),
    );
  const counts = new Map<string, number>();
  for (const m of margins) if (m) counts.set(m, (counts.get(m) ?? 0) + 1);
  const [best, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  return count * 2 >= margins.length && best ? best : undefined;
}

/** The smallest tagged element at a screen point, for selecting parts of a draft. */
export function partAt(root: Element, x: number, y: number): Element | null {
  let hit: Element | null = null;
  let area = Infinity;
  for (const el of [root, ...root.querySelectorAll(`[${POINT_EDIT.attr}]`)]) {
    const r = el.getBoundingClientRect();
    if (r.width * r.height > area || !contains(r, x, y)) continue;
    area = r.width * r.height;
    hit = el;
  }
  return hit;
}

/** The place one step earlier or later among an element's neighbours. */
export function stepFrom(el: Element, by: -1 | 1): { anchor: Element; position: PlacePosition } | null {
  let at = by < 0 ? el.previousElementSibling : el.nextElementSibling;
  while (at && (!tagged(at) || !visible(boxOf(at)))) at = by < 0 ? at.previousElementSibling : at.nextElementSibling;
  return at && { anchor: at, position: by < 0 ? "before" : "after" };
}
