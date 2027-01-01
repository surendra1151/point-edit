import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { editorWidth } from "../editing";
import { readSaved, save } from "../../inspect/storage";
import { OPEN, RAIL } from "./LeftPanel";

/**
 * How wide the three parts of the workspace are. Together they always fill
 * the window: what one gains, the others give, down to what they need.
 */

export type Part = "left" | "center" | "right";
/** What's on the right: the usual panel, or the code editor, which has a width of its own. */
export type Right = "panel" | "code" | null;
export type Sizes = { left?: number; panel?: number; code?: number; wide?: Part; /** The side sized last: the other one gives first. */ held?: "left" | "right" };

const KEY = "pe:panels";
const RIGHT = 360;
export const LEAST = { left: 280, center: 360, panel: 320, code: 360 };
/** Around the three of them, and beside the right one. */
const EDGES = 48;
const GAP = 16;

const between = (least: number, n: number, most: number) => Math.round(Math.max(least, Math.min(n, most)));

export function widthsOf(sizes: Sizes, win: number, leftOpen: boolean, right: Right, editor = RIGHT): { left: number; right: number; wide?: Part } {
  // Nothing to widen when it isn't there.
  const wide = (sizes.wide === "left" && !leftOpen) || (sizes.wide === "right" && !right) ? undefined : sizes.wide;
  const least = { left: leftOpen ? LEAST.left : RAIL, right: right ? LEAST[right] : 0 };
  const usual = { left: leftOpen ? (sizes.left ?? OPEN) : RAIL, right: right ? (sizes[right] ?? (right === "code" ? editor : RIGHT)) : 0 };
  const room = win - EDGES - (right ? GAP : 0) - LEAST.center;
  const first = wide === "left" || wide === "right" ? wide : (sizes.held ?? "right");
  const other = first === "left" ? "right" : "left";
  const want = (side: "left" | "right") => (!wide ? usual[side] : wide === side ? win / 2 : least[side]);
  const out = { left: 0, right: 0 };
  out[first] = first === "left" && !leftOpen ? RAIL : first === "right" && !right ? 0 : between(least[first], want(first), room - least[other]);
  out[other] = other === "left" && !leftOpen ? RAIL : other === "right" && !right ? 0 : between(least[other], want(other), room - out[first]);
  return { ...out, wide };
}

function savedSizes(): Sizes {
  try {
    const saved = JSON.parse(readSaved(KEY) ?? "{}") as Sizes;
    const number = (n: unknown) => (typeof n === "number" && n > 0 ? n : undefined);
    return {
      left: number(saved.left),
      panel: number(saved.panel),
      code: number(saved.code),
      wide: (["left", "center", "right"] as const).find((p) => p === saved.wide),
      held: (["left", "right"] as const).find((p) => p === saved.held),
    };
  } catch {
    return {};
  }
}

type Panels = ReturnType<typeof usePanels>;
export const PanelsContext = createContext<Panels | null>(null);

/** `right` is what's open there, `shown` what the page view keeps free for it. */
export function usePanels(leftOpen: boolean, right: Right, host: HTMLElement | null) {
  const [sizes, setSizes] = useState(savedSizes);
  const [win, setWin] = useState(window.innerWidth);
  useLayoutEffect(() => {
    const resized = () => setWin(window.innerWidth);
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  const now = widthsOf(sizes, win, leftOpen, right, editorWidth());
  // The panel on the right is drawn apart from the canvas.
  useLayoutEffect(() => {
    const root = host?.getRootNode();
    const outer = root instanceof ShadowRoot ? (root.host as HTMLElement) : null;
    if (!outer || !right) return;
    outer.style.setProperty("--pe-right", `${now.right}px`);
    return () => void outer.style.removeProperty("--pe-right");
  }, [host, right, now.right]);
  const change = (next: Sizes, keep = true) => {
    setSizes(next);
    if (keep) save(KEY, JSON.stringify(next));
  };
  return {
    ...now,
    leftOpen,
    rightOpen: Boolean(right),
    /** Widens one and narrows the other two; again, and all are as they were. */
    widen: (part: Part) => change({ ...sizes, wide: now.wide === part ? undefined : part }),
    /** One side to this width, from the widths they show at now. */
    resize: (side: "left" | "right", to: number, keep: boolean) => {
      const next = { ...sizes, wide: undefined, held: side };
      if (leftOpen) next.left = now.left;
      if (right) next[right] = now.right;
      next[side === "left" ? "left" : right!] = to;
      const fits = widthsOf(next, win, leftOpen, right);
      next[side === "left" ? "left" : right!] = fits[side];
      change(next, keep);
    },
    settle: () => save(KEY, JSON.stringify(sizes)),
    reset: () => change({}),
  };
}

const NAME = { left: "left panel", center: "page", right: "right panel" };

/** In a panel's title: gives it the room of the other two, and gives it back. */
export function Widen({ part }: { part: Part }) {
  const panels = useContext(PanelsContext);
  if (!panels || (part === "center" && !panels.leftOpen && !panels.rightOpen)) return null;
  const on = panels.wide === part;
  const Icon = on ? Minimize2 : Maximize2;
  return (
    <button
      type="button"
      aria-label={`Maximize the ${NAME[part]}`}
      aria-pressed={on}
      title={on ? "Back to the usual sizes" : `Maximize the ${NAME[part]} (the other two get narrower)`}
      onClick={() => panels.widen(part)}
      className={`shrink-0 rounded-md p-1.5 hover:bg-white/10 hover:text-white ${on ? "bg-white/15 text-white" : "text-white/55"}`}
    >
      <Icon size={13} />
    </button>
  );
}

/** Between two of them, to drag. Twice clicked, all three are their usual size. */
export function Divider({ side, x, top, height }: { side: "left" | "right"; x: number; top: number; height: number }) {
  const panels = useContext(PanelsContext);
  const from = useRef<{ x: number; width: number } | null>(null);
  const way = side === "left" ? 1 : -1;
  if (!panels) return null;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize the ${NAME[side]}`}
      aria-valuenow={panels[side]}
      aria-valuemin={side === "left" ? LEAST.left : LEAST.panel}
      aria-valuemax={Math.round(window.innerWidth / 2)}
      tabIndex={0}
      title="Drag to resize. Double-click for the usual sizes"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, width: panels[side] };
      }}
      onPointerMove={(e) => from.current && e.clientX !== from.current.x && panels.resize(side, from.current.width + (e.clientX - from.current.x) * way, false)}
      onLostPointerCapture={() => {
        if (from.current) panels.settle();
        from.current = null;
      }}
      onDoubleClick={panels.reset}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -24, ArrowRight: 24 }[e.key];
        if (!by) return;
        e.preventDefault();
        e.stopPropagation();
        panels.resize(side, panels[side] + by * way, true);
      }}
      className="group absolute z-[2] flex w-3 cursor-col-resize touch-none items-center justify-center outline-none"
      style={{ left: x - 6, top, height }}
    >
      <span className="h-12 w-1 rounded-full bg-white/25 transition-all group-hover:h-20 group-hover:bg-white group-focus-visible:h-20 group-focus-visible:bg-white group-active:h-full group-active:bg-white" />
    </div>
  );
}
