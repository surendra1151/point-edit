import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Component, Eye, EyeOff, Lock, LockOpen, Pencil, Search, Square } from "lucide-react";
import { PanelTitle } from "./LeftPanel";
import type { PlacePosition } from "@point-edit/core";
import { onEscape } from "../../inspect/events";
import type { PartDrop } from "./parts";
import { canHold, layerName, layersOf, lockedAt, matching, pathTo, placeAt, setLocked, type Layer } from "./layers";
import { drawnBy } from "../../inspect/notes";

/**
 * The layers panel: what's open as a tree. Click to select (Shift or Cmd/Ctrl
 * for several), drag to reorder or put something inside something else,
 * double-click to name, and lock what shouldn't be touched by accident.
 */

type Props = {
  root: Element | null;
  /** Counts the page's changes, so the tree follows them. */
  version: number;
  /** Everything selected, the main one first. */
  parts: Element[];
  onSelect: (el: Element, add: boolean) => void;
  /** Absent when the code can't be changed here. */
  onMove?: (parts: Element[], drop: PartDrop) => void;
  onRename?: (el: Element, name: string) => void;
  onLocked: () => void;
  /** The screen sizes a part is hidden at. */
  hiddenOn: (el: Element) => string[];
  /** Whether it can't be seen at the size looked at. */
  isOff: (el: Element) => boolean;
  /** Hides them, or brings them back; done once the page shows it. Absent when the code can't be changed here. */
  onSwitch?: (els: Element[], on: boolean) => Promise<unknown>;
  onClose: () => void;
};

type Place = { key: string; position: PlacePosition; why?: string };
const ROW = 26;
/** So many alike are shown until the rest is asked for. */
const MANY = 30;

