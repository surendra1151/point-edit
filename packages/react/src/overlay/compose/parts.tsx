import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Copy, CopyPlus, Loader2, Move, Trash2, WandSparkles } from "lucide-react";
import type { DropResolver } from "../FocusView";
import { nameOf, taggedAt, type Insertion } from "./elements";
import { freeHolder } from "./free";
import type { Resize } from "./resize";

/**
 * Working with the parts of a component at full size, on the page or in a
 * draft: click to select, or use the buttons. Dragging only moves a part while
 * Move is on, so a slip of the hand while selecting never changes the code.
 */

export type PartDrop = Insertion & { scope: Element };

type DragOptions = {
  /** What's open. Move is off again for the next one. */
  id: string;
  root: () => Element | null;
  selected: Element | null;
  hit: (x: number, y: number) => Element | null;
  resolve: DropResolver;
  onSelect: (el: Element) => void;
  onMove?: (el: Element, drop: PartDrop) => void;
  /** Dragged while Move is off. */
  onStill?: () => void;
};

const THRESHOLD = 5;

/** Pointer handlers for a layer over the component: a click selects; with Move on, a drag moves the part (or the selected one around it). */
export function usePartDrag({ id, root, selected, hit, resolve, onSelect, onMove, onStill }: DragOptions) {
  const start = useRef<{ x: number; y: number; part: Element; el: Element | null } | null>(null);
  const [drag, setDrag] = useState<{ el: Element; x: number; y: number; flip: boolean } | null>(null);
  const [movingIn, setMovingIn] = useState<string | null>(null);
  const moving = Boolean(onMove) && movingIn === id;
  const options = (el: Element, flip: boolean) => ({ moving: el, from: start.current ?? undefined, flip });
  const end = () => {
    start.current = null;
    setDrag(null);
  };
  return {
    drag,
    /** For the toolbar's Move button; absent when nothing here can be moved. */
    move: onMove && { on: moving, toggle: () => setMovingIn(moving ? null : id) },
    insertion: drag && resolve(drag.x, drag.y, options(drag.el, drag.flip)),
    handlers: {
      onPointerDown(e: React.PointerEvent) {
        if (e.button !== 0) return;
        const part = hit(e.clientX, e.clientY);
        if (!part) return;
        const top = root();
        // Like a design tool: dragging inside the selected part moves the whole of it.
        const el = selected && selected !== top && selected.contains(part) ? selected : taggedAt(part);
        start.current = { x: e.clientX, y: e.clientY, part, el: !el || el === top ? null : freeHolder(el) };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove(e: React.PointerEvent) {
        const s = start.current;
        if (!s?.el || !moving) return;
        if (drag || Math.hypot(e.clientX - s.x, e.clientY - s.y) >= THRESHOLD)
          setDrag({ el: s.el, x: e.clientX, y: e.clientY, flip: e.altKey });
      },
      onPointerUp(e: React.PointerEvent) {
        const s = start.current;
        const moved = drag;
        const drop = s && moved && resolve(e.clientX, e.clientY, options(moved.el, e.altKey));
        end();
        if (!s) return;
        if (!moved) {
          onSelect(s.part);
          if (s.el && onMove && !moving && Math.hypot(e.clientX - s.x, e.clientY - s.y) >= THRESHOLD * 3) onStill?.();
          return;
        }
        if (drop) onMove?.(moved.el, drop);
      },
      onPointerCancel: end,
      // The browser dragging text or an image would cancel ours.
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
    },
  };
}

/** Says what's being moved, under the pointer. */
export function MoveChip({ drag }: { drag: { el: Element; x: number; y: number } }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-10 max-w-[220px] truncate rounded-md bg-sky-500 px-2 py-1 text-xs font-semibold text-white shadow-xl"
      style={{ left: drag.x + 12, top: drag.y + 12 }}
    >
      Move {nameOf(drag.el)}
    </div>
  );
}

export type PartTools = {
  /** The selected part has somewhere to go that way. */
  canStep: (by: -1 | 1) => boolean;
  onStep: (by: -1 | 1) => void;
  /** Opens "Copy to… / Move to…" for the selected part; null when the whole component is selected. */
  onSend: ((e: React.MouseEvent) => void) | null;
  onTidy: () => void;
  /** Null for a whole draft, and for the page's root. */
  onDuplicate: (() => void) | null;
  onDelete: (() => void) | null;
  /** The whole component or draft is selected, and this is its name; null for a part of it. */
  whole: string | null;
  onText: (el: Element, from: string, to: string) => void;
  onResize: (el: Element, size: Resize) => void;
  say: (message: string) => void;
  tidying: boolean;
};

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

const tool =
  "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-35";

export const MOVE_IS_OFF = "Selected, not moved. To change positions, turn on Move at the top first.";

export function PartToolbar({ tools, move }: { tools: PartTools; move?: { on: boolean; toggle: () => void } }) {
  return (
    <div role="toolbar" aria-label="Layout" className="flex shrink-0 items-center gap-0.5">
      {move && (
        <button
          type="button"
          aria-pressed={move.on}
          title={move.on ? "Stop moving parts" : "Change positions: drag parts to a new place"}
          onClick={move.toggle}
          className={move.on ? "inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-500 px-1.5 py-1 font-semibold text-white" : tool}
        >
          <Move size={13} /> Move
        </button>
      )}
      {tools.onSend && (
        <>
          <button
            type="button"
            aria-label="Move earlier"
            title="Move before the part above or left of it"
            disabled={!tools.canStep(-1)}
            onClick={() => tools.onStep(-1)}
            className={tool}
          >
            <ArrowUp size={13} />
          </button>
          <button
            type="button"
            aria-label="Move later"
            title="Move after the part below or right of it"
            disabled={!tools.canStep(1)}
            onClick={() => tools.onStep(1)}
            className={tool}
          >
            <ArrowDown size={13} />
          </button>
          <button type="button" onClick={tools.onSend} title="Copy or move it to another component" className={tool}>
            <CopyPlus size={13} /> Copy or move…
          </button>
        </>
      )}
      {tools.onDuplicate && (
        <button type="button" aria-label="Duplicate" title={`Duplicate (${MOD}D)`} onClick={tools.onDuplicate} className={tool}>
          <Copy size={13} />
        </button>
      )}
      {tools.onDelete && (
        <button
          type="button"
          aria-label={tools.whole ? `Delete ${tools.whole}` : "Delete"}
          title={`Delete ${tools.whole ?? "the selected part"} (Delete key)`}
          onClick={tools.onDelete}
          className={tool}
        >
          <Trash2 size={13} />
        </button>
      )}
      <button
        type="button"
        onClick={tools.onTidy}
        disabled={tools.tidying}
        title="The AI suggests a better layout: spacing, alignment and order only"
        className={tool}
      >
        {tools.tidying ? <Loader2 size={13} className="animate-spin" /> : <WandSparkles size={13} />} Tidy layout
      </button>
    </div>
  );
}
