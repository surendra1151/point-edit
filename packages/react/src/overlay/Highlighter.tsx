import { POINT_EDIT } from "../config";
import { useTrackedRects } from "./useTrackedRects";

type Variant = "hover" | "selected" | "instance" | "thinking";

const STYLES: Record<Variant, string> = {
  hover: "border-sky-400 bg-sky-400/10",
  selected: "border-amber-400 bg-amber-400/10 border-2",
  instance: "border-fuchsia-400 border-dashed bg-fuchsia-400/5",
  thinking: "border-amber-300 border-2 bg-amber-300/25 animate-pulse",
};

const LABEL_STYLES: Record<Variant, string> = {
  hover: "bg-sky-500 text-white",
  selected: "bg-amber-400 text-black",
  instance: "bg-fuchsia-500 text-white",
  thinking: "bg-amber-300 text-black",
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
            className={`fixed pointer-events-none border rounded-[3px] ${STYLES[variant]}`}
            style={{ left: b.x, top: b.y, width: b.w, height: b.h, zIndex: POINT_EDIT.zIndex }}
          >
            {i === 0 && label && (
              <span
                className={`absolute whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[11px] leading-4 shadow ${LABEL_STYLES[variant]}`}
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
