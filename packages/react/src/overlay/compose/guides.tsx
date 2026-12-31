import { inkBox } from "../ink";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { AppScreens } from "@point-edit/core";
import { POINT_EDIT } from "../../config";
import { sourceOf } from "../../inspect/componentInfo";
import { carryOf, holderOf, layoutSize, LEAF, tagged, usagesOf, type Carry, type Insertion, type Rect } from "./elements";
import { barred } from "./layers";

/**
 * What shows while something is dragged: the box model of where it goes, the
 * space it will take (measured in the real layout before it's dropped), and
 * the places that can't take it.
 */

export type Fit = { /** Where it will be, on the page as it is now. */ place: Rect | null; problems: string[] };
type Spot = Insertion & { scope: Element };
export type DropCheck = {
  /** The app's names for screen widths. */
  screens?: AppScreens;
  /** What in the code keeps parts out of each container. */
  reach: (parts: Element[], holders: Element[]) => Promise<(string | null)[]>;
  /** Measures what's dragged at a place. */
  fit: (at: Spot, moving: Element | null) => Promise<Fit | null>;
};
/** What's being dragged: parts that are there already, or something new. */
export type Dragged = { parts: Element[]; carry?: Carry };

// ── Places that can't take it ─────────────────────────────────────────────────

const placed = (el: Element) => /absolute|fixed/.test(getComputedStyle(el).position);
const holds = (el: Element) => !LEAF.has(el.tagName.toUpperCase());
const fileOf = (el: Element) => sourceOf(el)?.file;

/** The containers in `root` that a drop can go into, without what's dragged. */
function holdersIn(root: Element, parts: Element[]): Element[] {
  return [root, ...root.querySelectorAll(`[${POINT_EDIT.attr}]`)].filter((el) => {
    if (!sourceOf(el) || !holds(el) || parts.some((p) => p.contains(el))) return false;
    // What it's given to show is written in another file, which then decides.
    const kids = Array.from(el.children).filter(tagged);
    return !kids.length || kids.some((k) => (usagesOf(k)?.[0]?.file ?? fileOf(k)) === fileOf(el));
  });
}

/** Boxes to shade: each one that can't take it in one that can, and the other way round, so filling every other one is right. */
export function blockedIn(root: Element, { parts, carry }: Dragged, kept: Map<Element, string>): DOMRect[] {
  const carried = carry ? [carry] : parts.map(carryOf);
  const [first] = parts;
  // Its own list can always be put in another order.
  const list = first?.parentElement;
  const listed = list && Array.from(list.children).some((k) => k !== first && k.getAttribute(POINT_EDIT.attr) === first.getAttribute(POINT_EDIT.attr));
  const out: DOMRect[] = [];
  const walk = (el: Element, blocked: boolean) => {
    let now = blocked;
    if (el === root || tagged(el)) {
      if (el !== root && placed(el)) return;
      if (holds(el)) {
        now = Boolean(barred(el, carried, parts) ?? (listed && el === list ? null : kept.get(el)));
        const r = el.getBoundingClientRect();
        if (now !== blocked && r.width >= 1 && r.height >= 1) out.push(r);
        else if (now !== blocked) now = blocked;
      }
    }
    for (const kid of el.children) if (!parts.includes(kid)) walk(kid, now);
  };
  walk(root, false);
  return out;
}

