import { cleanPosition, NEAR, roomFrom, type AppScreens, type ElementKind } from "@point-edit/core";
import { POINT_EDIT, runtimeConfig } from "../../config";
import { sourceOf } from "../../inspect/componentInfo";
import { LEAF, TEXT, carryOf, contains, flowsAcross, holderOf, inkOf, insertionAt, layoutSize, tagged, taggedAt, usagesOf, type Carry, type Gaps, type Insertion, type Loose, type Rect } from "./elements";
import { allowed } from "./layers";

/**
 * Placing like in a page builder. A drop joins the layout at the nearest gap
 * (the line). With Alt/Option it goes exactly where it's dropped: at a
 * distance from the container's borders, on the Tailwind spacing scale,
 * measured from the nearest side so it stays put when the container grows.
 * Something already placed that way stays so, except on or between items.
 * In a container's empty space it stays where it's let go too, but in the
 * layout: at that distance from what's above it and from the nearer side.
 */

/** `fixed`: the part fills its container, so away from the flow it needs a width of its own. */
export type DropSize = { w: number; h: number; fixed?: boolean; /** In the layout it takes all the width there is. */ fills?: boolean };
export type DropOptions = {
  /** An element that's already there. */
  moving?: Element;
  /** Everything that moves, when that's several parts. They join the layout. */
  along?: Element[];
  /** Where the pointer grabbed it, so it doesn't jump under the pointer. */
  from?: { x: number; y: number };
  /** The size of something new. */
  size?: DropSize;
  /** What something new is made of, for what HTML allows. */
  carry?: Carry;
  /** Why the code keeps what's moving out of a container, when it does. */
  barred?: (holder: Element) => string | null | undefined;
  /** Alt/Option: place it freely where it would join the layout, and the other way round. */
  flip?: boolean;
  /** The app's names for screen widths, for a distance that's only for larger ones. */
  screens?: AppScreens;
};

// The steps every Tailwind version has.
const STEPS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, 96];
const MAX = 384;

/** The nearest distance on the spacing scale; past its end, steps of 16px. Never more than `limit`. */
export function snap(px: number, limit = Infinity): number {
  const steps = px > MAX + 8 ? [Math.round(px / 16) * 16, Math.floor(px / 16) * 16] : STEPS.map((s) => s * 4);
  const fits = steps.filter((s) => s <= limit);
  return fits.reduce((a, b) => (Math.abs(b - px) < Math.abs(a - px) ? b : a), fits[0] ?? 0);
}
export const spaceClass = (side: string, px: number) => (px <= MAX && px % 4 === 0 ? `${side}-${px / 4}` : `${side}-[${px}px]`);

/** New elements' sizes, close enough to draw and place them by. */
export const ELEMENT_SIZE: Record<ElementKind, DropSize> = {
  heading: { w: 140, h: 28 },
  text: { w: 244, h: 20 },
  button: { w: 116, h: 40 },
  link: { w: 60, h: 20 },
  input: { w: 240, h: 40, fixed: true, fills: true },
  select: { w: 192, h: 40, fixed: true },
  image: { w: 240, h: 136, fixed: true },
  badge: { w: 48, h: 22 },
  list: { w: 110, h: 46 },
  divider: { w: 192, h: 2, fixed: true, fills: true },
  box: { w: 160, h: 66, fixed: true, fills: true },
  row: { w: 320, h: 64, fixed: true, fills: true },
  column: { w: 320, h: 64, fixed: true, fills: true },
  grid: { w: 320, h: 64, fixed: true, fills: true },
  section: { w: 480, h: 128, fixed: true, fills: true },
  card: { w: 320, h: 88, fills: true },
  accordion: { w: 320, h: 144, fixed: true, fills: true },
  tabs: { w: 320, h: 96, fixed: true, fills: true },
  modal: { w: 116, h: 40 },
  tooltip: { w: 100, h: 40 },
};

