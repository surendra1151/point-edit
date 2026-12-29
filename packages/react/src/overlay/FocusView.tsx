import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MonitorPlay, X } from "lucide-react";
import type { MapNode } from "../inspect/pageMap";
import { drawSnapshot, type SnapshotResult } from "../inspect/snapshot";
import { boxesIn, hitTest, markersIn, type Box, type MarkerKind } from "../inspect/markers";
import { wholeOf } from "../inspect/notes";
import { describe } from "./describe";
import { useEdgePan, useZoom, ZoomControls } from "./zoom";
import type { Insertion } from "./compose/elements";
import { dropAt, type DropOptions } from "./compose/free";
import { InsertionMark } from "./compose/Palette";
import { Blocked, boxModel, BoxGuides, BoxNumbers, useFit, useKept, type DropCheck } from "./compose/guides";
import { ResizeHandles, TextEdit, wordsAt, type Words } from "./compose/EditLayer";
import { MOVE_IS_OFF, MoveChip, PartToolbar, usePartDrag, type PartDrop, type PartTools } from "./compose/parts";
import { emptyIn, unlocked } from "./compose/layers";
import { INERT } from "./inert";
import { isFramed, pageWindow } from "../inspect/page";

/** Where a palette drop at a screen point goes, with the element whose layout it's checked against. */
export type DropResolver = (x: number, y: number, options?: DropOptions) => (Insertion & { scope: Element }) | null;

/**
 * One screen of the canvas at its real size (scaled down if it doesn't fit,
 * until you zoom), over the board. Components are outlined in purple dashes and UI
 * elements in blue, each with a tag. Hover outlines the part under the
 * pointer; a click selects it, the same as clicking it on the live page. With
 * Move on, a drag moves it within the layout.
 */

export type Area = { left: number; top: number; width: number; height: number };

type Props = {
  node: MapNode;
  el: Element;
  selected: Element | null;
  version: number;
  background: string;
  area: Area;
  onSelectElement: (el: Element, add?: boolean) => void;
  onShowPage: () => void;
  onClose: () => void;
  /** An element or component from the palette is being dragged here. */
  dragging?: ({ x: number; y: number } & DropOptions) | null;
  registerDrop?: (resolve: DropResolver | null) => void;
  /** Where something was just dropped, until the page shows it. */
  landing?: Insertion | null;
  /** Moving parts and tidying the layout, when the dev server can change the code. */
  tools?: PartTools;
  onMove?: (el: Element, drop: PartDrop, more: Element[]) => void;
  /** Tells during a drag where things can go, and how they fit. */
  check?: DropCheck;
};

const HEADER = 44;
const PAD = 28;

const STYLE: Record<MarkerKind, { border: string; tag: string; name: string }> = {
  component: { border: "1.5px dashed #a855f7", tag: "bg-purple-500 text-white", name: "Components" },
  element: { border: "1px solid #38bdf8", tag: "bg-sky-500 text-white", name: "Elements" },
};

type OutlineProps = { box: Box; scale: number; border: string; tag?: string; tagClass?: string; inside?: boolean; kind?: string };

function Outline({ box, scale, border, tag, tagClass, inside, kind }: OutlineProps) {
  return (
    <div
      data-marker={kind}
      className="pointer-events-none absolute"
      style={{
        left: box.x * scale,
        top: box.y * scale,
        width: box.w * scale,
        height: box.h * scale,
        outline: border,
        outlineOffset: -1,
      }}
    >
      {tag && (
        <span
          className={`absolute left-0 whitespace-nowrap rounded-sm px-1 font-mono text-[10px] leading-[14px] ${tagClass}`}
          style={{ top: inside ? 0 : -15 }}
        >
          {tag}
        </span>
      )}
    </div>
  );
}

