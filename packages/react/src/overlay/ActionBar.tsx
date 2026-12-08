import { useMemo } from "react";
import { ArrowUp, Code2, Sparkles, Stethoscope } from "lucide-react";
import { POINT_EDIT } from "../config";
import { useTrackedRects } from "./useTrackedRects";

type Props = {
  element: Element;
  /** e.g. `ProjectCard · 2 of 6 · ProjectGrid.tsx:19` */
  label: string;
  canOpen: boolean;
  canGoUp: boolean;
  onAskAI: () => void;
  onDiagnose: () => void;
  onOpen: () => void;
  onParent: () => void;
  /** Keep clear of the side panels: the bar stays between these x positions when it can. */
  minLeft: number;
  maxRight: number;
};

const BAR_HEIGHT = 52;
const BAR_WIDTH = 330;

/**
 * The floating bar next to the selection: the quickest way to act on it.
 * Sits above the element, below it when there is no room, or inside its top
 * edge for elements that fill the screen.
 */
export default function ActionBar({ element, label, canOpen, canGoUp, onAskAI, onDiagnose, onOpen, onParent, minLeft, maxRight }: Props) {
  const elements = useMemo(() => [element], [element]);
  const box = useTrackedRects(elements)[0];
  if (!box) return null;

  const roomAbove = box.y > BAR_HEIGHT + 8;
  const roomBelow = window.innerHeight - (box.y + box.h) > BAR_HEIGHT + 8;
  const placement = roomAbove ? "above" : roomBelow ? "below" : "inside";
  const top =
    placement === "above" ? box.y - BAR_HEIGHT : placement === "below" ? box.y + box.h + 4 : Math.max(box.y, 8) + 4;
  // When the gap between the panels is too narrow, the left edge wins.
  const left = Math.max(minLeft, Math.min(box.x, maxRight - BAR_WIDTH));
  // No room between the panels: tuck under them rather than cover what they show.
  const fits = maxRight - minLeft >= BAR_WIDTH;

  const buttons = (
    <div role="toolbar" aria-label="Actions for the selected element" className="flex w-max items-center gap-0.5 rounded-lg border border-white/15 bg-neutral-950/95 p-1 text-xs text-white shadow-2xl backdrop-blur">
      <button
        type="button"
        onClick={onAskAI}
        className="inline-flex items-center gap-1 rounded-md bg-amber-400 px-2 py-1 font-semibold text-black hover:bg-amber-300"
      >
        <Sparkles size={13} /> Ask AI
      </button>
      <button type="button" onClick={onDiagnose} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-white/80 hover:bg-white/10 hover:text-white">
        <Stethoscope size={13} /> Diagnose
      </button>
      <button
        type="button"
        onClick={onOpen}
        disabled={!canOpen}
        title={canOpen ? undefined : "No source location for this element"}
        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
      >
        <Code2 size={13} /> Open
      </button>
      <button
        type="button"
        onClick={onParent}
        disabled={!canGoUp}
        aria-label="Select parent"
        title="Select parent (↑)"
        className="rounded-md p-1 text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-40"
      >
        <ArrowUp size={13} />
      </button>
    </div>
  );

  const tag = (
    <span className="w-max max-w-[min(420px,calc(100vw-16px))] truncate rounded bg-amber-400 px-1.5 py-0.5 font-mono text-[11px] leading-4 text-black shadow">
      {label}
    </span>
  );

  return (
    <div
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      className="fixed flex flex-col items-start gap-1"
      style={{ left, top, zIndex: POINT_EDIT.zIndex + (fits ? 2 : 0) }}
    >
      {/* The label always sits next to the element, the buttons on the far side. */}
      {placement === "below" ? (
        <>
          {tag}
          {buttons}
        </>
      ) : (
        <>
          {buttons}
          {tag}
        </>
      )}
    </div>
  );
}
