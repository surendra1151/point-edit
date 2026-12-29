import { cleanPosition, type ElementKind } from "@point-edit/core";
import { POINT_EDIT, runtimeConfig } from "../../config";
import { sourceOf } from "../../inspect/componentInfo";
import { LEAF, TEXT, carryOf, contains, flowsAcross, holderOf, inkOf, insertionAt, layoutSize, tagged, taggedAt, usagesOf, type Carry, type Gaps, type Insertion, type Rect } from "./elements";
import { allowed } from "./layers";

/**
 * Placing like in a page builder. A drop joins the layout at the nearest gap
 * (the blue line). With Alt/Option it goes exactly where it's dropped: at a
 * distance from the container's borders, on the Tailwind spacing scale,
 * measured from the nearest side so it stays put when the container grows.
 * Something already placed that way stays so, except on or between items.
 */

/** `fixed`: the part fills its container, so away from the flow it needs a width of its own. */
export type DropSize = { w: number; h: number; fixed?: boolean };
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
  input: { w: 240, h: 40, fixed: true },
  image: { w: 240, h: 136, fixed: true },
  badge: { w: 48, h: 22 },
  list: { w: 110, h: 46 },
  divider: { w: 192, h: 2, fixed: true },
  box: { w: 160, h: 66, fixed: true },
  row: { w: 320, h: 64, fixed: true },
  column: { w: 320, h: 64, fixed: true },
  grid: { w: 320, h: 64, fixed: true },
  section: { w: 480, h: 128, fixed: true },
};

const isFree = (el: Element) => /(?:^|\s)absolute(?:\s|$)/.test(el.getAttribute("class") ?? "");
/** A wrapper that only positions what's in it (a component placed freely). */
const isHolder = (el: Element) => {
  const classes = el.getAttribute("class") ?? "";
  return tagged(el) && isFree(el) && el.children.length === 1 && cleanPosition(classes) === classes.trim();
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
  if (!el) return { w: 320, h: 160, fixed: true };
  const { w, h } = layoutSize(el);
  const frame = el.parentElement?.hasAttribute("data-frame") && w >= layoutSize(el.parentElement).w - 50;
  return { w: frame ? 320 : w, h, fixed: true };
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
  if (why) ok = { ...ok, free: undefined, refused: true, why };
  if (!ok.refused) return ok;
  // All of what can't take it, not a place in it.
  return { ...ok, line: (holder && rectOf(holder)) ?? ok.line, within: undefined, gaps: undefined };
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
  { moving, along, from, size, flip, carry }: DropOptions = {},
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
  if (along || wasFree === Boolean(flip)) return joined();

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
  const grabbed = moving && from && rectOf(moving);
  // A part that shrinks to its content is grabbed by the same share of it, so it stays under the pointer.
  const share = (at: number, start: number, length: number) => Math.min(1, Math.max(0, (at - start) / (length || 1)));
  const left = x - w * (grabbed ? share(from.x, grabbed.left, Math.min(grabbed.width, w)) : 0.5);
  const top = y - h * (grabbed ? share(from.y, grabbed.top, grabbed.height) : 0.5);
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
