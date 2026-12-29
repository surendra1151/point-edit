import { useEffect, useState } from "react";
import {
  Columns2,
  Component,
  Grid2x2,
  Heading,
  Image,
  Link2,
  List,
  Minus,
  PanelTop,
  RectangleHorizontal,
  Rows2,
  Sparkles,
  Square,
  Tag,
  TextCursorInput,
  Type,
  X,
} from "lucide-react";
import { runtimeConfig } from "../../config";
import type { ElementKind, PlacePosition } from "@point-edit/core";
import { LAYOUT_PALETTE, PALETTE, kindLabel, sideOf, type Insertion, type Rect } from "./elements";
import type { Fit } from "./guides";

/**
 * The element palette: drag a heading, button, field… onto a card on the
 * board, or into a full-size view where a blue line shows exactly where it
 * will go. Optional: describe it, and the AI writes it instead of a template.
 */

const ICONS: Record<ElementKind, typeof Type> = {
  heading: Heading,
  text: Type,
  button: RectangleHorizontal,
  link: Link2,
  input: TextCursorInput,
  image: Image,
  badge: Tag,
  list: List,
  divider: Minus,
  box: Square,
  row: Columns2,
  column: Rows2,
  grid: Grid2x2,
  section: PanelTop,
};

export type PaletteComponent = { key: string; label: string; draft: boolean };
export type PaletteItem = { kind: ElementKind } | PaletteComponent;
export const itemLabel = (item: PaletteItem) => ("kind" in item ? kindLabel(item.kind) : item.label);

/** A tile you can drag, or press Enter on. */
function Tile({ item, onStartDrag, onPick }: { item: PaletteItem } & Pick<PaletteProps, "onStartDrag" | "onPick">) {
  const Icon = "kind" in item ? ICONS[item.kind] : Component;
  const draft = !("kind" in item) && item.draft;
  return (
    <button
      type="button"
      aria-label={`${itemLabel(item)}: drag it where it goes`}
      onPointerDown={(e) => {
        if (e.button === 0) onStartDrag(e, item);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick(item);
        }
      }}
      className="flex w-full cursor-grab touch-none items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2 py-1.5 text-left hover:border-sky-400/60 hover:bg-sky-400/10 active:cursor-grabbing"
    >
      <Icon size={13} className={`shrink-0 ${"kind" in item ? "text-sky-300" : draft ? "text-amber-300" : "text-purple-300"}`} />
      <span className="truncate">{itemLabel(item)}</span>
    </button>
  );
}

type PaletteProps = {
  request: string;
  onRequest: (request: string) => void;
  /** Your drafts and the page's components, to drag in whole. */
  components: PaletteComponent[];
  onStartDrag: (e: React.PointerEvent, item: PaletteItem) => void;
  /** A click (or Enter) instead of a drag: add it to the selected card. */
  onPick: (item: PaletteItem) => void;
  onClose: () => void;
};

