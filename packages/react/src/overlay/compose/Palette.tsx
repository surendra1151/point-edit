import { INK, INK_TAG } from "../ink";
import { kindName } from "../../inspect/title";
import { PanelTitle } from "./LeftPanel";
import { Sketch } from "./Sketch";
import { Fragment, useEffect, useState } from "react";
import {
  AppWindow,
  ChevronDown,
  Columns2,
  Component,
  CreditCard,
  Grid2x2,
  Heading,
  Image,
  Link2,
  List,
  ListTree,
  MessageSquare,
  Minus,
  PanelTop,
  PictureInPicture2,
  RectangleHorizontal,
  Rows2,
  Sparkles,
  Square,
  SquarePlus,
  Tag,
  TextCursorInput,
  Type,
  X,
} from "lucide-react";
import { runtimeConfig } from "../../config";
import type { ElementKind, PlacePosition } from "@point-edit/core";
import { BLOCK_PALETTE, LAYOUT_PALETTE, PALETTE, kindLabel, sideOf, type Insertion, type Rect } from "./elements";
import type { Fit } from "./guides";

/**
 * The element palette: drag a heading, button, field… onto a card on the
 * board, or into a full-size view where a line shows exactly where it
 * will go. Optional: describe it, and the AI writes it instead of a template.
 */

export const ICONS: Record<ElementKind, typeof Type> = {
  heading: Heading,
  text: Type,
  button: RectangleHorizontal,
  link: Link2,
  input: TextCursorInput,
  select: ChevronDown,
  image: Image,
  badge: Tag,
  list: List,
  divider: Minus,
  box: Square,
  row: Columns2,
  column: Rows2,
  grid: Grid2x2,
  section: PanelTop,
  card: CreditCard,
  accordion: ListTree,
  tabs: AppWindow,
  modal: PictureInPicture2,
  tooltip: MessageSquare,
};

export type PaletteComponent = { key: string; label: string; draft: boolean; /** A draft of one element. */ element?: boolean; /** Saved as a component of the project. */ saved?: boolean };
export type PaletteItem = { kind: ElementKind } | PaletteComponent;
export const itemLabel = (item: PaletteItem) => ("kind" in item ? kindLabel(item.kind) : item.label);

/** A tile you can drag, or press Enter on. */
function Tile({ item, onStartDrag, onPick }: { item: PaletteItem } & Pick<PaletteProps, "onStartDrag" | "onPick">) {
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
      className={`pe-tile flex w-full cursor-grab touch-none items-center rounded-lg active:cursor-grabbing ${"kind" in item ? "flex-col gap-0.5 px-0 py-1.5 text-[11px] tracking-tight" : "gap-1.5 px-2 py-1.5 text-left"}`}
    >
      {"kind" in item ? <Sketch kind={item.kind} /> : <Component size={13} className={`shrink-0 ${item.draft ? "text-white/40" : "text-white/80"}`} />}
      <span className="max-w-full truncate">{itemLabel(item)}</span>
    </button>
  );
}

type PaletteProps = {
  request: string;
  onRequest: (request: string) => void;
  /** The AI writes what was described, where `where` says. */
  onAsk?: (request: string) => void;
  where?: string | null;
  /** Your drafts and the page's components, to drag in whole. */
  components: PaletteComponent[];
  onStartDrag: (e: React.PointerEvent, item: PaletteItem) => void;
  /** A click (or Enter) instead of a drag: add it to the selected card. */
  onPick: (item: PaletteItem) => void;
  /** Starts a conversation about a new component. */
  onNew?: () => void;
  /** Starts a draft of one element, to design by itself. */
  onNewElement?: (e: React.MouseEvent) => void;
  onClose: () => void;
};

const fresh = "flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-white/10 px-2.5 py-2 font-semibold hover:bg-white/15";

