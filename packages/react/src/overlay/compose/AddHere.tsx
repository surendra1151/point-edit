import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import type { DropResolver } from "../FocusView";
import { INK } from "../ink";
import type { Rect } from "./elements";
import type { PartDrop } from "./parts";

/** How near to the line between two parts the pointer has to be, on the screen. Less beside a small part, which is itself pointed at. */
const REACH = 9;
const SIZE = 22;

type Here = { drop: PartDrop; x: number; y: number };

/** The place between two parts the pointer is near, for a "+" there. */
export function gapNear(drop: ReturnType<DropResolver>, x: number, y: number, scale = 1): Here | null {
  if (!drop || drop.refused || drop.free || drop.loose || drop.aside) return null;
  const { left, top, width, height } = drop.line;
  if (width && height) return null;
  const near = Math.hypot(Math.max(left - x, 0, x - left - width), Math.max(top - y, 0, y - top - height));
  const beside = drop.anchor.getBoundingClientRect();
  const room = (width ? beside.height : beside.width) * scale;
  if (near > (room ? Math.min(REACH, Math.max(3, room / 5)) : REACH) || Math.max(width, height) < 8) return null;
  const on = (at: number, start: number, length: number) => (length > SIZE ? Math.min(start + length - SIZE / 2, Math.max(start + SIZE / 2, at)) : start + length / 2);
  return { drop, x: on(x, left, width), y: on(y, top, height) };
}

export function useAddHere(resolve: DropResolver, onAdd: ((drop: PartDrop, at: { x: number; y: number }) => void) | undefined, quiet: boolean, version: unknown, scale: number) {
  const [here, setHere] = useState<Here | null>(null);
  // The page changed: what was between those two parts may not be now.
  useEffect(() => setHere(null), [version]);
  return {
    here: quiet ? null : here,
    onAdd,
    move: (x: number, y: number) => {
      if (!onAdd || quiet) return setHere(null);
      const next = gapNear(resolve(x, y, {}), x, y, scale);
      // It stays where it came up, for the pointer to reach it.
      setHere((now) => (now && next && now.drop.anchor === next.drop.anchor && now.drop.position === next.drop.position ? now : next));
    },
    leave: () => setHere(null),
  };
}

const plus = "absolute flex items-center justify-center rounded-full border border-white bg-neutral-950 text-white shadow-lg hover:scale-110";
/** Presses go to the button, not to the page under it. */
const own = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() };

type MarksProps = {
  add: ReturnType<typeof useAddHere>;
  /** Boxes with nothing in them, in this view, and what putting something in one is. */
  empties: { box: Rect; drop: () => PartDrop }[];
  /** This view's corner on the screen. */
  origin: Rect | DOMRect;
};

/** The "+" between two parts, and one in every empty box. */
export function AddMarks({ add: { here, onAdd }, empties, origin }: MarksProps) {
  if (!onAdd) return null;
  const line = here?.drop.line;
  return (
    <>
      {empties.map(({ box, drop }, i) => (
        <button
          key={i}
          type="button"
          {...own}
          aria-label="Add something in this empty box"
          title="Add something here"
          onClick={(e) => onAdd(drop(), { x: e.clientX + 14, y: e.clientY - 20 })}
          className={plus}
          style={{ left: box.left + box.width / 2 - SIZE / 2, top: box.top + box.height / 2 - SIZE / 2, width: SIZE, height: SIZE }}
        >
          <Plus size={13} />
        </button>
      ))}
      {here && line && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute"
            style={{ left: line.left - origin.left - (line.width ? 0 : 1), top: line.top - origin.top - (line.height ? 0 : 1), width: line.width || 2, height: line.height || 2, background: INK, boxShadow: "0 0 0 1px #fff" }}
          />
          <button
            type="button"
            {...own}
            aria-label="Add something here"
            title="Add something here"
            onClick={(e) => onAdd(here.drop, { x: e.clientX + 14, y: e.clientY - 20 })}
            className={plus}
            style={{ left: here.x - origin.left - SIZE / 2, top: here.y - origin.top - SIZE / 2, width: SIZE, height: SIZE }}
          >
            <Plus size={13} />
          </button>
        </>
      )}
    </>
  );
}
