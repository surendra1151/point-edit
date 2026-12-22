import { useEffect, useState } from "react";
import { cancelFrame, frame as nextFrame } from "../inspect/freeze";

export type Box = { x: number; y: number; w: number; h: number };

const same = (a: Box[], b: Box[]) =>
  a.length === b.length &&
  a.every((r, i) => r.x === b[i].x && r.y === b[i].y && r.w === b[i].w && r.h === b[i].h);

/**
 * Viewport boxes for the given elements, re-measured every animation frame so
 * outlines follow scrolling, resizing and framer-motion animations. State only
 * updates when a box actually moves.
 */
export function useTrackedRects(elements: Element[]): Box[] {
  const [boxes, setBoxes] = useState<Box[]>([]);

  useEffect(() => {
    let frame = 0;
    // Not [] to start with: an empty list still has to clear the boxes of the list before it.
    let last: Box[] | null = null;
    const measure = () => {
      const next = elements
        .filter((el) => el.isConnected)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
        });
      if (!last || !same(next, last)) {
        last = next;
        setBoxes((shown) => (same(shown, next) ? shown : next));
      }
      frame = nextFrame(measure);
    };
    measure();
    return () => cancelFrame(frame);
  }, [elements]);

  return boxes;
}