export function ElementPalette({ request, onRequest, onAsk, where, components, onStartDrag, onPick, onNew, onNewElement, onClose }: PaletteProps) {
  const asked = request.trim();
  // Free places and our looks are Tailwind classes.
  const plain = runtimeConfig().tailwind === false;
  return (
    <section aria-label="Elements" className="min-h-0 flex-1 overflow-y-auto [scrollbar-color:#ffffff40_transparent] p-3">
      <PanelTitle title="Add" close="Close elements" onClose={onClose} />
      <p className="mt-0.5 text-[11px] text-white/50">
        Drag onto the page, or click to add it after what's selected. On the page, use the + between two parts, or press @.{!plain && " Hold Alt/Option while dragging to put it over other parts."}
      </p>
      <ul className="mt-2 grid grid-cols-4 gap-1">
        {PALETTE.map(({ kind }) => (
          <li key={kind}>
            <Tile item={{ kind }} onStartDrag={onStartDrag} onPick={onPick} />
          </li>
        ))}
      </ul>
      <h3 className="mt-2 font-semibold">Ready-made</h3>
      <ul aria-label="Ready-made" className="mt-1 grid grid-cols-3 gap-1">
        {BLOCK_PALETTE.map(({ kind }) => (
          <li key={kind}>
            <Tile item={{ kind }} onStartDrag={onStartDrag} onPick={onPick} />
          </li>
        ))}
      </ul>
      <h3 className="mt-2 font-semibold">Layout</h3>
      <ul aria-label="Layout" className="mt-1 grid grid-cols-4 gap-1">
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
          onKeyDown={(e) => {
            // Shift+Enter is a new line.
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (asked) onAsk?.(asked);
          }}
          rows={2}
          aria-label="Describe what to add (uses AI)"
          placeholder="Or describe it, e.g. “a Save button that submits the form”"
          className="flex-1 resize-none bg-transparent text-[11px] text-white outline-none placeholder:text-white/55"
        />
      </label>
      <p className="mt-1 text-[10px] text-white/55">
        {asked
          ? onAsk && where ? `Goes ${where}. Or drag one of the tiles above to put it somewhere else.` : "Drag one of the tiles above where it goes."
          : plain
            ? "No AI: starts with the page's plain look. Describe it to have it styled like the rest of your app."
            : "No AI: your own component or your library's when there is one, else the look of your app."}
      </p>
      {asked && onAsk && (
        <button type="button" onClick={() => onAsk(asked)} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-white px-2 py-2 font-semibold text-black hover:bg-neutral-200">
          <Sparkles size={13} /> Add it with AI
        </button>
      )}
      {onNew && (
        <section aria-label="Design something new" className="mt-3">
          <h3 className="font-semibold">Design something new</h3>
          <p className="mt-0.5 text-[11px] text-white/50">By itself, as a draft. Your app doesn't change until you add it.</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {onNewElement && (
              <button type="button" onClick={onNewElement} title="One thing, such as a button or a badge" className={fresh}>
                <SquarePlus size={13} className="shrink-0" /> New element
              </button>
            )}
            <button type="button" onClick={onNew} title="Several things together, such as a pricing card. Tell the AI, or build it yourself" className={fresh}>
              <Component size={13} className="shrink-0" /> New component
            </button>
          </div>
        </section>
      )}
      {(["Reusable", "Draft elements", "Components"] as const).map((title) => {
        const items = components.filter((c) => title === (c.saved ? "Reusable" : c.element ? "Draft elements" : "Components"));
        return items.length > 0 && (
        <Fragment key={title}>
          <h3 className="mt-3 font-semibold">{title}</h3>
          <ul aria-label={title} className="mt-1.5 grid grid-cols-2 gap-1.5">
            {items.map((c) => (
              <li key={c.key} title={c.draft && !c.saved ? `${c.label} (draft)` : c.label}>
                <Tile item={c} onStartDrag={onStartDrag} onPick={onPick} />
              </li>
            ))}
          </ul>
        </Fragment>
        );
      })}
    </section>
  );
}

/** The thing being dragged, under the pointer. */
export function DragChip({ item, x, y }: { item: PaletteItem; x: number; y: number }) {
  const Icon = "kind" in item ? ICONS[item.kind] : Component;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-10 inline-flex items-center gap-1.5 rounded-lg pe-panel px-2.5 py-1.5 text-xs font-semibold text-white"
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
        style={{ ...edge, width: within.width, height: within.height, outline: `1px solid ${INK}80` }}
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
              [down ? "borderLeft" : "borderTop"]: `1px dashed ${INK}`,
            }}
          >
            <span className={`shrink-0 rounded-sm px-1 font-mono text-[10px] leading-[14px] ${INK_TAG}`}>
              {gaps[side]}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Where a drop will land, drawn over a full-size view: a line between elements, or a box when going inside. */