export function Layers({ root, version, parts, onSelect, onMove, onRename, onLocked, hiddenOn, isOff, onSwitch, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [naming, setNaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ layer: Layer; x: number; y: number; moved: boolean; place: Place | null } | null>(null);
  const list = useRef<HTMLUListElement | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tree = useMemo(() => (root ? layersOf(root) : null), [root, version, parts]);
  const shown = useMemo(() => tree && matching(tree, query), [tree, query]);
  const [selected = null] = parts;
  const path = useMemo(() => (tree ? pathTo(tree, selected) : []), [tree, selected]);
  const selectedKey = path.at(-1);

  const isOpen = (l: Layer, depth: number) => {
    if (query.trim()) return true;
    return toggled.get(l.key) ?? (depth < 2 || (path.includes(l.key) && l.key !== selectedKey));
  };
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  /** `more`: how many alike follow that aren't shown, in the layer called `of`. */
  const rows: { layer: Layer; depth: number; open: boolean; more?: { count: number; of: string }; /** What's switched off of itself and all it's in: nothing when it shows. */ off: Layer[] }[] = [];
  /** Switches just clicked, which show at once and not when the page has caught up. */
  const [clicked, setClicked] = useState<ReadonlyMap<string, { on: boolean }>>(new Map());
  const flip = (layers: Layer[], on: boolean) => {
    const mine = { on };
    setClicked((c) => new Map([...c, ...layers.map((l) => [l.key, mine] as const)]));
    // A later click on the same one has its own end.
    void onSwitch!(layers.map((l) => l.el), on).finally(() => setClicked((c) => new Map([...c].filter(([, v]) => v !== mine))));
  };
  const add = (layer: Layer, depth: number, above: Layer[] = []) => {
    const open = isOpen(layer, depth);
    const hidden = clicked.has(layer.key) ? !clicked.get(layer.key)!.on : isOff(layer.el);
    const off = hidden ? [...above, layer] : above;
    rows.push({ layer, depth, open, off });
    if (!open) return;
    let left = 0;
    let last: (typeof rows)[number] | undefined;
    for (const child of layer.children) {
      if (child.copies.length > MANY && !whole.has(layer.key) && child.copies.indexOf(child.el) >= MANY && !path.includes(child.key)) {
        left++;
        continue;
      }
      const at = rows.length;
      add(child, depth + 1, off);
      if (child.copies.length > MANY) last = rows[at];
    }
    if (last && left) last.more = { count: left, of: layer.key };
  };
  if (shown) add(shown, 0);
  const toggle = (l: Layer, open: boolean) => setToggled((t) => new Map(t).set(l.key, open));
  const chosen = (l: Layer) => parts.includes(l.el);

  // What's selected on the picture is brought into view here.
  useEffect(() => {
    if (selectedKey) list.current?.querySelector(`[data-layer-key="${selectedKey}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedKey]);
  const dragging = drag?.moved ?? false;
  useEffect(() => (dragging ? onEscape(() => setDrag(null)) : undefined), [dragging]);

  /** What moves with a row: the whole selection when it's part of that. */
  const movingWith = (l: Layer) => (chosen(l) ? parts.filter((p) => p !== root) : [l.el]);
  const placeUnder = (moving: Layer, y: number): Place | null => {
    const box = list.current?.getBoundingClientRect();
    if (!box) return null;
    const at = (y - box.top) / ROW;
    const row = rows[Math.floor(at)];
    if (!row || at < 0) return null;
    const { layer, open } = row;
    const part = at - Math.floor(at);
    const holds = canHold(layer.el);
    let position: PlacePosition;
    if (layer.key === "0") position = "inside-start";
    else if (part < (holds ? 0.25 : 0.5)) position = "before";
    else if (holds && part <= 0.75) position = "inside-end";
    // Under an open one is its first place inside.
    else position = open && layer.children.length ? "inside-start" : "after";
    const parts = movingWith(moving);
    if (parts.includes(layer.el) && parts.length === 1) return null;
    const { refused, why } = placeAt(layer, position, parts);
    return { key: layer.key, position, why: refused ? why : undefined };
  };

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const { layer, open } = rows[i];
    const focus = (n: number) => {
      const row = list.current?.querySelectorAll<HTMLElement>("[data-layer-key]")[n];
      row?.focus();
    };
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowDown") focus(i + 1);
    else if (e.key === "ArrowUp") focus(i - 1);
    else if (e.key === "ArrowRight") layer.children.length && !open ? toggle(layer, true) : focus(i + 1);
    else if (e.key === "ArrowLeft") {
      if (open && layer.children.length) toggle(layer, false);
      else focus(rows.slice(0, i).map((r) => r.depth < rows[i].depth).lastIndexOf(true));
    } else if (e.key === "Enter" || e.key === " ") onSelect(layer.el, e.shiftKey);
    else if (e.key === "F2" && canName(layer)) setNaming(layer.key);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const canName = (l: Layer) => Boolean(onRename) && !l.component && !drawnBy(l.el) && !lockedAt(l.el);

  return (
    <section aria-label="Layers" className="flex min-h-0 flex-1 flex-col p-3">
      <PanelTitle title="Layers" close="Close layers" onClose={onClose} />
      <label className="mt-1.5 flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1">
        <Search size={12} className="shrink-0 text-white/55" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query) return;
            e.stopPropagation();
            setQuery("");
          }}
          placeholder="Find a layer…"
          aria-label="Find a layer"
          className="w-full min-w-0 bg-transparent text-white outline-none placeholder:text-white/55"
        />
      </label>
      {rows.length === 0 && <p className="mt-2 text-white/55">{root ? "No layer matches that." : "Open a card or the whole page to see its layers."}</p>}
      <div className="mt-1.5 min-h-0 flex-1 overflow-auto [scrollbar-color:#ffffff40_transparent]">
        <ul
          ref={list}
          role="tree"
          aria-label="Layers of what's open"
          aria-multiselectable="true"
          className="relative"
          onPointerMove={(e) => {
            if (!drag) return;
            const moved = drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= 5;
            if (!moved) return;
            // The list hears the rest of the drag, wherever the pointer goes. Not before: a click must reach its row.
            if (!drag.moved) e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({ ...drag, moved, place: placeUnder(drag.layer, e.clientY) });
          }}
          onPointerLeave={(e) => {
            if (!drag || drag.moved) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({ ...drag, moved: true });
          }}
          onPointerUp={(e) => {
            const d = drag;
            setDrag(null);
            if (!d?.moved) return;
            const place = placeUnder(d.layer, e.clientY);
            const target = place && rows.find((r) => r.layer.key === place.key);
            if (!place || !target || !root) return;
            const moving = movingWith(d.layer);
            onMove?.(moving, { ...placeAt(target.layer, place.position, moving), scope: root });
          }}
          onPointerCancel={() => setDrag(null)}
        >
          {rows.map(({ layer, depth, open, more, off }, i) => {
            const on = chosen(layer);
            const lock = lockedAt(layer.el);
            const gone = off.length > 0;
            const within = off.filter((l) => l !== layer).at(-1);
            const sizes = hiddenOn(layer.el);
            const place = drag?.moved && drag.place?.key === layer.key ? drag.place : null;
            const Icon = layer.component ? Component : Square;
            return (
              <li
                key={layer.key}
                role="treeitem"
                aria-label={layer.text ? `${layer.label} “${layer.text}”` : layer.label}
                aria-selected={on}
                aria-level={depth + 1}
                aria-expanded={layer.children.length ? open : undefined}
                data-layer-key={layer.key}
                data-place={place?.position}
                tabIndex={selectedKey ? (layer.key === selectedKey ? 0 : -1) : i ? -1 : 0}
                onKeyDown={(e) => e.target === e.currentTarget && onKey(e, i)}
                onPointerDown={(e) => {
                  if (e.button !== 0 || naming || (e.target as Element).closest("button, input")) return;
                  if (!onMove || layer.key === "0" || lock) return;
                  setDrag({ layer, x: e.clientX, y: e.clientY, moved: false, place: null });
                }}
                onClick={(e) => {
                  if ((e.target as Element).closest("button, input")) return;
                  onSelect(layer.el, e.shiftKey || e.metaKey || e.ctrlKey);
                }}
                onDoubleClick={() => canName(layer) && setNaming(layer.key)}
                style={{ height: ROW, paddingLeft: 2 + depth * 12 }}
                className={`group relative flex cursor-default select-none items-center gap-1 rounded pr-1 outline-none focus-visible:ring-1 focus-visible:ring-white ${on ? "bg-white/30" : "hover:bg-white/10"} ${lock ? "opacity-60" : ""}`}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={open ? "Fold" : "Unfold"}
                  onClick={() => toggle(layer, !open)}
                  className={`rounded p-0.5 text-white/55 hover:text-white ${layer.children.length ? "" : "invisible"}`}
                >
                  <ChevronRight size={11} className={open ? "rotate-90" : ""} />
                </button>
                <Icon size={11} className={`shrink-0 ${layer.component ? "text-white/80" : "text-white/80"}`} />
                {naming === layer.key ? (
                  <NameField
                    name={layerName(layer.el) ?? ""}
                    onDone={(name) => {
                      setNaming(null);
                      if (name !== null && name !== (layerName(layer.el) ?? "")) onRename?.(layer.el, name);
                    }}
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate">
                    <span className={`${layer.component || layerName(layer.el) ? "font-semibold" : ""} ${gone ? "text-white/50" : ""}`}>{layer.label}</span>
                    {layer.text && layer.text !== layer.label && <span className="text-white/50"> {layer.text}</span>}
                  </span>
                )}
                {more && (
                  <button
                    type="button"
                    onClick={() => setWhole((w) => new Set(w).add(more.of))}
                    className="shrink-0 rounded px-1 text-[10px] text-white/70 underline-offset-2 hover:text-white hover:underline"
                  >
                    Show {more.count} more
                  </button>
                )}
                {canName(layer) && naming !== layer.key && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Rename ${layer.label}`}
                    title="Name it in this list. The page stays the same"
                    onClick={() => setNaming(layer.key)}
                    className="hidden rounded p-0.5 text-white/55 hover:text-white group-hover:block"
                  >
                    <Pencil size={11} />
                  </button>
                )}
                {layer.key !== "0" && (!lock || lock === layer.el) && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-pressed={Boolean(lock)}
                    aria-label={`${lock ? "Unlock" : "Lock"} ${layer.label}`}
                    title={lock ? "Unlock it" : "Lock it: it can't be picked, moved or changed"}
                    onClick={() => {
                      setLocked(layer.el, !lock);
                      onLocked();
                    }}
                    className={`rounded p-0.5 hover:text-white ${lock ? "text-white" : "hidden text-white/55 group-hover:block"}`}
                  >
                    {lock ? <Lock size={11} /> : <LockOpen size={11} />}
                  </button>
                )}
                {layer.key !== "0" && onSwitch && (
                  <button
                    type="button"
                    role="switch"
                    tabIndex={-1}
                    disabled={Boolean(lock)}
                    aria-checked={!gone}
                    aria-label={`Show ${layer.label}`}
                    title={[
                      lock ? "It's locked." : `${gone ? "Show" : "Hide"} it${within ? `, and the ${within.label} it's in` : ""}.`,
                      sizes.length && sizes.length < 3 ? `Now hidden on ${sizes.join(" and ")}.` : "",
                      layer.copies.length > 1 ? `All ${layer.copies.length} share their code, so it counts for each.` : "",
                    ].filter(Boolean).join(" ")}
                    onClick={() => flip(gone ? off : [layer], gone)}
                    className={`rounded p-0.5 enabled:hover:text-white ${gone ? "text-white" : "text-white/55"}`}
                  >
                    {gone ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                )}
                {place && (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute right-0 rounded-sm ${place.why ? "border-red-500 bg-red-500" : "border-white bg-white"}`}
                    style={
                      place.position === "inside-end"
                        ? { left: 0, top: 0, bottom: 0, borderWidth: 1.5, background: "transparent" }
                        : { left: 14 + (depth + (place.position === "inside-start" ? 1 : 0)) * 12, height: 2, [place.position === "before" ? "top" : "bottom"]: -1 }
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <p role={drag?.place?.why ? "alert" : undefined} className={`mt-1.5 text-[10px] ${drag?.place?.why ? "text-red-300" : "text-white/55"}`}>
        {drag?.place?.why
          ? `${drag.place.why}.`
          : parts.length > 1
            ? `${parts.length} selected. They move, copy, group and delete together.`
            : naming
              ? "A name for this list only. Visitors don't see it."
            : onMove
              ? "Drag to reorder or nest. Shift-click for several, double-click to name."
              : "Click a layer to select it."}
      </p>
    </section>
  );
}

function NameField({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  const done = useRef(false);
  const finish = (to: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(to);
  };
  // Escape gives up the name, not the view behind it.
  const cancel = useRef(() => finish(null));
  useEffect(() => onEscape(() => cancel.current()), []);
  return (
    <input
      autoFocus
      value={value}
      maxLength={40}
      aria-label="Layer name"
      placeholder="Name in this list"
      title="Only for this list and your team: visitors never see it. To change a text, double-click it on the page."
      onFocus={(e) => e.target.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value.trim());
        e.stopPropagation();
      }}
      className="min-w-0 flex-1 rounded border border-white/60 bg-neutral-900 px-1 text-white outline-none"
    />
  );
}