const isFree = (el: Element) => /(?:^|\s)absolute(?:\s|$)/.test(el.getAttribute("class") ?? "");
/** A wrapper that only positions what's in it (a component placed freely). */
const isHolder = (el: Element) => {
  const classes = el.getAttribute("class") ?? "";
  if (!tagged(el) || el.children.length !== 1 || cleanPosition(classes) !== classes.trim()) return false;
  return isFree(el) || (/(?:^|\s)mt-/.test(classes) && Boolean(usagesOf(el.children[0])));
};
/** What moves when `el` is dragged: its positioning wrapper, when it has one. */
export const freeHolder = (el: Element): Element => {
  const up = el.parentElement;
  return up && isHolder(up) ? up : el;
};
export const isPlacedFreely = (el: Element) => isFree(freeHolder(el));

/** The size an existing element keeps when it leaves the flow. */
export function sizeOf(el: Element): DropSize {
  const size = layoutSize(el);
  if (isFree(el)) return size;
  if (usagesOf(el)) return { ...size, fixed: true };
  if (TEXT.test(el.tagName)) {
    const own = el.getBoundingClientRect();
    const ink = inkOf(el, (e) => e.getBoundingClientRect());
    const line = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.3;
    if (ink && own.width && size.h < line * 1.8) return { w: Math.ceil((ink.width / own.width) * size.w), h: size.h };
    return { ...size, fixed: true };
  }
  const parent = el.parentElement;
  const fills = parent && size.w >= layoutSize(parent).w * 0.6;
  return { ...size, fixed: Boolean(fills) && el.tagName !== "BUTTON" };
}

/** A whole component's size. One that fills whatever it's in (a draft's frame) starts at a card's width. */
export function componentSize(el: Element | null | undefined): DropSize {
  if (!el) return { w: 320, h: 160, fixed: true, fills: true };
  const { w, h } = layoutSize(el);
  const frame = el.parentElement?.hasAttribute("data-frame") && w >= layoutSize(el.parentElement).w - 50;
  return { w: frame ? 320 : w, h, fixed: true, fills: true };
}

/** Is the pointer on one of the layout's items, or between two of them? */
function onFlow(ins: Insertion, x: number, y: number, rectOf: (el: Element) => Rect | null, moving?: Element): boolean {
  const inside = ins.position === "inside-start" || ins.position === "inside-end";
  const parent = inside ? ins.anchor : ins.anchor.parentElement;
  if (!parent) return true;
  const items = Array.from(parent.children).filter(
    (el) => tagged(el) && el !== moving && !/absolute|fixed/.test(getComputedStyle(el).position),
  );
  const boxes = items.map((el) => rectOf(el)).filter((r): r is Rect => Boolean(r && r.width > 0 && r.height > 0));
  // The first thing in an empty container starts its layout.
  if (!boxes.length) return !parent.querySelector(`:scope > .absolute`);
  const across = flowsAcross(boxes);
  const near = items.flatMap((el) => {
    const r = inkOf(el, rectOf);
    if (!r) return [];
    const dx = Math.max(r.left - x, 0, x - r.left - r.width);
    const dy = Math.max(r.top - y, 0, y - r.top - r.height);
    const after = across ? x > r.left : y > r.top;
    return (across ? dy : dx) <= 4 ? [{ along: across ? dx : dy, after }] : [];
  });
  if (near.some((n) => n.along <= 16)) return true;
  // A wide gap between two items is still between them.
  return near.some((n) => n.after && n.along <= 40) && near.some((n) => !n.after && n.along <= 40);
}

const NO_HOLD = /^(?:UL|OL|TABLE|TBODY|THEAD|TR|DL|DETAILS|FIELDSET|PICTURE)$/;

/** The smallest container under the pointer that the thing fits in. */
function containerAt(
  root: Element,
  x: number,
  y: number,
  size: { w: number; h: number },
  rectOf: (el: Element) => Rect | null,
  moving?: Element,
) {
  const counts = new Map<string, number>();
  const all = [root, ...root.querySelectorAll(`[${POINT_EDIT.attr}]`)];
  for (const el of all)
    counts.set(el.getAttribute(POINT_EDIT.attr) ?? "", (counts.get(el.getAttribute(POINT_EDIT.attr) ?? "") ?? 0) + 1);
  let best: Element | null = null;
  let area = Infinity;
  for (const el of all) {
    const tag = el.tagName.toUpperCase();
    if (!sourceOf(el) || LEAF.has(tag) || NO_HOLD.test(tag) || moving?.contains(el) || isHolder(el)) continue;
    // One of several copies: it would show up in all of them.
    if (el !== root && counts.get(el.getAttribute(POINT_EDIT.attr) ?? "")! > 1) continue;
    const r = rectOf(el);
    if (!r || !contains(r, x, y) || r.width * r.height > area) continue;
    if (el !== root && (r.width < size.w || r.height < size.h)) continue;
    best = el;
    area = r.width * r.height;
  }
  return best;
}

