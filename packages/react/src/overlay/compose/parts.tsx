import { useEffect, useRef, useState } from "react";
import { onEscape } from "../../inspect/events";
import { ArrowDown, ArrowUp, Component, Copy, CopyPlus, Group, Loader2, Move, Rows3, Trash2, Ungroup, WandSparkles } from "lucide-react";
import type { DropResolver } from "../FocusView";
import { nameOf, taggedAt, type Insertion } from "./elements";
import { freeHolder } from "./free";
import type { For, Resize } from "./resize";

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
  /** `add`: together with what's selected already. */
  onSelect: (el: Element, add: boolean) => void;
  /** Selected as well: dragging one of them moves them all. */
  more?: Element[];
  onMove?: (el: Element, drop: PartDrop, more: Element[]) => void;
  /** A drag while Move is off moves the view. */
  onPan: (dx: number, dy: number) => void;
  /** The selected part was dragged while Move is off. */
  onStill?: () => void;
};

const THRESHOLD = 5;

/** Pointer handlers for a layer over the component: a click selects; a drag moves the view or, with Move on, the part (or the selected one around it). */
export function usePartDrag({ id, root, selected, more = [], hit, resolve, onSelect, onMove, onPan, onStill }: DragOptions) {
  const start = useRef<{ x: number; y: number; part: Element | null; el: Element | null } | null>(null);
  /** Where the pointer was last, while a drag moves the view. */
  const last = useRef<{ x: number; y: number } | null>(null);
  const [panning, setPanning] = useState(false);
  /** The view the hint about Move was given in: once each is enough. */
  const hinted = useRef<string | null>(null);
  const [drag, setDrag] = useState<{ el: Element; x: number; y: number; flip: boolean } | null>(null);
  const [movingIn, setMovingIn] = useState<string | null>(null);
  const moving = Boolean(onMove) && movingIn === id;
  /** The other parts that go along with one: all that's selected, when it's one of those. */
  const others = (el: Element) => {
    const all = selected ? [selected, ...more].map(freeHolder) : [];
    return all.includes(el) ? all.filter((e) => e !== el) : [];
  };
  const options = (el: Element, flip: boolean) => ({ moving: el, along: [el, ...others(el)], from: start.current ?? undefined, flip });
  const end = () => {
    start.current = null;
    last.current = null;
    setDrag(null);
    setPanning(false);
  };
  const dragging = drag !== null;
  useEffect(() => (dragging ? onEscape(end) : undefined), [dragging]);
  return {
    drag,
    /** How many parts the drag moves. */
    count: drag ? others(drag.el).length + 1 : 0,
    parts: drag ? [drag.el, ...others(drag.el)] : [],
    panning,
    /** The view moved under the pointer: where the part was grabbed moves along. */
    shift: (dx: number, dy: number) => {
      if (start.current) start.current = { ...start.current, x: start.current.x + dx, y: start.current.y + dy };
    },
    /** For the toolbar's Move button; absent when nothing here can be moved. */
    move: onMove && { on: moving, toggle: () => setMovingIn(moving ? null : id) },
    insertion: drag && resolve(drag.x, drag.y, options(drag.el, drag.flip)),
    handlers: {
      onPointerDown(e: React.PointerEvent) {
        if (e.button !== 0) return;
        const part = hit(e.clientX, e.clientY);
        const top = root();
        // Like a design tool: dragging inside the selected part moves the whole of it.
        const el = [selected, ...more].find((e) => e && e !== top && part && e.contains(part)) ?? (part && taggedAt(part));
        start.current = { x: e.clientX, y: e.clientY, part, el: !el || el === top ? null : freeHolder(el) };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove(e: React.PointerEvent) {
        const s = start.current;
        if (!s) return;
        if (!moving) {
          // Positions are safe until Move is on, so a drag moves the view.
          if (!last.current && Math.hypot(e.clientX - s.x, e.clientY - s.y) < THRESHOLD) return;
          const from = last.current ?? s;
          last.current = { x: e.clientX, y: e.clientY };
          setPanning(true);
          onPan(e.clientX - from.x, e.clientY - from.y);
          return;
        }
        if (!s.el) return;
        if (drag || Math.hypot(e.clientX - s.x, e.clientY - s.y) >= THRESHOLD)
          setDrag({ el: s.el, x: e.clientX, y: e.clientY, flip: e.altKey });
      },
      onPointerUp(e: React.PointerEvent) {
        const s = start.current;
        const moved = drag;
        const panned = last.current !== null;
        const drop = s && moved && resolve(e.clientX, e.clientY, options(moved.el, e.altKey));
        end();
        if (!s) return;
        if (panned) {
          // Dragging the selected part may have been meant to move it.
          const own = selected && selected !== root() && s.part && selected.contains(s.part);
          if (onMove && own && hinted.current !== id) {
            hinted.current = id;
            onStill?.();
          }
          return;
        }
        if (!moved) {
          if (s.part) onSelect(s.part, e.shiftKey || e.metaKey || e.ctrlKey);
          return;
        }
        if (drop) onMove?.(moved.el, drop, others(moved.el));
      },
      onPointerCancel: end,
      // The browser dragging text or an image would cancel ours.
      onDragStart: (e: React.DragEvent) => e.preventDefault(),
    },
  };
}

/** Says what's being moved, under the pointer. */
export function MoveChip({ drag, count = 1 }: { drag: { el: Element; x: number; y: number }; count?: number }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-10 max-w-[220px] truncate rounded-md bg-sky-500 px-2 py-1 text-xs font-semibold text-white shadow-xl"
      style={{ left: drag.x + 12, top: drag.y + 12 }}
    >
      Move {count > 1 ? `${count} parts` : nameOf(drag.el)}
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
  /** Puts what's selected in a container of its own; null when nothing inside is selected. */
  onGroup: (() => void) | null;
  /** Takes the selected container away and keeps what's in it. */
  onUngroup: (() => void) | null;
  /** Makes a list of it, or of several alike. */
  onRepeat: (() => void) | null;
  /** Gives it a component of its own. */
  onMake: (() => void) | null;
  /** Selected besides the main one. */
  more: Element[];
  /** What's selected is locked, so nothing here changes it. */
  locked: boolean;
  /** The whole component or draft is selected, and this is its name; null for a part of it. */
  whole: string | null;
  onText: (el: Element, from: string, to: string) => void;
  onResize: (el: Element, size: Resize) => void;
  /** Which screens a dragged size is for. */
  sizing: For;
  say: (message: string) => void;
  tidying: boolean;
};

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

const tool =
  "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-35";

export const MOVE_IS_OFF = "That moved the view. To move the part itself, turn on Move at the top first.";

export function PartToolbar({ tools, move }: { tools: PartTools; move?: { on: boolean; toggle: () => void } }) {
  return (
    <div role="toolbar" aria-label="Layout" className="flex shrink-0 items-center gap-0.5">
      {tools.more.length > 0 && <span className="rounded bg-sky-500/30 px-1.5 py-0.5 text-white">{tools.more.length + 1} selected</span>}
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
          <button type="button" onClick={tools.onSend} aria-label="Copy or move…" title="Copy or move it to another component" className={tool}>
            <CopyPlus size={13} /> <span className="hidden @4xl:inline">Copy or move…</span>
          </button>
        </>
      )}
      {tools.onGroup && (
        <button
          type="button"
          aria-label="Group"
          title={`Put ${tools.more.length ? "them" : "it"} in a container (${MOD}G)`}
          onClick={tools.onGroup}
          className={tool}
        >
          <Group size={13} />
        </button>
      )}
      {tools.onUngroup && (
        <button type="button" aria-label="Ungroup" title={`Take the container away, keep what's in it (${MOD}Shift+G)`} onClick={tools.onUngroup} className={tool}>
          <Ungroup size={13} />
        </button>
      )}
      {tools.onMake && (
        <button type="button" aria-label="Make component" title={`Make ${tools.more.length ? "one component of them" : "it a component"}, to use again`} onClick={tools.onMake} className={tool}>
          <Component size={13} />
        </button>
      )}
      {tools.onRepeat && (
        <button type="button" aria-label="Repeat as a list" title={tools.more.length ? "Make them the items of one list" : "Repeat it as a list"} onClick={tools.onRepeat} className={tool}>
          <Rows3 size={13} />
        </button>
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
        aria-label="Tidy layout"
        title="The AI suggests a better layout: spacing, alignment and order only"
        className={tool}
      >
        {tools.tidying ? <Loader2 size={13} className="animate-spin" /> : <WandSparkles size={13} />} <span className="hidden @4xl:inline">Tidy layout</span>
      </button>
    </div>
  );
}
