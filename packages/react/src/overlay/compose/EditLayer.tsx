import { INK_TAG, inkBox } from "../ink";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { layoutSize, taggedAt, type Rect } from "./elements";
import { edgesOf, resizeTo, type For, type Resize } from "./resize";

/** Edits drawn over a full-size preview: edges to drag, and text to type over. */

type HandlesProps = { el: Element; box: Rect; scale: number; sizing: For; onResize: (el: Element, size: Resize) => void };

/** The selected part's edges. Dragging shows the size it will get; letting go writes it. */
export function ResizeHandles({ el, box, scale, sizing, onResize }: HandlesProps) {
  const [drag, setDrag] = useState<{ x: boolean; y: boolean; sx: number; sy: number; size: Resize | null } | null>(null);
  const edges = edgesOf(el);
  const sign = { x: edges.x === "left" ? -1 : 1, y: edges.y === "top" ? -1 : 1 };
  const measure = (d: NonNullable<typeof drag>, e: React.PointerEvent): Resize | null => {
    const dx = (e.clientX - d.sx) * sign.x;
    const dy = (e.clientY - d.sy) * sign.y;
    if (!d.size && Math.hypot(d.x ? dx : 0, d.y ? dy : 0) < 3) return null;
    const now = layoutSize(el);
    return resizeTo(el, { w: d.x ? now.w + dx / scale : undefined, h: d.y ? now.h + dy / scale : undefined }, sizing);
  };
  const handle = (x: boolean, y: boolean, name: string, cursor: string, style: React.CSSProperties) => (
    <div
      data-resize={name}
      title={`Drag to change the ${name}`}
      className={`pointer-events-auto absolute ${cursor}`}
      style={style}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x, y, sx: e.clientX, sy: e.clientY, size: null });
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        if (drag) setDrag({ ...drag, size: measure(drag, e) });
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const size = drag && measure(drag, e);
        setDrag(null);
        if (size) onResize(el, size);
      }}
      onPointerCancel={() => setDrag(null)}
      // A double-click goes on to the preview: on a small part, a handle that came with the first click is under the second.
    />
  );
  const width = drag?.size?.w !== undefined ? drag.size.w * scale : box.width;
  const height = drag?.size?.h !== undefined ? drag.size.h * scale : box.height;
  const left = box.left + (sign.x < 0 ? box.width - width : 0);
  const top = box.top + (sign.y < 0 ? box.height - height : 0);
  // Mostly outside, and more so on a small part, so there's room left to click it.
  const outside = (length: number) => Math.min(3, length / 6) - 8;
  const atX = { [sign.x < 0 ? "left" : "right"]: outside(width) };
  const atY = { [sign.y < 0 ? "top" : "bottom"]: outside(height) };
  return (
    <div
      className="pointer-events-none absolute"
      style={{ left, top, width, height, ...(drag?.size && inkBox(2)) }}
    >
      {handle(true, false, "width", "cursor-ew-resize", { ...atX, top: 0, bottom: 0, width: 8 })}
      {edges.y && handle(false, true, "height", "cursor-ns-resize", { ...atY, left: 0, right: 0, height: 8 })}
      {edges.y &&
        handle(
          true,
          true,
          "size",
          `${sign.x === sign.y ? "cursor-nwse-resize" : "cursor-nesw-resize"} rounded-full border-2 border-neutral-950 bg-white ring-1 ring-white`,
          {
            ...atX,
            ...atY,
            width: 9,
            height: 9,
          },
        )}
      {drag?.size && (
        <span className={`absolute -bottom-6 right-0 whitespace-nowrap rounded-md ${INK_TAG} px-1.5 py-0.5 font-mono text-[10px]`}>
          {drag.size.label}
        </span>
      )}
    </div>
  );
}

