import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import { isTyping } from "../inspect/events";

/**
 * Zooming and moving around a full-size preview. It starts fitted and stays
 * fitted until you zoom. The wheel (or a pinch) zooms at the pointer; drag to
 * move. While parts are being moved (Move is on), drag the empty area, or
 * anything with Space or the middle button.
 */

export type Size = { width: number; height: number };
/** The content's scale and its top left corner in the frame. */
export type View = { scale: number; x: number; y: number };

const MAX = 8;
const MIN = 0.1;
/** At least this much of the content stays in the frame. */
const KEEP = 48;

/** Everything in view, centred (or at the top), never enlarged. */
export function fitView(content: Size, frame: Size, pad: number, top = false): View {
  const { width, height } = content;
  const scale = Math.min(
    1,
    Math.max(1, frame.width - pad * 2) / Math.max(1, width),
    Math.max(1, frame.height - pad * 2) / Math.max(1, height),
  );
  return { scale, x: (frame.width - width * scale) / 2, y: top ? pad : (frame.height - height * scale) / 2 };
}

/** Keeps the content from being dragged or zoomed out of the frame. */
export function keepInFrame(view: View, content: Size, frame: Size): View {
  const within = (at: number, size: number, room: number) => {
    const keep = Math.min(KEEP, size);
    return Math.min(room - keep, Math.max(keep - size, at));
  };
  return {
    scale: view.scale,
    x: within(view.x, content.width * view.scale, frame.width),
    y: within(view.y, content.height * view.scale, frame.height),
  };
}

/** Zooms by `factor`; the point under (x, y) stays there. */
export function zoomAt(view: View, factor: number, x: number, y: number, fit: number): View {
  const scale = Math.min(MAX, Math.max(Math.min(MIN, fit), view.scale * factor));
  const by = scale / view.scale;
  return { scale, x: x - (x - view.x) * by, y: y - (y - view.y) * by };
}

/** How much one wheel event zooms: a mouse notch about a fifth, a trackpad smoothly, a pinch (sent with Ctrl) faster. */
export function wheelFactor(e: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">): number {
  const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 100 : 1);
  return Math.min(1.5, Math.max(1 / 1.5, Math.exp(-px * (e.ctrlKey && Math.abs(px) < 50 ? 0.01 : 0.002))));
}

/** A long page fitted whole is too small to work on: as wide as the frame instead, from the top. Null when it fits well. */
export function readableView(content: Size, frame: Size, pad: number): View | null {
  const whole = fitView(content, frame, pad);
  const wide = fitView({ ...content, height: 1 }, frame, pad);
  return whole.scale < 0.5 && wide.scale > whole.scale * 1.5 ? { ...wide, y: pad } : null;
}

type Options = {
  content: Size;
  frame: Size;
  pad: number;
  /** Fit against the top instead of the middle. */
  top?: boolean;
  /** Start a long one readable, instead of all of it. */
  long?: boolean;
  /** A new one starts fitted again. */
  id: unknown;
  /** The content is being used, not edited: the wheel moves around, and zooms only with Ctrl/Cmd. */
  using?: boolean;
};