export function ElementPalette({ request, onRequest, components, onStartDrag, onPick, onClose }: PaletteProps) {
  // Free places and our looks are Tailwind classes.
  const plain = runtimeConfig().tailwind === false;
  return (
    <section
      aria-label="Elements"
      className="absolute left-4 top-24 max-h-[calc(100vh-240px)] w-[236px] overflow-y-auto rounded-xl border border-white/15 bg-neutral-950/95 p-2.5 text-xs text-white shadow-2xl backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-semibold">Add to the page</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close elements"
          className="rounded p-1 text-white/50 hover:bg-white/10"
        >
          <X size={13} />
        </button>
      </div>
      <p className="mt-0.5 text-[11px] text-white/50">
        {plain
          ? "Open a card or the whole page and drag in: it joins the layout at the blue line."
          : "Open a card or the whole page and drag in: it joins the layout at the blue line. Hold Alt/Option to place it exactly where you drop it."}
      </p>
      <ul className="mt-2 grid grid-cols-2 gap-1.5">
        {PALETTE.map(({ kind }) => (
          <li key={kind}>
            <Tile item={{ kind }} onStartDrag={onStartDrag} onPick={onPick} />
          </li>
        ))}
      </ul>
      <h3 className="mt-2 font-semibold">Layout</h3>
      <ul aria-label="Layout" className="mt-1 grid grid-cols-2 gap-1.5">
        {LAYOUT_PALETTE.map(({ kind }) => (
          <li key={kind}>
            <Tile item={{ kind }} onStartDrag={onStartDrag} onPick={onPick} />
          </li>
        ))}
      </ul>
      <label className="mt-2 flex items-start gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1.5">
        <Sparkles size={12} className="mt-0.5 shrink-0 text-white/55" />
        <textarea
          value={request}
          onChange={(e) => onRequest(e.target.value)}
          rows={2}
          aria-label="Describe the element (optional, uses AI)"
          placeholder="Optional: describe it and the AI writes it, e.g. “a Save button that submits the form”"
          className="flex-1 resize-none bg-transparent text-[11px] text-white outline-none placeholder:text-white/55"
        />
      </label>
      <p className="mt-1 text-[10px] text-white/55">
        {request.trim()
          ? "Next drop: the AI writes it (checked like any code change)."
          : plain
            ? "No AI: starts with the page's plain look. Describe it to have it styled like the rest of your app."
            : "No AI: your own component when you have one, else the look of a similar element."}
      </p>
      {components.length > 0 && (
        <>
          <h3 className="mt-3 font-semibold">Components</h3>
          <ul aria-label="Components" className="mt-1.5 grid grid-cols-2 gap-1.5">
            {components.map((c) => (
              <li key={c.key} title={c.draft ? `${c.label} (draft)` : c.label}>
                <Tile item={c} onStartDrag={onStartDrag} onPick={onPick} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The thing being dragged, under the pointer. */
export function DragChip({ item, x, y }: { item: PaletteItem; x: number; y: number }) {
  const Icon = "kind" in item ? ICONS[item.kind] : Component;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-10 inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-2 py-1 text-xs font-semibold text-white shadow-xl"
      style={{ left: x + 12, top: y + 12 }}
    >
      <Icon size={13} /> {itemLabel(item)}
    </div>
  );
}

const WHERE: Record<PlacePosition, string> = {
  before: "Before",
  after: "After",
  "inside-start": "At the start of",
  "inside-end": "At the end of",
};

/** Lines from the box (or the insertion line) to its container's four borders, with the distance in the page's pixels. */
function Distances({ insertion, origin }: { insertion: Insertion; origin: Rect }) {
  const { line, within, gaps } = insertion;
  if (!within || !gaps) return null;
  const x = line.left - origin.left + line.width / 2;
  const y = line.top - origin.top + line.height / 2;
  const top = line.top - origin.top;
  const left = line.left - origin.left;
  const edge = { left: within.left - origin.left, top: within.top - origin.top };
  const guides = {
    top: { left: x, top: edge.top, width: 0, height: top - edge.top },
    bottom: { left: x, top: top + line.height, width: 0, height: edge.top + within.height - top - line.height },
    left: { left: edge.left, top: y, width: left - edge.left, height: 0 },
    right: { left: left + line.width, top: y, width: edge.left + within.width - left - line.width, height: 0 },
  };
  return (
    <div data-distances="" className="pointer-events-none absolute inset-0">
      <div
        className="absolute"
        style={{ ...edge, width: within.width, height: within.height, outline: "1px solid rgba(236,72,153,.6)" }}
      />
      {(["top", "right", "bottom", "left"] as const).map((side) => {
        const g = guides[side];
        const down = side === "top" || side === "bottom";
        if ((down ? g.height : g.width) < 1) return null;
        return (
          <div
            key={side}
            data-distance={side}
            className="absolute flex items-center justify-center"
            style={{
              left: g.left,
              top: g.top,
              width: g.width || 1,
              height: g.height || 1,
              [down ? "borderLeft" : "borderTop"]: "1px dashed #ec4899",
            }}
          >
            <span className="shrink-0 rounded-sm bg-pink-500 px-1 font-mono text-[10px] leading-[14px] text-white">
              {gaps[side]}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Where a drop will land, drawn over a full-size view: a line between elements, or a box when going inside. */
type MarkProps = {
  insertion: Insertion;
  origin: Rect;
  /** Dropped, and on its way into the code. */
  landing?: boolean;
  /** How it fits there, once that's measured, with its place in this view. */
  fit?: Fit | null;
  /** Where the pointer is, for why it can't go there. */
  pointer?: { x: number; y: number } | null;
};
export function InsertionMark({ insertion, origin, landing, fit, pointer }: MarkProps) {
  const { line, position, free, why, refused, copies = 1 } = insertion;
  const problem = fit?.problems[0];
  const color = refused ? "#ef4444" : problem ? "#f97316" : "#0ea5e9";
  const place = free
    ? free.classes.replace(/^absolute | max-w-full$/g, "")
    : `${insertion.aside ? sideOf(insertion) : WHERE[position]} ${insertion.anchor.tagName.toLowerCase()}`;
  const flat = line.width === 0 || line.height === 0;
  const left = line.left - origin.left;
  const top = line.top - origin.top;
  const mark = (
    <div
      data-insertion={free ? "free" : position}
      data-refused={refused ? "" : undefined}
      className={`pointer-events-none absolute ${landing ? "animate-pulse" : ""}`}
      style={
        flat && !free
          ? {
              left: left - (line.width === 0 ? 1.5 : 0),
              top: top - (line.height === 0 ? 1.5 : 0),
              width: line.width || 3,
              height: line.height || 3,
              background: color,
              boxShadow: "0 0 0 1px white",
              borderRadius: 2,
            }
          : {
              left,
              top,
              width: line.width,
              height: line.height,
              outline: `2px dashed ${color}`,
              outlineOffset: -2,
              background: refused ? "rgba(239,68,68,.16)" : free && (problem ? "rgba(249,115,22,.25)" : "rgba(14,165,233,.18)"),
            }
      }
    >
      <span
        className={`absolute w-max rounded-sm px-1 ${refused ? "max-w-56" : "whitespace-nowrap"} font-mono text-[10px] leading-[14px] text-white ${refused ? "bg-red-500" : problem ? "bg-orange-500" : "bg-sky-500"}`}
        style={refused && pointer ? { left: pointer.x - line.left + 12, top: pointer.y - line.top - 22 } : { left: 0, top: -20 }}
      >
        {landing ? "Adding…" : refused ? why : place}
        {!landing && !refused && copies > 1 && <b>{` · in all ${copies} places`}</b>}
        {!landing && !refused && why && ` · ${why}`}
      </span>
    </div>
  );
  return (
    <>
      {free && <Distances insertion={insertion} origin={origin} />}
      {!landing && !refused && !free && fit?.place && (
        <div
          data-ghost={problem ? "bad" : "ok"}
          className="pointer-events-none absolute rounded-sm"
          style={{ ...fit.place, outline: `1.5px dashed ${color}`, background: problem ? "rgba(249,115,22,.25)" : "rgba(14,165,233,.18)" }}
        />
      )}
      {mark}
    </>
  );
}

type MenuProps = {
  kind: ElementKind;
  label: string;
  /** Dropping on a draft card: only at the top or bottom of it. */
  draft: boolean;
  at: { x: number; y: number };
  onChoose: (position: PlacePosition) => void;
  onClose: () => void;
};

/** Dropped on a small card: where in (or around) it. */
export function ElementMenu({ kind, label, draft, at, onChoose, onClose }: MenuProps) {
  const [first, setFirst] = useState<HTMLButtonElement | null>(null);
  useEffect(() => first?.focus(), [first]);
  const options: [PlacePosition, string][] = draft
    ? [
        ["inside-start", "At the top"],
        ["inside-end", "At the bottom"],
      ]
    : [
        ["before", "Before it"],
        ["after", "After it"],
        ["inside-start", "Inside, first"],
        ["inside-end", "Inside, last"],
      ];
  return (
    <div
      role="dialog"
      aria-label={`Add ${kindLabel(kind)} to ${label}`}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      className="absolute w-[240px] rounded-xl border border-white/15 bg-neutral-950/95 p-2.5 text-xs text-white shadow-2xl backdrop-blur"
      style={{ left: Math.min(at.x, window.innerWidth - 260), top: Math.min(at.y, window.innerHeight - 180) }}
    >
      <div className="flex items-center gap-2">
        <p className="flex-1 truncate font-semibold">
          {kindLabel(kind)} → {label}
        </p>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-0.5 text-white/50 hover:bg-white/10">
          <X size={12} />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {options.map(([position, text], i) => (
          <button
            key={position}
            ref={i === 0 ? setFirst : undefined}
            type="button"
            onClick={() => onChoose(position)}
            className="rounded-md bg-white/10 px-2 py-1.5 font-semibold hover:bg-sky-500/30"
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