/** Words to change: the part that has them, how they show, and where. */
export type Words = { el: Element; look: Element; from: string; rect: () => DOMRect; node?: Text };

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** The run of text in `part` nearest to a point, with `toScreen` placing the page's boxes in the preview. */
export function wordsAt(part: Element, x: number, y: number, toScreen: (r: DOMRect) => Rect): Words | null {
  const placeholder = part.getAttribute("placeholder");
  if (placeholder && /^(?:INPUT|TEXTAREA)$/.test(part.tagName))
    return { el: part, look: part, from: placeholder, rect: () => part.getBoundingClientRect() };
  const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  let best: Text | null = null;
  let distance = Infinity;
  const rangeOf = (n: Text) => {
    const range = document.createRange();
    range.selectNodeContents(n);
    return range;
  };
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (!n.data.trim()) continue;
    for (const line of rangeOf(n).getClientRects()) {
      const r = toScreen(line);
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.left - r.width), Math.max(r.top - y, 0, y - r.top - r.height));
      if (d < distance) {
        best = n;
        distance = d;
      }
    }
  }
  const look = best?.parentElement;
  const el = look && taggedAt(look);
  if (!best || !look || !el) return null;
  const node = best;
  return { el, look, from: squash(node.data), rect: () => rangeOf(node).getBoundingClientRect(), node };
}

/** Opens a new element's words for typing, once it's drawn. */
export function useFresh(fresh: Element | null | undefined, root: Element | null, open: (words: Words) => void, done?: () => void) {
  useEffect(() => {
    if (!fresh || !root?.contains(fresh)) return;
    const box = fresh.getBoundingClientRect();
    const words = wordsAt(fresh, box.left, box.top, (r) => r);
    if (!words) return;
    done?.();
    open(words);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh, root]);
}

type TextProps = {
  words: Words;
  /** Its box in the preview, from the preview's top left. */
  place: (r: DOMRect) => Rect;
  scale: number;
  background: string;
  onDone: (text: string | null) => void;
};

/** A field right over the words, in their own type. Enter or a click elsewhere saves, Escape doesn't. */
export function TextEdit({ words, place, scale, background, onDone }: TextProps) {
  const field = useRef<HTMLTextAreaElement | null>(null);
  const [value, setValue] = useState(words.from);
  const done = useRef(false);
  const [first] = useState(words.rect);
  const now = words.look.isConnected ? words.rect() : first;
  const box = place(now.width ? now : first);
  const style = getComputedStyle(words.look);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    const text = squash(value);
    onDone(save && text !== words.from ? text : null);
  };
  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  useLayoutEffect(() => {
    const f = field.current;
    if (!f) return;
    f.style.height = "0px";
    f.style.height = `${f.scrollHeight}px`;
  }, [value, box.width, scale]);
  let behind = background;
  for (let e: Element | null = words.look; e; e = e.parentElement) {
    const color = getComputedStyle(e).backgroundColor;
    if (color && !/^(?:transparent|rgba\(.*,\s*0\))$/.test(color)) {
      behind = color;
      break;
    }
  }
  const size = parseFloat(style.fontSize) * scale;
  return (
    <textarea
      ref={field}
      aria-label="Text"
      value={value}
      rows={1}
      spellCheck
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && squash(value) === words.from) {
          // Nothing typed to take back: it's the change before this one that's meant.
          e.preventDefault();
          e.stopPropagation();
          finish(false);
          document.body.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true }));
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className="absolute z-10 cursor-text select-text resize-none overflow-hidden rounded-sm p-0 outline outline-2 outline-offset-2 outline-neutral-950 ring-4 ring-white"
      style={{
        left: box.left,
        top: box.top,
        width: Math.max(box.width + size * 2, size * 6),
        background: behind,
        color: style.color,
        fontFamily: style.fontFamily,
        fontSize: size,
        fontWeight: style.fontWeight,
        fontStyle: style.fontStyle,
        textTransform: style.textTransform as React.CSSProperties["textTransform"],
        letterSpacing: style.letterSpacing === "normal" ? undefined : parseFloat(style.letterSpacing) * scale,
        lineHeight: style.lineHeight === "normal" ? undefined : `${parseFloat(style.lineHeight) * scale}px`,
      }}
    />
  );
}
