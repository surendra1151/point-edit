import { useEffect, useState } from "react";
import {
  Heading,
  Image,
  Link2,
  List,
  Minus,
  RectangleHorizontal,
  Sparkles,
  Square,
  Tag,
  TextCursorInput,
  Type,
  X,
} from "lucide-react";
import type { ElementKind, PlacePosition } from "@point-edit/core";
import { PALETTE, kindLabel, type Insertion, type Rect } from "./elements";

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
};

type PaletteProps = {
  request: string;
  onRequest: (request: string) => void;
  onStartDrag: (e: React.PointerEvent, kind: ElementKind) => void;
  /** A click (or Enter) instead of a drag: add it to the selected card. */
  onPick: (kind: ElementKind) => void;
  onClose: () => void;
};

export function ElementPalette({ request, onRequest, onStartDrag, onPick, onClose }: PaletteProps) {
  return (
    <section
      aria-label="Elements"
      className="absolute left-4 top-24 w-[236px] rounded-xl border border-white/15 bg-neutral-950/95 p-2.5 text-xs text-white shadow-2xl backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-semibold">Add an element</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close elements"
          className="rounded p-1 text-white/50 hover:bg-white/10"
        >
          <X size={13} />
        </button>
      </div>
      <p className="mt-0.5 text-[11px] text-white/50">Drag onto a card, or into a full-size view to place it exactly.</p>
      <ul className="mt-2 grid grid-cols-2 gap-1.5">
        {PALETTE.map(({ kind, label }) => {
          const Icon = ICONS[kind];
          return (
            <li key={kind}>
              <button
                type="button"
                aria-label={`${label}: drag it where it goes`}
                onPointerDown={(e) => {
                  if (e.button === 0) onStartDrag(e, kind);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onPick(kind);
                  }
                }}
                className="flex w-full cursor-grab touch-none items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2 py-1.5 text-left hover:border-sky-400/60 hover:bg-sky-400/10 active:cursor-grabbing"
              >
                <Icon size={13} className="text-sky-300" /> {label}
              </button>
            </li>
          );
        })}
      </ul>
      <label className="mt-2 flex items-start gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1.5">
        <Sparkles size={12} className="mt-0.5 shrink-0 text-white/40" />
        <textarea
          value={request}
          onChange={(e) => onRequest(e.target.value)}
          rows={2}
          aria-label="Describe the element (optional, uses AI)"
          placeholder="Optional: describe it and the AI writes it, e.g. “a Save button that submits the form”"
          className="flex-1 resize-none bg-transparent text-[11px] text-white outline-none placeholder:text-white/30"
        />
      </label>
      <p className="mt-1 text-[10px] text-white/40">
        {request.trim()
          ? "Next drop: the AI writes it (checked like any code change)."
          : "No AI: copies the look of a similar element on the page."}
      </p>
    </section>
  );
}

/** The thing being dragged, under the pointer. */
export function DragChip({ kind, x, y }: { kind: ElementKind; x: number; y: number }) {
  const Icon = ICONS[kind];
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-10 inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-2 py-1 text-xs font-semibold text-white shadow-xl"
      style={{ left: x + 12, top: y + 12 }}
    >
      <Icon size={13} /> {kindLabel(kind)}
    </div>
  );
}

const WHERE: Record<PlacePosition, string> = {
  before: "Before",
  after: "After",
  "inside-start": "At the start of",
  "inside-end": "At the end of",
};

/** Where a drop will land, drawn over a full-size view: a line between elements, or a box when going inside. */
export function InsertionMark({ insertion, origin }: { insertion: Insertion; origin: Rect }) {
  const { line, position } = insertion;
  const flat = line.width === 0 || line.height === 0;
  const left = line.left - origin.left;
  const top = line.top - origin.top;
  return (
    <div
      data-insertion={position}
      className="pointer-events-none absolute"
      style={
        flat
          ? {
              left: left - (line.width === 0 ? 1.5 : 0),
              top: top - (line.height === 0 ? 1.5 : 0),
              width: line.width || 3,
              height: line.height || 3,
              background: "#0ea5e9",
              boxShadow: "0 0 0 1px white",
              borderRadius: 2,
            }
          : { left, top, width: line.width, height: line.height, outline: "2px dashed #0ea5e9", outlineOffset: -2 }
      }
    >
      <span className="absolute -top-5 left-0 whitespace-nowrap rounded-sm bg-sky-500 px-1 font-mono text-[10px] leading-[14px] text-white">
        {WHERE[position]} {insertion.anchor.tagName.toLowerCase()}
      </span>
    </div>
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
