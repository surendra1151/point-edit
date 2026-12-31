import type { CSSProperties } from "react";
import { INK_TAG, inkBox } from "./ink";
import { POINT_EDIT } from "../config";
import { useTrackedRects } from "./useTrackedRects";

type Variant = "hover" | "selected" | "instance" | "thinking";

const LOOK: Record<Variant, { box: CSSProperties; more?: string }> = {
  hover: { box: inkBox(1), more: "bg-neutral-500/10" },
  selected: { box: inkBox(2) },
  instance: { box: inkBox(1, "dashed") },
  thinking: { box: inkBox(2), more: "bg-neutral-500/25 animate-pulse" },
};

type Props = {
  elements: Element[];
  variant: Variant;
  /** Label for the first element only. */
  label?: string;
};

/** Outline boxes drawn over page elements. Never intercepts the pointer. Pass a memoised `elements` array. */
export default function Highlighter({ elements, variant, label }: Props) {
  const boxes = useTrackedRects(elements);

  return (
    <>
      {boxes.map((b, i) => {
        // Keep the label on screen: above the box if there is room, else inside it.
        const labelAbove = b.y > 22;
        return (
          <div
            key={i}
            className={`fixed pointer-events-none rounded-[3px] ${LOOK[variant].more ?? ""}`}
            style={{ ...LOOK[variant].box, left: b.x, top: b.y, width: b.w, height: b.h, zIndex: POINT_EDIT.zIndex }}
          >
            {i === 0 && label && (
              <span
                className={`absolute whitespace-nowrap rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-4 ${INK_TAG}`}
                style={{
                  ...(labelAbove ? { bottom: "100%", marginBottom: 2 } : { top: 2 }),
                  // Near the right edge it grows to the left.
                  ...(b.x > window.innerWidth * 0.6 ? { right: -1 } : { left: -1 }),
                }}
              >
                {label}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}