export default function FocusView(props: Props) {
  const {
    node,
    el,
    selected,
    version,
    background,
    area,
    onSelectElement,
    onShowPage,
    onClose,
    dragging,
    registerDrop,
    landing,
    tools,
    onMove,
    check,
  } = props;
  const screen = useRef<HTMLDivElement | null>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const [result, setResult] = useState<SnapshotResult>("ok");
  const [size, setSize] = useState({ w: 0, h: 0, scale: 1 });
  // Tags stay off until asked for: the preview shows the component as it looks.
  const [show, setShow] = useState<Record<MarkerKind, boolean>>({ component: false, element: false });
  const [hover, setHover] = useState<Element | null>(null);
  const bodyW = area.width - PAD * 2;
  const bodyH = area.height - HEADER - PAD * 2;

  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    setResult(drawSnapshot(node, el, bodyW, bodyH));
    const rect = el.getBoundingClientRect();
    setSize({
      w: rect.width,
      h: rect.height,
      scale: Math.min(1, bodyW / Math.max(1, rect.width), bodyH / Math.max(1, rect.height)),
    });
  }, [el, version, bodyW, bodyH]);

  // Boxes are measured on the live page, so they line up with the copy drawn from it.
  const markers = useMemo(() => markersIn(el), [el, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const boxes = useMemo(() => boxesIn(el), [el, version]); // eslint-disable-line react-hooks/exhaustive-deps
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const empties = useMemo(() => (tools ? emptyIn(el) : []), [el, version, Boolean(tools)]);
  const boxOf = (target: Element | null) => (target ? boxes.find((b) => b.el === target)?.box : undefined);

  const zoom = useZoom({
    content: { width: size.w, height: size.h },
    frame: { width: area.width - 2, height: area.height - HEADER - 2 },
    pad: PAD,
    long: true,
    id: el,
  });
  const { scale } = zoom;
  const frame = zoom.frameProps.ref;

  /** A box on the live page, where the preview shows it. */
  const onScreen = (r: DOMRect) => {
    const s = screen.current?.getBoundingClientRect();
    const origin = el.getBoundingClientRect();
    return {
      left: (s?.left ?? 0) + (r.left - origin.left) * scale,
      top: (s?.top ?? 0) + (r.top - origin.top) * scale,
      width: r.width * scale,
      height: r.height * scale,
    };
  };
  /** The same from the preview's own corner. */
  const inLayer = (r: DOMRect) => {
    const s = screen.current?.getBoundingClientRect();
    const at = onScreen(r);
    return { ...at, left: at.left - (s?.left ?? 0), top: at.top - (s?.top ?? 0) };
  };
  const [words, setWords] = useState<Words | null>(null);
  useEffect(() => setWords(null), [el]);

  // Palette drops: the live page's layout, mapped onto this picture of it.
  const resolve = useCallback<DropResolver>(
    (x, y, options) => {
      const s = screen.current?.getBoundingClientRect();
      // Zoomed in, it reaches past the frame, where other panels are.
      const f = frame.current?.getBoundingClientRect();
      const outside = (r: DOMRect) => x < r.left || y < r.top || x > r.right || y > r.bottom;
      if (!s || !f || outside(s) || outside(f) || !el.isConnected) return null;
      const origin = el.getBoundingClientRect();
      const rectOf = (t: Element) => {
        const r = t.getBoundingClientRect();
        return {
          left: s.left + (r.left - origin.left) * scale,
          top: s.top + (r.top - origin.top) * scale,
          width: r.width * scale,
          height: r.height * scale,
        };
      };
      const ins = dropAt(el, x, y, rectOf, options);
      return ins && { ...ins, scope: el };
    },
    [el, scale, frame],
  );
  useEffect(() => {
    registerDrop?.(resolve);
    return () => registerDrop?.(null);
  }, [resolve, registerDrop]);
  const hit = (x: number, y: number, among = boxes) => {
    const r = screen.current?.getBoundingClientRect();
    const at = r ? hitTest(among, (x - r.left) / scale, (y - r.top) / scale) : null;
    // A library's own piece means the component it's in, as on the live page.
    const whole = at && wholeOf(at);
    const found = unlocked(whole && el.contains(whole) ? whole : at);
    return found && el.contains(found) ? found : null;
  };
  /** What the code keeps out of where, for the parts being moved. */
  const kept = useRef(new Map<Element, string>());
  const parts = usePartDrag({
    id: node.key,
    root: () => el,
    selected,
    more: tools?.more,
    // Measured now: right after an edit, `boxes` still holds elements the page has replaced.
    hit: (x, y) => hit(x, y, boxesIn(el)),
    resolve: (x, y, options) => resolve(x, y, { ...options, barred: (holder) => kept.current.get(holder) }),
    onSelect: onSelectElement,
    onMove: tools && onMove,
    onPan: zoom.pan,
    onStill: () => tools?.say(MOVE_IS_OFF),
  });
  const insertion = dragging ? resolve(dragging.x, dragging.y, dragging) : parts.insertion;
  useKept(() => el, parts.parts, kept, check);
  const fit = useFit(insertion, parts.drag?.el ?? null, parts.count > 1, check);
  const model = insertion && !insertion.refused ? boxModel(insertion) : null;
  const pointer = dragging ?? parts.drag;
  const corner = screen.current?.getBoundingClientRect();
  useEdgePan(zoom, { width: size.w, height: size.h }, dragging ?? parts.drag, parts.shift);
  // Places are measured while rendering: once more when the view has moved.
  const [, redraw] = useState(0);
  useLayoutEffect(() => redraw((n) => n + 1), [zoom.scale, zoom.x, zoom.y]);
  const hoverBox = hover && hover !== selected ? boxOf(hover) : undefined;
  const selectedBox = boxOf(selected);
  const count = node.elements.length;

  return (
    <div className="absolute inset-0" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pointer-events-none absolute inset-0 bg-black/55" />
      <section
        aria-label={`${node.label}, full size`}
        className="absolute flex flex-col overflow-hidden rounded-xl border border-white/15 bg-neutral-900 shadow-2xl"
        style={{ left: area.left, top: area.top, width: area.width, height: area.height }}
      >
        <header className="@container flex shrink-0 items-center gap-2 border-b border-white/10 px-3 text-xs" style={{ height: HEADER }}>
          <span className="min-w-12 max-w-[220px] truncate font-mono text-sm font-semibold text-amber-200">{node.label}</span>
          {node.detail && <span className="min-w-0 truncate text-white/55">{node.detail}</span>}
          {count > 1 && (
            <span className="shrink-0 font-mono text-[11px] text-white/50">{`${node.elements.indexOf(el) + 1} of ${count}`}</span>
          )}
          {(isFramed() || tools?.sizing.only) && (
            <span
              title={tools?.sizing.only ? "Its width and height change on that size only. Everything else you change is made for every size" : "A change here is made for every screen size"}
              className="shrink-0 rounded bg-sky-400/15 px-1.5 py-0.5 text-[11px] text-sky-200">
              {pageWindow().innerWidth} px · {tools?.sizing.only ? `resizing changes ${tools.sizing.only.name} only` : "edits apply to all sizes"}
            </span>
          )}
          <span className="flex-1" />
          {tools && <PartToolbar tools={tools} move={parts.move} />}
          <div role="group" aria-label="Show outlines" className="flex items-center gap-1">
            {(["component", "element"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={show[kind]}
                aria-label={STYLE[kind].name}
                title={`Outline ${STYLE[kind].name.toLowerCase()}`}
                onClick={() => setShow((s) => ({ ...s, [kind]: !s[kind] }))}
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 ${show[kind] ? "bg-white/10 text-white" : "text-white/55 hover:text-white/70"}`}
              >
                <span className={`h-2 w-2 rounded-full ${kind === "component" ? "bg-purple-500" : "bg-sky-400"}`} />
                <span className="hidden @4xl:inline">{STYLE[kind].name}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onShowPage}
            aria-label="On the page"
            title="Show it on the page"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-white/10 px-2 py-1 font-semibold hover:bg-white/15"
          >
            <MonitorPlay size={12} /> <span className="hidden @4xl:inline">On the page</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close full size view"
            className="shrink-0 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X size={15} />
          </button>
        </header>
        <div
          {...zoom.frameProps}
          className={`relative flex flex-1 items-center justify-center overflow-hidden ${zoom.cursor}`}
          style={{ background }}
        >
          <div
            className="absolute"
            style={{ left: zoom.x, top: zoom.y, width: Math.ceil(size.w * scale), height: Math.ceil(size.h * scale) }}
          >
            {/* Drawn once, at the size that fits; zooming only scales the drawing. */}
            <div
              style={{
                width: Math.ceil(size.w * size.scale),
                transform: scale === size.scale ? undefined : `scale(${scale / size.scale})`,
                transformOrigin: "top left",
              }}
            >
              <div ref={host} aria-hidden="true" {...INERT} />
            </div>
            {result === "ok" && (
              <div
                role="application"
                aria-label={`Parts of ${node.label}: hover to outline, click to select, ${parts.move?.on ? "drag to move it, " : "drag to move around, "}double-click text to change it`}
                data-screen=""
                ref={screen}
                className={`absolute inset-0 select-none ${zoom.cursor || (parts.drag || parts.panning ? "cursor-grabbing" : parts.move?.on ? "cursor-grab" : "cursor-crosshair")}`}
                {...parts.handlers}
                onPointerMove={(e) => {
                  parts.handlers.onPointerMove(e);
                  const target = hit(e.clientX, e.clientY);
                  setHover((prev) => (prev === target ? prev : target));
                }}
                onPointerLeave={() => setHover(null)}
                onDoubleClick={(e) => {
                  if (!tools) return;
                  const part = hit(e.clientX, e.clientY, boxesIn(el));
                  const found = part && wordsAt(part, e.clientX, e.clientY, onScreen);
                  if (found) setWords(found);
                  else tools.say("There's no text there to change.");
                }}
              >
                {markers
                  .filter((m) => show[m.kind])
                  .map((m, i) => (
                    <Outline
                      key={i}
                      box={m.box}
                      scale={scale}
                      border={STYLE[m.kind].border}
                      tag={m.label}
                      tagClass={STYLE[m.kind].tag}
                      inside={m.kind === "element" || m.box.y * scale < 15}
                      kind={m.kind}
                    />
                  ))}
                {empties.map((e, i) => {
                  const box = boxOf(e);
                  return box && <Outline key={i} box={box} scale={scale} border="1px dashed #38bdf8" tag="Empty: drop something in" tagClass="bg-sky-500/80 text-white" inside kind="empty" />;
                })}
                {selectedBox && <Outline box={selectedBox} scale={scale} border="2px solid #fbbf24" />}
                {tools?.more.map((e, i) => {
                  const box = boxOf(e);
                  return box && <Outline key={i} box={box} scale={scale} border="2px solid #fbbf24" kind="also" />;
                })}
                {tools && !tools.locked && !tools.more.length && selected && selectedBox && !parts.drag && !words && (
                  <ResizeHandles
                    el={selected}
                    box={{
                      left: selectedBox.x * scale,
                      top: selectedBox.y * scale,
                      width: selectedBox.w * scale,
                      height: selectedBox.h * scale,
                    }}
                    scale={scale}
                    sizing={tools.sizing}
                  onResize={tools.onResize}
                  />
                )}
                {words && tools && (
                  <TextEdit
                    key={words.from}
                    words={words}
                    place={inLayer}
                    scale={scale}
                    background={background}
                    onDone={(text) => {
                      setWords(null);
                      if (text !== null) tools.onText(words.el, words.from, text);
                    }}
                  />
                )}
                {pointer && insertion && <Blocked root={el} dragged={{ parts: parts.parts, carry: dragging?.carry }} kept={kept.current} place={inLayer} />}
                {model && <BoxGuides model={model} place={inLayer} />}
                {(insertion ?? landing) && corner && (
                  <InsertionMark
                    insertion={(insertion ?? landing)!}
                    landing={!insertion}
                    origin={corner}
                    pointer={pointer}
                    fit={fit && { ...fit, place: fit.place && inLayer(fit.place as DOMRect) }}
                  />
                )}
                {hoverBox && hover && !insertion && !words && (
                  <Outline
                    box={hoverBox}
                    scale={scale}
                    border="2px solid #fde68a"
                    tag={describe(hover)}
                    tagClass="bg-amber-300 text-black"
                    inside={hoverBox.y * scale < 15}
                  />
                )}
              </div>
            )}
          </div>
          {result !== "ok" && (
            <span className="text-sm text-slate-500">
              {result === "hidden" ? "Not visible on the page right now" : "Too large to preview"}
            </span>
          )}
          <BoxNumbers insertion={insertion} model={model} fit={fit} />
          {result === "ok" && <ZoomControls zoom={zoom} />}
        </div>
      </section>
      {parts.drag && <MoveChip drag={parts.drag} count={parts.count} />}
    </div>
  );
}