export function useZoom({ content, frame, pad, top, long, id, using }: Options) {
  const fitted = useMemo(
    () => fitView(content, frame, pad, top),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [content.width, content.height, frame.width, frame.height, pad, top],
  );
  const start = (long && readableView(content, frame, pad)) || fitted;
  const [own, setOwn] = useState<View | null>(null);
  useLayoutEffect(() => setOwn(null), [id]);
  const view = own ? keepInFrame(own, content, frame) : start;

  const now = useRef({ fitted, start, content, frame, using });
  now.current = { fitted, start, content, frame, using };
  const change = useCallback((next: (v: View) => View) => {
    setOwn((v) => {
      const { start, content, frame } = now.current;
      return keepInFrame(next(v ? keepInFrame(v, content, frame) : start), content, frame);
    });
  }, []);
  const by = useCallback(
    (factor: number, at?: { x: number; y: number }) =>
      change((v) => {
        const { frame, fitted } = now.current;
        return zoomAt(v, factor, at?.x ?? frame.width / 2, at?.y ?? frame.height / 2, fitted.scale);
      }),
    [change],
  );
  const fit = useCallback(() => setOwn(now.current.start === now.current.fitted ? null : now.current.fitted), []);
  const pan = useCallback((dx: number, dy: number) => change((v) => ({ ...v, x: v.x + dx, y: v.y + dy })), [change]);

  const body = useRef<HTMLDivElement | null>(null);
  const over = useRef(false);
  // Not passive, so neither the page nor the board behind moves.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const zooming = e.ctrlKey || e.metaKey || (!now.current.using && !e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX));
      if (!zooming) return change((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      const r = el.getBoundingClientRect();
      by(wheelFactor(e), { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [by, change]);

  const [space, setSpace] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " && e.type === "keyup") return setSpace(false);
      if (e.type !== "keydown" || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " " && over.current && !now.current.using) {
        // Not a press of whichever button was clicked last.
        e.preventDefault();
        setSpace(true);
      } else if (e.key === "=" || e.key === "+") by(1.25);
      else if (e.key === "-") by(0.8);
      else if (e.key === "0" || (e.shiftKey && e.code === "Digit1")) fit();
    };
    const release = () => setSpace(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("blur", release);
    };
  }, [by, fit]);

  const grab = useRef<{ x: number; y: number } | null>(null);
  const [moving, setMoving] = useState(false);
  const letGo = () => {
    grab.current = null;
    setMoving(false);
  };
  return {
    ...view,
    fitted: view === fitted || (own !== null && own.scale === fitted.scale && own.x === fitted.x && own.y === fitted.y),
    by,
    fit,
    pan,
    /** Spread on the frame around the content. Capturing, so Space + drag never picks up a part. */
    frameProps: {
      ref: body,
      onPointerEnter: () => void (over.current = true),
      onPointerLeave: () => void (over.current = false),
      onPointerDownCapture: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!(e.button === 1 || (e.button === 0 && (space || e.target === e.currentTarget)))) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        grab.current = { x: e.clientX, y: e.clientY };
        setMoving(true);
      },
      onPointerMoveCapture: (e: React.PointerEvent<HTMLDivElement>) => {
        const from = grab.current;
        if (!from) return;
        e.stopPropagation();
        const dx = e.clientX - from.x;
        const dy = e.clientY - from.y;
        grab.current = { x: e.clientX, y: e.clientY };
        pan(dx, dy);
      },
      onPointerUpCapture: (e: React.PointerEvent<HTMLDivElement>) => {
        if (!grab.current) return;
        e.stopPropagation();
        letGo();
      },
      onPointerCancel: letGo,
    },
    /** Says what a press would do now; parts keep their own cursor otherwise. */
    cursor: moving ? "cursor-grabbing" : space ? "cursor-grab" : "",
  };
}

/** How close to the frame's edge a drag starts moving the view, and the most it moves each frame. */
const EDGE = 44;
const FASTEST = 16;

/** While something is dragged near the frame's edge, the view moves on that way, as long as there's more to see. */
export function useEdgePan(zoom: ReturnType<typeof useZoom>, content: Size, at: { x: number; y: number } | null | undefined, onPan?: (dx: number, dy: number) => void) {
  const now = useRef({ zoom, content, at, onPan });
  now.current = { zoom, content, at, onPan };
  const active = Boolean(at);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const { zoom, content, at, onPan } = now.current;
      const r = zoom.frameProps.ref.current?.getBoundingClientRect();
      if (!r || !at || at.x < r.left || at.x > r.right || at.y < r.top || at.y > r.bottom) return;
      const speed = (gap: number, more: number) => (gap < EDGE && more > 0 ? Math.min(more, Math.ceil(((EDGE - gap) / EDGE) * FASTEST)) : 0);
      const room = 8;
      const along = (from: number, to: number, start: number, size: number) =>
        speed(from, room - start) - speed(to, start + size + room - (from + to));
      const dx = along(at.x - r.left, r.right - at.x, zoom.x, content.width * zoom.scale);
      const dy = along(at.y - r.top, r.bottom - at.y, zoom.y, content.height * zoom.scale);
      if (!dx && !dy) return;
      zoom.pan(dx, dy);
      onPan?.(dx, dy);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active]);
}

const button = "rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-35";

/** − 85% + and Fit, in the corner of the preview. */
export function ZoomControls({ zoom }: { zoom: ReturnType<typeof useZoom> }) {
  return (
    <div
      role="group"
      aria-label="Zoom the preview"
      className="absolute bottom-2 right-2 z-10 flex items-center rounded-md border border-white/15 bg-neutral-950/90 text-xs text-white shadow-lg"
      onPointerDownCapture={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label="Zoom the preview out"
        title="Zoom out (−)"
        onClick={() => zoom.by(0.8)}
        className={button}
      >
        <Minus size={13} />
      </button>
      <button
        type="button"
        aria-label={`Preview zoom ${Math.round(zoom.scale * 100)}%, show at actual size`}
        title="Actual size"
        onClick={() => zoom.by(1 / zoom.scale)}
        className="w-11 rounded py-1 text-center font-mono text-[11px] text-white/80 hover:bg-white/10"
      >
        {Math.round(zoom.scale * 100)}%
      </button>
      <button type="button" aria-label="Zoom the preview in" title="Zoom in (+)" onClick={() => zoom.by(1.25)} className={button}>
        <Plus size={13} />
      </button>
      <button
        type="button"
        aria-label="Fit the preview"
        title="Fit (0)"
        disabled={zoom.fitted}
        onClick={zoom.fit}
        className={button}
      >
        <Maximize size={13} />
      </button>
    </div>
  );
}