/** Asks once, when a drag starts, where the code of what's moving can go. */
export function useKept(root: () => Element | null, parts: Element[], kept: MutableRefObject<Map<Element, string>>, check?: DropCheck) {
  const [, answered] = useState(0);
  const first = parts[0];
  useEffect(() => {
    const top = root();
    if (!first || !top || !check) return;
    let over = false;
    const holders = holdersIn(top, parts).slice(0, 200);
    void check.reach(parts, holders).then((why) => {
      if (over) return;
      kept.current = new Map(holders.flatMap((h, i) => (why[i] ? [[h, why[i]] as const] : [])));
      answered((n) => n + 1);
    });
    return () => {
      over = true;
      kept.current = new Map();
    };
    // One drag, one question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);
}

type Place = (r: DOMRect) => Rect;

export function Blocked({ root, dragged, kept, place }: { root: Element; dragged: Dragged; kept: Map<Element, string>; place: Place }) {
  // Nothing on the page changes during a drag; only the view of it does.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const boxes = useMemo(() => blockedIn(root, dragged, kept), [root, dragged.parts[0], dragged.carry, kept]);
  if (!boxes.length) return null;
  const d = boxes.map(place).map((r) => `M${r.left} ${r.top}h${r.width}v${r.height}h${-r.width}z`).join("");
  return (
    <svg data-blocked={boxes.length} aria-hidden="true" className="pointer-events-none absolute left-0 top-0 h-full w-full overflow-visible">
      <pattern id="pe-blocked" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="8" height="8" fill="rgba(71,85,105,.42)" />
        <rect width="2" height="8" fill="rgba(15,23,42,.35)" />
      </pattern>
      <path d={d} fill="url(#pe-blocked)" fillRule="evenodd" />
    </svg>
  );
}

// ── The space it takes ────────────────────────────────────────────────────────

/** Long enough on one place to mean it. */
const REST_MS = 90;
const ids = new WeakMap<Element, number>();
let last = 0;
const idOf = (el: Element) => ids.get(el) ?? (ids.set(el, ++last), last);
const keyOf = (at: Insertion) => [idOf(at.anchor), at.position, at.aside, at.outside, at.free?.classes, at.loose?.classes].join("|");

/** Measures each place a drag rests on, once. */
export function useFit(at: Spot | null, moving: Element | null, several: boolean, check?: DropCheck): Fit | null {
  const known = useRef(new Map<string, Fit>());
  const [, measured] = useState(0);
  const now = useRef({ at, moving, check });
  now.current = { at, moving, check };
  const key = at && !at.refused && !several ? keyOf(at) : null;
  const dragging = at !== null;
  useEffect(() => {
    if (!dragging) known.current = new Map();
  }, [dragging]);
  useEffect(() => {
    if (!key || known.current.has(key)) return;
    const mine = known.current;
    const timer = window.setTimeout(async () => {
      const { at, moving, check } = now.current;
      const fit = at && (await check?.fit(at, moving));
      if (!fit) return;
      mine.set(key, fit);
      measured((n) => n + 1);
    }, REST_MS);
    return () => window.clearTimeout(timer);
  }, [key]);
  return (key && known.current.get(key)) || null;
}

// ── The box model ─────────────────────────────────────────────────────────────

type Band = Rect & { px: number };
type Sides = { top: number; right: number; bottom: number; left: number };
type Boxed = { el: Element; rect: Rect; w: number; h: number };
export type BoxModel = {
  holder: Boxed & { padding: Sides; gap: { row: number; column: number }; pads: Band[]; gaps: Band[] };
  /** What it goes next to. */
  near?: Boxed & { margin: Sides; margins: Band[] };
};

const px = (v: string) => Math.round(parseFloat(v) || 0);
const sidesOf = (s: CSSStyleDeclaration, name: "padding" | "margin"): Sides => ({
  top: px(s.getPropertyValue(`${name}-top`)),
  right: px(s.getPropertyValue(`${name}-right`)),
  bottom: px(s.getPropertyValue(`${name}-bottom`)),
  left: px(s.getPropertyValue(`${name}-left`)),
});
const boxed = (el: Element): Boxed & { k: number } => {
  const r = el.getBoundingClientRect();
  const { w, h } = layoutSize(el);
  return { el, rect: { left: r.left, top: r.top, width: r.width, height: r.height }, w: Math.round(w), h: Math.round(h), k: r.width / (w || 1) || 1 };
};
/** The bands between a box and the same box with its sides moved in. */
function ring(r: Rect, sides: Sides, k: number): Band[] {
  const [t, right, b, l] = [sides.top * k, sides.right * k, sides.bottom * k, sides.left * k];
  const inner = Math.max(0, r.height - t - b);
  return [
    { left: r.left, top: r.top, width: r.width, height: t, px: sides.top },
    { left: r.left, top: r.top + r.height - b, width: r.width, height: b, px: sides.bottom },
    { left: r.left, top: r.top + t, width: l, height: inner, px: sides.left },
    { left: r.left + r.width - right, top: r.top + t, width: right, height: inner, px: sides.right },
  ].filter((band) => band.px > 0);
}

/** The space inside a container, between what's in it and around what a drop goes next to. */
export function boxModel(at: Insertion): BoxModel | null {
  const el = holderOf(at);
  if (!el) return null;
  const { k, ...holder } = boxed(el);
  const s = getComputedStyle(el);
  const padding = sidesOf(s, "padding");
  const lay = /flex|grid/.test(s.display);
  const gap = { row: lay ? px(s.rowGap) : 0, column: lay ? px(s.columnGap) : 0 };
  const gaps: Band[] = [];
  if (gap.row || gap.column) {
    const kids = Array.from(el.children)
      .filter((c) => !c.hasAttribute(POINT_EDIT.overlayAttr) && !placed(c))
      .map((c) => c.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .slice(0, 60);
    kids.slice(1).forEach((b, i) => {
      const a = kids[i];
      const [one, two] = a.left <= b.left ? [a, b] : [b, a];
      const [up, down] = a.top <= b.top ? [a, b] : [b, a];
      // Side by side, or one under the other. The first of a new line is neither.
      if (gap.column && two.left >= one.right - 1 && up.bottom > down.top) {
        const top = Math.min(a.top, b.top);
        gaps.push({ left: one.right, top, width: Math.min(gap.column * k, two.left - one.right), height: Math.max(a.bottom, b.bottom) - top, px: gap.column });
      } else if (gap.row && down.top >= up.bottom - 1) {
        const left = holder.rect.left + padding.left * k;
        const width = holder.rect.width - (padding.left + padding.right) * k;
        gaps.push({ left, top: down.top - Math.min(gap.row * k, down.top - up.bottom), width, height: Math.min(gap.row * k, down.top - up.bottom), px: gap.row });
      }
    });
  }
  const model: BoxModel = { holder: { ...holder, padding, gap, pads: ring(holder.rect, padding, k), gaps } };
  if (el !== at.anchor) {
    const { k, ...near } = boxed(at.anchor);
    const margin = sidesOf(getComputedStyle(at.anchor), "margin");
    // Space that only centers it isn't a margin someone set, and a negative one isn't space.
    if (margin.left === margin.right && margin.left > 96) margin.left = margin.right = 0;
    for (const side of ["top", "right", "bottom", "left"] as const) margin[side] = Math.max(0, margin[side]);
    const r = near.rect;
    const outer = { left: r.left - margin.left * k, top: r.top - margin.top * k, width: r.width + (margin.left + margin.right) * k, height: r.height + (margin.top + margin.bottom) * k };
    model.near = { ...near, margin, margins: ring(outer, margin, k) };
  }
  return model;
}

/** Told apart by pattern, not color: gray, so they show on light and dark pages alike. */
const FILL = {
  padding: "rgba(128,128,128,.32)",
  margin: "repeating-linear-gradient(45deg, rgba(128,128,128,.6) 0 2px, transparent 2px 6px)",
  gap: "rgba(90,90,90,.6)",
};
const short = ({ top, right, bottom, left }: Sides) =>
  top === bottom && left === right ? (top === left ? `${top}` : `${top} ${left}`) : `${top} ${right} ${bottom} ${left}`;

/** The container and the neighbour of a drop, with their space shaded. */
export function BoxGuides({ model, place }: { model: BoxModel; place: Place }) {
  const { holder, near } = model;
  const at = (r: Rect) => place(new DOMRect(r.left, r.top, r.width, r.height));
  const bands = (kind: keyof typeof FILL, all: Band[] = []) =>
    all.map((b, i) => {
      const r = at(b);
      return (
        <div
          key={`${kind}${i}`}
          data-band={kind}
          className="absolute flex items-center justify-center overflow-hidden font-mono text-[10px] font-bold leading-none"
          style={{ ...r, background: FILL[kind], color: "#0f172a" }}
        >
          {Math.min(r.width, r.height) >= 11 && r.width >= 14 && <span className="rounded-sm bg-white/80 px-0.5">{b.px}</span>}
        </div>
      );
    });
  return (
    <div data-box-guides="" aria-hidden="true" className="pointer-events-none absolute inset-0">
      <div className="absolute" style={{ ...at(holder.rect), ...inkBox(1) }} />
      {bands("padding", holder.pads)}
      {bands("gap", holder.gaps)}
      {bands("margin", near?.margins)}
      {near && <div className="absolute" style={{ ...at(near.rect), ...inkBox(1, "dashed") }} />}
    </div>
  );
}

/** The same in numbers, in a corner where it's always in view. */
export function BoxNumbers({ insertion, model, fit }: { insertion: Insertion | null; model: BoxModel | null; fit: Fit | null }) {
  const problem = insertion?.refused ? insertion.why : fit?.problems[0];
  if (!model && !problem) return null;
  const row = (name: string, b: Boxed, more: [keyof typeof FILL, string][]) => (
    <p>
      <span className="text-white/55">{name}</span> {b.el.tagName.toLowerCase()} <b>{`${b.w} × ${b.h}`}</b>
      {more.map(([kind, value]) => (
        <span key={kind} className="text-white/75">{` · ${kind} ${value}`}</span>
      ))}
    </p>
  );
  const { holder, near } = model ?? {};
  const gap = holder?.gap;
  return (
    <div
      data-box-numbers=""
      className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-[calc(100%-10rem)] rounded-lg pe-panel px-2.5 py-1.5 font-mono text-[11px] leading-4 text-white"
    >
      {problem && <p className={`font-sans font-semibold ${insertion?.refused ? "text-red-400" : "text-orange-400"}`}>{problem}</p>}
      {holder && gap && row("In", holder, [["padding", short(holder.padding)], ...(gap.row || gap.column ? [["gap", gap.row === gap.column ? `${gap.row}` : `${gap.row} ${gap.column}`] as ["gap", string]] : [])])}
      {near && row("Next to", near, [["margin", short(near.margin)]])}
    </div>
  );
}