/** How far below what's above it something goes, and the side it keeps to or how far from one it is. */
function LooseGuides({ insertion: { loose, within, line, anchor }, origin, top }: { insertion: Insertion; origin: Rect; top: number }) {
  if (!loose || !within) return null;
  const { inset } = loose;
  const x = loose.at === "exact" ? inset?.line : { left: within.left, center: within.left + within.width / 2, right: within.left + within.width }[loose.at];
  const edge = inset && (inset.from ?? (inset.side === "left" ? within.left : within.left + within.width));
  const near = inset?.side === "left" ? line.left : line.left + line.width;
  const from = loose.from - origin.top;
  return (
    <div data-loose={loose.at} data-anchor={anchor.tagName.toLowerCase()} className="pointer-events-none absolute inset-0">
      {x !== undefined && line.width < within.width - 2 && (
        <div data-side-guide="" className="absolute" style={{ left: x - origin.left - 0.5, top: within.top - origin.top, height: within.height, borderLeft: `1px solid ${INK}` }} />
      )}
      {inset && edge !== undefined && (
        <div
          data-distance={inset.side}
          className="absolute flex items-center justify-center"
          style={{ left: Math.min(edge, near) - origin.left, top: top + line.height / 2, width: Math.abs(near - edge), height: 1, borderTop: `1px dashed ${INK}` }}
        >
          <span className={`shrink-0 rounded-sm px-1 font-mono text-[10px] leading-[14px] ${INK_TAG}`}>{inset.px}</span>
        </div>
      )}
      {loose.px !== undefined && top - from > 1 && (
        <div
          data-distance="top"
          className="absolute flex items-center justify-center"
          style={{ left: line.left - origin.left + line.width / 2, top: from, width: 1, height: top - from, borderLeft: `1px dashed ${INK}` }}
        >
          <span className={`shrink-0 rounded-sm px-1 font-mono text-[10px] leading-[14px] ${INK_TAG}`}>{loose.px}</span>
        </div>
      )}
    </div>
  );
}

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
  const { line, position, free, loose, why, refused, copies = 1 } = insertion;
  // Measured in the real layout, once it rests.
  const box = loose && fit?.place;
  const problem = fit?.problems[0];
  const color = refused ? "#ef4444" : problem ? "#f97316" : INK;
  const said = loose && [loose.px !== undefined && `${loose.px} px below`, !(insertion.within && line.width >= insertion.within.width - 2) && { left: "left", center: "centered", right: "right", exact: loose.inset && `${loose.inset.px} px from ${loose.inset.from === undefined ? `the ${loose.inset.side}` : "the last one"}` }[loose.at]].filter(Boolean).join(" · ");
  const place = said ? said : free
    ? free.classes.replace(/^absolute | max-w-full$/g, "")
    : `${insertion.aside ? sideOf(insertion) : WHERE[position]} ${kindName(insertion.anchor).toLowerCase()}`;
  const flat = line.width === 0 || line.height === 0;
  const left = box ? box.left : line.left - origin.left;
  const top = box ? box.top : line.top - origin.top;
  const mark = (
    <div
      data-insertion={free ? "free" : loose ? "loose" : position}
      data-measured={box ? "" : undefined}
      data-refused={refused ? "" : undefined}
      className={`pointer-events-none absolute ${landing ? "animate-pulse" : ""}`}
      style={
        flat && !free && !loose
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
              width: box ? box.width : line.width,
              height: Math.max(2, box ? box.height : line.height),
              outline: `2px dashed ${color}`,
              outlineOffset: -2,
              boxShadow: "0 0 0 1px #fff",
              background: refused ? "rgba(239,68,68,.16)" : (free || loose) && (problem ? "rgba(249,115,22,.25)" : "rgba(120,120,120,.22)"),
            }
      }
    >
      <span
        className={`absolute w-max rounded-sm px-1 ${refused ? "max-w-56" : "whitespace-nowrap"} font-mono text-[10px] leading-[14px] ${refused ? "bg-red-500 text-white" : problem ? "bg-orange-500 text-white" : INK_TAG}`}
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
      {loose && !landing && <LooseGuides insertion={insertion} origin={origin} top={top} />}
      {!landing && !refused && !free && !loose && fit?.place && (
        <div
          data-ghost={problem ? "bad" : "ok"}
          className="pointer-events-none absolute rounded-sm"
          style={{ ...fit.place, outline: `1.5px dashed ${color}`, background: problem ? "rgba(249,115,22,.25)" : "rgba(120,120,120,.22)" }}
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
      className="absolute w-[240px] rounded-2xl pe-panel p-2.5 text-xs text-white"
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
            className="rounded-md bg-white/10 px-2 py-1.5 font-semibold hover:bg-white/30"
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