/** The inside of a container's borders, which free positions are measured from. */
function innerBox(el: Element, r: Rect, scale: number): Rect {
  const s = getComputedStyle(el);
  const b = (side: string) => (parseFloat(s.getPropertyValue(`border-${side}-width`)) || 0) * scale;
  const [top, right, bottom, left] = ["top", "right", "bottom", "left"].map(b);
  return { left: r.left + left, top: r.top + top, width: r.width - left - right, height: r.height - top - bottom };
}

const gapsOf = (box: Rect, within: Rect, scale: number): Gaps => {
  const px = (v: number) => Math.round(v / scale);
  return {
    top: px(box.top - within.top),
    left: px(box.left - within.left),
    right: px(within.left + within.width - box.left - box.width),
    bottom: px(within.top + within.height - box.top - box.height),
  };
};

/** Where a drop at x,y goes, and why not when it's locked there, or the parts can't all go there. */
export function dropAt(root: Element, x: number, y: number, rectOf: (el: Element) => Rect | null, options: DropOptions = {}): Insertion | null {
  const several = options.along && options.along.length > 1 ? options.along : undefined;
  const at = spotAt(root, x, y, rectOf, several ? options : { ...options, along: undefined });
  if (!at) return null;
  const { moving, carry, barred } = options;
  let ok = allowed(at, several, several ? undefined : (carry ?? (moving && carryOf(moving))));
  const holder = holderOf(at);
  const why = !ok.refused && holder && barred && writtenIn(at, holder) && !(moving && inOwnList(at, moving)) && barred(holder);
  if (why) ok = { ...ok, free: undefined, loose: undefined, refused: true, why };
  if (!ok.refused) return ok;
  // All of what can't take it, not a place in it.
  return { ...ok, line: (holder && rectOf(holder)) ?? ok.line, within: undefined, gaps: undefined };
}

/** Where a box of this size starts with the pointer at x,y: held where it was grabbed, else by its middle. */
function cornerAt(x: number, y: number, w: number, h: number, grabbed?: Rect | null, from?: { x: number; y: number }) {
  // A part that shrinks to its content is grabbed by the same share of it, so it stays under the pointer.
  const share = (at: number, start: number, length: number) => Math.min(1, Math.max(0, (at - start) / (length || 1)));
  return {
    left: x - w * (grabbed && from ? share(from.x, grabbed.left, Math.min(grabbed.width, w)) : 0.5),
    top: y - h * (grabbed && from ? share(from.y, grabbed.top, grabbed.height) : 0.5),
  };
}

/** Closer than this to what's above it, in the page's pixels, a part just follows it. */
const APART = 28;
/** And less than this on the screen isn't meant as a distance. */
const APART_SEEN = 14;
/** Further than this to the side on the screen isn't meant as following it. */
const BESIDE = 24;
/** The least there is between it and what's above it then. */
const CLOSE = 8;
/** The space above on small screens, where there's no empty space to fill. */
const SMALL = 24;

/** Where it's let go, on a fine grid: the spacing scale up close, then steps of 8px. */
const settle = (px: number, limit: number) => (px <= 64 ? snap(px, limit) : Math.min(Math.round(px / 8) * 8, Math.floor(limit / 8) * 8));
const distance = (side: string, px: number) => (STEPS.includes(px / 4) ? `${side}-${px / 4}` : `${side}-[${px}px]`);
/** The distance as classes: a large one only where there's room for it. */
export function apart(px: number, screens: AppScreens | undefined, width: number): string {
  const from = px > NEAR && roomFrom(screens, width);
  return from ? `${distance("mt", SMALL)} ${from}:${distance("mt", px)}` : distance("mt", px);
}
/** The same from a side, where small screens need no distance at all. */
function inward(side: "left" | "right", px: number, screens: AppScreens | undefined, width: number): string {
  const from = px > NEAR && roomFrom(screens, width);
  return `${from ? `${from}:` : ""}${distance(side === "left" ? "ml" : "mr", px)}`;
}

/** This close on the screen it's meant to be at the side, in the center, or in line with something. */
const TO_SIDE = 10;
const TO_CENTER = 7;
const TO_EDGE = 5;
/**
 * How far across something `w` wide goes with its left at `left`: at a side or
 * in the center when it's about there, else at its distance from the nearer
 * side. `edges` are what it can line up with.
 */
function sideways(left: number, w: number, room: Rect, scale: number, edges: number[]): Pick<Loose, "at" | "inset"> & { left: number } {
  const end = room.left + room.width - w;
  const at = Math.min(Math.max(left, room.left), end);
  const middle = (room.left + end) / 2;
  if (at - room.left <= TO_SIDE) return { at: "left", left: room.left };
  if (end - at <= TO_SIDE) return { at: "right", left: end };
  if (Math.abs(at - middle) <= TO_CENTER) return { at: "center", left: middle };
  const lines = edges.flatMap((x) => [{ x, left: x }, { x, left: x - w }]).filter((l) => l.left > room.left + 1 && l.left < end - 1 && Math.abs(l.left - at) <= TO_EDGE);
  const line = lines.sort((a, b) => Math.abs(a.left - at) - Math.abs(b.left - at))[0];
  const side = at < middle ? "left" : "right";
  const wanted = Math.abs((line?.left ?? at) - (side === "left" ? room.left : end)) / scale;
  const px = line ? Math.round(wanted) : settle(wanted, (end - room.left) / scale);
  return { at: "exact", left: side === "left" ? room.left + px * scale : end - px * scale, inset: { side, px, line: line?.x } };
}

/**
 * A drop in the space left after the last thing in a container, or in an
 * empty one. Null where there's no such space, or where things are laid out
 * so that a distance wouldn't be one (a grid, a centered column).
 */
function looseAt(
  found: Insertion,
  x: number,
  y: number,
  rectOf: (el: Element) => Rect | null,
  what: DropSize,
  scale: number,
  { moving, from, screens }: Pick<DropOptions, "moving" | "from" | "screens">,
): Insertion | null {
  const holder = holderOf(found);
  const outer = holder && rectOf(holder);
  // Next to itself: a part that's the last one already only gets another distance.
  const itself = moving !== undefined && found.anchor === moving && found.position !== "inside-start" && found.position !== "inside-end";
  const before = itself && holder ? Array.from(holder.children).filter((el) => el !== moving && tagged(el)) : [];
  if (before.some((el) => moving!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return null;
  const flow: Insertion = !itself || !holder ? found : before.length ? { ...found, anchor: before[before.length - 1], position: "after" } : { ...found, anchor: holder, position: "inside-end" };
  if (!holder || !outer || flow.refused || flow.aside || flow.position === "before" || LEAF.has(holder.tagName.toUpperCase()) || NO_HOLD.test(holder.tagName)) return null;
  if (moving && inOwnList(flow, moving)) return null;
  const s = getComputedStyle(holder);
  const flex = /flex/.test(s.display);
  if (!flex && !/^(?:block|flow-root|list-item)$/.test(s.display)) return null;
  if (flex && !/^(?:|normal|flex-start|start|stretch)$/.test(s.justifyContent)) return null;
  const pad = (side: string) => (parseFloat(s.getPropertyValue(`padding-${side}`)) || 0) * scale;
  const box = innerBox(holder, outer, scale);
  const room = { left: box.left + pad("left"), top: box.top + pad("top"), width: box.width - pad("left") - pad("right"), height: box.height - pad("top") - pad("bottom") };
  const [right, bottom] = [room.left + room.width, room.top + room.height];
  const kids = Array.from(holder.children)
    .filter((el) => el !== moving && !el.hasAttribute(POINT_EDIT.overlayAttr) && !/absolute|fixed/.test(getComputedStyle(el).position))
    .map((el) => ({ el, r: rectOf(el) }))
    .filter((k): k is { el: Element; r: Rect } => Boolean(k.r && k.r.width > 0 && k.r.height > 0));
  const last = kids[kids.length - 1];
  if (last ? flow.position === "after" && last.el !== flow.anchor : flow.position === "inside-start") return null;
  const rtl = s.direction === "rtl";
  const gap = (v: string) => (flex && parseFloat(v)) || 0;
  const h = what.h * scale;
  // A component gets its place from a box around it, which is as wide as there's room for.
  // One that's a button or a link is as wide as what's in it.
  const slim = moving && what.w * scale < room.width - 2 && /^(?:A|BUTTON|SPAN|LABEL)$/i.test((isHolder(moving) ? moving.children[0] : moving).tagName);
  const whole = what.fills || (moving && !slim && (usagesOf(moving) || isHolder(moving)));
  const w = whole ? room.width : Math.min(what.w * scale, room.width);
  const start = cornerAt(x, y, w, h, moving && from && rectOf(moving), from);
  const across = flex && !s.flexDirection.startsWith("column");
  const within = room;
  const width = holder.ownerDocument.defaultView?.innerWidth ?? 0;

  if (across) {
    // At the end of a row: next to the others, at the far side, or as far from the others as it's let go.
    if (!last || what.fixed || /reverse/.test(s.flexDirection)) return null;
    const next = gap(s.columnGap) * scale;
    const near = rtl ? last.r.left - next - w : last.r.left + last.r.width + next;
    const far = rtl ? room.left : right - w;
    const free = rtl ? near - far : far - near;
    const off = Math.min(rtl ? near - start.left : start.left - near, free);
    if (free < 40 * scale || off < BESIDE) return null;
    // Only in the row the last one is in.
    if (y < last.r.top || y > last.r.top + last.r.height) return null;
    const top = /center/.test(s.alignItems) ? last.r.top + (last.r.height - h) / 2 : last.r.top;
    if (free - off <= TO_SIDE) {
      const loose = { classes: rtl ? "mr-auto" : "ml-auto", from: top, at: rtl ? ("left" as const) : ("right" as const), block: false };
      return { ...flow, line: { left: far, top, width: w, height: h }, loose, within };
    }
    const px = settle(off / scale, free / scale);
    const side = rtl ? "right" : "left";
    const loose = { classes: `${inward(side, px, screens, width)} w-fit`, from: top, at: "exact" as const, inset: { side, px, from: rtl ? near + w : near } as const, block: false };
    return { ...flow, line: { left: near + (rtl ? -px : px) * scale, top, width: w, height: h }, loose, within };
  }
  if (/reverse/.test(s.flexDirection)) return null;
  // Without anything to hold it, a distance at the top of an empty box would move the box.
  if (!last && !flex && /^(?:|visible)$/.test(s.overflow) && !pad("top") && room.top === outer.top) return null;
  if (last && kids.some((k) => k.r.top + k.r.height > last.r.top + last.r.height + 1)) return null;
  const end = last ? last.r.top + last.r.height : room.top;
  const under = last ? (parseFloat(getComputedStyle(last.el).marginBottom) || 0) * scale : 0;
  // In a flex column distances add up; elsewhere the larger of two margins counts.
  const base = flex ? end + (last ? under + gap(s.rowGap) * scale : 0) : end;
  const limit = (bottom - h - base) / scale;
  const wanted = (start.top - base) / scale;
  // Close to what's above it follows that, unless it's let go well away from where that would put it.
  const follows = wanted < APART || y - end < APART_SEEN;
  const aside = w < room.width - 2 && (rtl ? right - w - start.left : start.left - room.left) > BESIDE;
  if (limit < (aside ? CLOSE : APART) || (follows && (!aside || y - end < CLOSE))) return null;
  const px = settle(Math.max(wanted, CLOSE), limit);
  const fills = w >= room.width - 2;
  const edges = fills ? [] : kids.flatMap(({ el, r }) => [r, ...(LEAF.has(el.tagName.toUpperCase()) ? [] : Array.from(el.children, rectOf))]).flatMap((r) => (r && r.width > 0 ? [r.left, r.left + r.width] : []));
  const spot = fills ? { at: rtl ? ("right" as const) : ("left" as const), left: room.left, inset: undefined } : sideways(start.left, w, room, scale, edges);
  const { at, inset } = spot;
  const first = rtl ? "right" : "left";
  const side = inset?.side ?? at;
  const to = side === "center" ? "center" : side === first ? "start" : "end";
  const placed = fills
    ? []
    : [
        flex ? `self-${to}` : to === "center" ? "mx-auto" : to === "end" && (rtl ? "mr-auto" : "ml-auto"),
        inset && inward(inset.side, inset.px, screens, width),
        !flex && !what.fixed && (inset || to !== "start") && "w-fit",
      ].filter(Boolean);
  return {
    ...flow,
    line: { left: spot.left, top: base + px * scale, width: w, height: h },
    loose: { classes: [apart(px, screens, width), ...placed].join(" "), px, from: end, at, inset, block: !flex },
    within,
  };
}

const fileAt = (el: Element) => sourceOf(el)?.file;
/** Whether a place is in the holder's own code. What a component is given to show is written elsewhere. */
const writtenIn = ({ anchor, position }: Insertion, holder: Element) =>
  position !== "before" && position !== "after" ? true : (usagesOf(anchor)?.[0]?.file ?? fileAt(anchor)) === fileAt(taggedAt(holder) ?? holder);
/** Another place in the list that makes it, which changes the list's order and not where its code is. */
const inOwnList = ({ anchor, position }: Insertion, moving: Element) =>
  (position === "before" || position === "after") &&
  anchor.parentElement === moving.parentElement &&
  anchor.getAttribute(POINT_EDIT.attr) === moving.getAttribute(POINT_EDIT.attr);

/** Into the layout, or at a free position, with its distance from the container's borders. */
function spotAt(
  root: Element,
  x: number,
  y: number,
  rectOf: (el: Element) => Rect | null,
  { moving, along, from, size, flip, carry, screens }: DropOptions = {},
): Insertion | null {
  const rootRect = rectOf(root);
  if (!rootRect) return null;
  const scale = rootRect.width / (layoutSize(root).w || 1) || 1;
  const flow = insertionAt(root, x, y, rectOf, moving, carry);
  const joined = (): Insertion | null => {
    if (!flow) return null;
    const inside = flow.position === "inside-start" || flow.position === "inside-end";
    const parent = inside ? flow.anchor : flow.anchor.parentElement;
    const r = parent && rectOf(parent);
    if (!r || (inside && flow.line.width && flow.line.height)) return flow;
    const within = innerBox(parent, r, scale);
    return { ...flow, within, gaps: gapsOf(flow.line, within, scale) };
  };
  const what = moving ? sizeOf(moving) : size;
  // Free positions are written as Tailwind classes. Without it, a drop goes to the nearest place in the layout.
  if (!what || runtimeConfig().tailwind === false) return joined();
  const wasFree = moving !== undefined && isFree(moving) && !(flow && onFlow(flow, x, y, rectOf, moving));
  if (along) return joined();
  if (wasFree === Boolean(flip)) return (flow && looseAt(flow, x, y, rectOf, what, scale, { moving, from, screens })) ?? joined();

  let w = what.w * scale;
  const h = what.h * scale;
  const container = containerAt(root, x, y, { w, h }, rectOf, moving);
  const outer = container && rectOf(container);
  if (!container || !outer) return joined();
  const within = innerBox(container, outer, scale);
  const classes = ["absolute"];
  let width: string[] = [];
  if (what.fixed) {
    if (w >= within.width) {
      w = within.width;
      width = ["w-full"];
    } else {
      const px = snap(w / scale, within.width / scale);
      w = px * scale;
      width = [spaceClass("w", px), "max-w-full"];
    }
  }
  const { left, top } = cornerAt(x, y, w, h, moving && from && rectOf(moving), from);
  const side = (near: string, far: string, at: number, start: number, length: number, own: number) => {
    const room = Math.max(0, length - own);
    const a = Math.min(room, Math.max(0, at - start));
    const px = snap(Math.min(a, room - a) / scale, room / scale);
    classes.push(spaceClass(a <= room - a ? near : far, px));
    return a <= room - a ? start + px * scale : start + room - px * scale;
  };
  const line = {
    top: side("top", "bottom", top, within.top, within.height, h),
    left: side("left", "right", left, within.left, within.width, w),
    width: w,
    height: h,
  };
  return {
    anchor: container,
    position: "inside-end",
    line,
    free: {
      classes: [...classes, ...width].join(" "),
      relative: getComputedStyle(container).position === "static" || undefined,
    },
    within,
    gaps: gapsOf(line, within, scale),
  };
}
