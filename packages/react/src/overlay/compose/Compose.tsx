import { Widen } from "./panels";
import { inkBox } from "../ink";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Component, FilePlus2, Link2, Loader2, Maximize2, Plus, Share2, Sparkles, Trash2, X } from "lucide-react";
import {
  draftTitle,
  type ComposeEnd,
  type ComposeRequest,
  type ComposeResponse,
  type Draft,
  type DraftStatus,
  type PlacePosition,
  type WireBehaviour,
} from "@point-edit/core";
import { POINT_EDIT, runtimeConfig } from "../../config";
import { Checklist } from "../CodeChangeCard";
import DraftPreview, { FRAME_W } from "./DraftPreview";
import { sourceOf } from "../../inspect/componentInfo";
import type { DropResolver } from "../FocusView";
import { isTyping, onKeyDown } from "../../inspect/events";
import { LEAF, partAt, type Insertion } from "./elements";
import { dropAt, type DropOptions } from "./free";
import { asSent } from "../../inspect/versions";
import { ResizeHandles, TextEdit, useFresh, wordsAt, type Words } from "./EditLayer";
import { AddMarks, useAddHere } from "./AddHere";
import { MoveChip, PartToolbar, usePartDrag, type PartDrop, type PartTools } from "./parts";
import { InsertionMark } from "./Palette";
import { Blocked, boxModel, BoxGuides, BoxNumbers, useFit, useKept, type DropCheck } from "./guides";
import { emptyIn, unlocked } from "./layers";
import { useEdgePan, useZoom, ZoomControls } from "../zoom";

/**
 * Compose on the canvas: describe a component and the AI drafts it (checked
 * like any code change), it shows up as a live card, you revise it in words,
 * and you link it: drag its handle onto a component or element card (or use
 * "Link to selected") to place it there or wire an element to it. Every link
 * becomes a reviewed plan; nothing is written before you confirm.
 */

export const DRAFT_W = 340;
export const DRAFT_GAP = 32;

export async function compose(body: ComposeRequest): Promise<ComposeResponse> {
  const endpoint = runtimeConfig().composeEndpoint;
  if (!endpoint) return { ok: false, error: "Composing needs the Vite dev server (@point-edit/vite-plugin) with AI on." };
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: asSent(body),
    });
    const r = (await res.json().catch(() => null)) as ComposeResponse | null;
    // The page has a newer version than the server, which keeps the one it started with.
    if (r && !r.ok && r.error === "Unknown action.") return { ok: false, error: "The dev server is still on an older version. Stop it, start it again, then reload this page." };
    return r ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

/** A link's end with a name to show. */
export type End = ComposeEnd & { label: string; draft?: boolean; element?: boolean; /** Only placed, never wired: a draft of one element. */ plain?: boolean };

export type DraftEntry = Draft & { revision: number };

/** Drafts the dev server holds. They live in `.point-edit/drafts/`, so they survive restarts. */
export function useDrafts(version = 0) {
  const [drafts, setDrafts] = useState<DraftEntry[]>([]);
  const load = useCallback(() => {
    if (!runtimeConfig().composeEndpoint) return;
    void compose({ action: "list" }).then((r) => {
      if (!(r.ok && r.action === "list")) return;
      // Keep revisions for drafts that didn't change, so their previews don't reload.
      setDrafts((old) =>
        r.drafts.map((d) => {
          const had = old.find((o) => o.id === d.id);
          return { ...d, revision: had?.code === d.code ? had.revision : Date.now() };
        }),
      );
    });
  }, []);
  useEffect(load, [version, load]);
  // Back from the terminal or an editor: a pull may have brought drafts.
  useEffect(() => {
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  // An element is reusable once its file is written, and not when that's taken back.
  const elements = drafts.some((d) => d.element);
  useEffect(() => {
    if (!elements) return;
    const again = (e: Event) => (e as CustomEvent).detail !== "draft" && load();
    window.addEventListener("pe:written", again);
    return () => window.removeEventListener("pe:written", again);
  }, [elements, load]);
  const upsert = useCallback((draft: Draft) => {
    // The inspector's code view reads the file again.
    window.dispatchEvent(new CustomEvent("pe:written", { detail: "draft" }));
    setDrafts((list) => {
      const old = list.find((d) => d.id === draft.id);
      const entry: DraftEntry = { ...draft, revision: Date.now() };
      return old ? list.map((d) => (d.id === draft.id ? entry : d)) : [...list, entry];
    });
  }, []);
  /** Gone already: only the list here needs to know. */
  const forget = useCallback((id: string) => setDrafts((list) => list.filter((d) => d.id !== id)), []);
  return { drafts, upsert, forget };
}

export const button = "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold";

const STATUS: Record<DraftStatus, { label: string; look: string }> = {
  draft: { label: "Draft", look: "bg-white/20 text-white" },
  review: { label: "In review", look: "bg-white/20 text-white/80" },
  approved: { label: "Approved", look: "bg-white/20 text-white" },
};

type DraftCardProps = {
  draft: DraftEntry;
  x: number;
  y: number;
  background: string;
  /** A selected card that can be linked to (shown as "Link to …"). */
  linkTarget: End | null;
  onRevised: (draft: Draft) => void;
  onDelete: () => void;
  onShare: () => void;
  onCreate: () => void;
  onLinkTo: (target: End) => void;
  /** Missing in the Elements view: there are no component cards to link to. */
  onStartDrag?: (e: React.PointerEvent) => void;
  /** Pressed on its title, to put the card somewhere else on the board. */
  onGrab: (e: React.PointerEvent) => void;
  onOpen: () => void;
  /** For an element: picks where on the page it goes. */
  onAddTo?: (e: React.MouseEvent) => void;
  /** Makes an element a component of the project, once. */
  onSave?: () => void;
};

const SAVE = "Gives it a file of its own: change it once, and it changes everywhere it's used";

export function DraftCard({
  draft,
  x,
  y,
  background,
  linkTarget,
  onRevised,
  onDelete,
  onShare,
  onCreate,
  onLinkTo,
  onStartDrag,
  onGrab,
  onOpen,
  onAddTo,
  onSave,
}: DraftCardProps) {
  const title = draftTitle(draft);
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const revise = async () => {
    if (!request.trim() || busy) return;
    setBusy(true);
    setError(null);
    const r = await compose({ action: "revise", draftId: draft.id, request });
    setBusy(false);
    if (r.ok && r.action === "revise") {
      onRevised(r.draft);
      setRequest("");
    } else if (!r.ok) setError(r.error);
  };

  const setStatus = async (status: DraftStatus) => {
    setError(null);
    const r = await compose({ action: "status", draftId: draft.id, status });
    if (r.ok && r.action === "draft-updated") onRevised(r.draft);
    else if (!r.ok) setError(r.error);
  };

  const failed = draft.checks.filter((c) => c.status === "fail").length;
  return (
    <article
      aria-label={`Draft ${title}`}
      data-card={`draft:${draft.id}`}
      data-draft={draft.id}
      className="absolute flex flex-col overflow-visible rounded-xl border border-dashed border-white/50 bg-neutral-900 shadow-xl"
      style={{ left: x, top: y, width: DRAFT_W }}
    >
      <header
        onPointerDown={(e) => {
          if (e.button === 0 && !(e.target as Element).closest("button, select")) onGrab(e);
        }}
        title="Drag to move the card. Drop it on another card to use it there"
        className="flex cursor-grab touch-none select-none items-center gap-1.5 border-b border-white/10 px-2.5 py-1.5 text-xs active:cursor-grabbing"
      >
        {draft.saved ? (
          <span className="shrink-0 rounded bg-white px-1 py-0.5 text-[10px] font-semibold text-black">Reusable</span>
        ) : (
          <select
            value={draft.status}
            onChange={(e) => void setStatus(e.target.value as DraftStatus)}
            aria-label={`Status of ${title}`}
            title="Where it stands. Changing an approved draft's code puts it back in review."
            className={`shrink-0 cursor-pointer rounded border-0 px-1 py-0.5 text-[10px] font-semibold ${STATUS[draft.status].look}`}
          >
            {Object.entries(STATUS).map(([value, { label }]) => (
              <option key={value} value={value} className="bg-neutral-900 text-white">
                {label}
              </option>
            ))}
          </select>
        )}
        <span className={`truncate font-medium ${draft.element ? "" : "font-mono"}`}>{title}</span>
        <span className="ml-auto truncate text-[10px] text-white/55">{draft.saved?.file ?? (draft.element ? "" : draft.file)}</span>
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Open ${title} full size`}
          title="Full size"
          className="shrink-0 rounded p-0.5 text-white/60 hover:bg-white/10 hover:text-white"
        >
          <Maximize2 size={12} />
        </button>
      </header>
      {/* Click the preview to open it full size; the header's button does the same from the keyboard. */}
      <div onClick={onOpen} title="Open full size" className="cursor-zoom-in overflow-hidden">
        <DraftPreview draft={draft} revision={draft.revision} width={DRAFT_W - 4} maxHeight={320} background={background} />
      </div>
      <div className="space-y-1.5 border-t border-white/10 p-2 text-[11px]">
        <p className="text-white/80">{draft.saved ? "Change its look here, and it changes everywhere it's used." : draft.summary}</p>
        {draft.owner && <p className="text-white/55">By {draft.owner}</p>}
        <Checklist checks={draft.checks} reviewed={draft.review.verdict === "unavailable" ? undefined : draft.review.verdict} />
        {draft.needsReview?.length ? (
          <div role="note" aria-label="Needs review" className="rounded-md border border-amber-300/40 bg-amber-400/10 px-2 py-1.5 text-amber-100">
            <p className="font-semibold">Needs review</p>
            <p>This is the best version so far, but it wasn't approved. Try it before you use it.</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {draft.needsReview.map((problem) => (
                <li key={problem} className="line-clamp-4" title={problem}>
                  {problem}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          failed > 0 && <p className="text-red-200">{failed} check(s) failed.</p>
        )}
        {!draft.saved && (
          <label className="flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1">
            {busy ? <Loader2 size={12} className="animate-spin text-white/50" /> : <Sparkles size={12} className="text-white/55" />}
            <input
              value={request}
              onChange={(e) => setRequest(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void revise();
              }}
              disabled={busy}
              aria-label={`Change ${title}`}
              placeholder="Change it… (e.g. make it denser)"
              className="flex-1 bg-transparent text-[11px] text-white outline-none placeholder:text-white/55"
            />
          </label>
        )}
        {error && <p className="text-amber-100">{error}</p>}
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {linkTarget && !("draftId" in linkTarget && linkTarget.draftId === draft.id) && (
            <button type="button" onClick={() => onLinkTo(linkTarget)} className={`${button} bg-white/10 hover:bg-white/15`}>
              <Link2 size={12} /> Link to {linkTarget.label}
            </button>
          )}
          {onAddTo ? (
            <button type="button" onClick={onAddTo} className={`${button} bg-white text-black hover:bg-neutral-200`} title="Pick where on the page it goes. The draft stays, to use again">
              <Plus size={12} /> Add to…
            </button>
          ) : null}
          {onSave ? (
            <button type="button" onClick={onSave} className={`${button} bg-white/10 hover:bg-white/15`} title={SAVE}>
              <Component size={12} /> Save as reusable
            </button>
          ) : onAddTo ? null : (
            <button
              type="button"
              onClick={onCreate}
              className={`${button} text-white/70 hover:bg-white/10`}
              title="Write it as a new file without using it yet"
            >
              <FilePlus2 size={12} /> Create file
            </button>
          )}
          <button
            type="button"
            onClick={onShare}
            className={`${button} text-white/70 hover:bg-white/10`}
            aria-label={`Share ${title}`}
            title="Open a pull request with only this draft"
          >
            <Share2 size={12} /> Share
          </button>
          <button
            type="button"
            onClick={onDelete}
            className={`${button} ml-auto text-white/50 hover:bg-white/10`}
            aria-label={`Delete ${title}`}
            title="Delete this draft"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
      {onStartDrag && (
        <button
          type="button"
          aria-label={`Drag to link ${title}`}
          title="Drag onto a card to place or wire it"
          onPointerDown={onStartDrag}
          className="absolute -right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-crosshair items-center justify-center rounded-full border-2 border-white bg-neutral-900 text-white hover:bg-white hover:text-black"
        >
          <Plus size={12} />
        </button>
      )}
    </article>
  );
}

export type LinkChoice =
  { mode: "place" | "move"; position: PlacePosition } | { mode: "wire"; behaviour: WireBehaviour; request?: string };

/** Where something can go around a card. Only inside a draft or the root component: nothing renders those, so nothing can sit beside them. */
export function placesFor(target: End): [PlacePosition, string][] {
  if ("draftId" in target)
    return [
      ["inside-start", "At the top"],
      ["inside-end", "At the bottom"],
    ];
  const inside: [PlacePosition, string][] = [
    ["inside-start", "Inside, first"],
    ["inside-end", "Inside, last"],
  ];
  return target.element || target.usage ? [["before", "Before it"], ["after", "After it"], ...inside] : inside;
}

type LinkMenuProps = {
  source: End;
  target: End;
  /** How many times the source is on the page, when it can move to the target; 0 when it can only be added. */
  movable?: number;
  at: { x: number; y: number };
  onChoose: (choice: LinkChoice) => void;
  onClose: () => void;
};

/** Where a link goes: placed around the target, or wired to it (an element that shows or opens the component). */
export function LinkMenu({ source, target, movable = 0, at, onChoose, onClose }: LinkMenuProps) {
  const [extra, setExtra] = useState("");
  const intoDraft = "draftId" in target;
  const places = placesFor(target);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    return onKeyDown(onKey);
  }, [onClose]);
  const left = Math.min(at.x, window.innerWidth - 300);
  const top = Math.min(at.y, window.innerHeight - 300);
  return (
    <div
      role="dialog"
      aria-label={`Link ${source.label} to ${target.label}`}
      className="fixed w-[280px] rounded-2xl pe-panel p-3 text-xs text-white"
      style={{ left, top }}
    >
      <div className="flex items-center gap-2">
        <Link2 size={13} className="text-white" />
        <p className="flex-1 font-semibold">
          {source.label} → {target.label}
        </p>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-white/50 hover:bg-white/10">
          <X size={12} />
        </button>
      </div>
      {(movable ? (["move", "place"] as const) : (["place"] as const)).map((mode) => {
        const title = mode === "move" ? "Move it here" : movable ? "Or add a copy" : "Place it";
        return (
          <div key={mode} role="group" aria-label={title}>
            <p className="mt-2 text-[10px] font-semibold uppercase tracking-wide text-white/55">{title}</p>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {places.map(([position, label]) => (
                <button
                  key={position}
                  type="button"
                  onClick={() => onChoose({ mode, position })}
                  className={`rounded-md px-2 py-1.5 text-left ${mode === "move" ? "bg-white/20 hover:bg-white/35" : "bg-white/5 hover:bg-white/15"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {mode === "move" && (
              <p role="note" className="mt-1 leading-snug text-amber-200">
                {movable > 1 ? `It's on the page ${movable} times: the first one moves. ` : ""}
                Moving can break the layout. You see the diff and a layout check first.
              </p>
            )}
          </div>
        );
      })}
      {!intoDraft && !source.plain && (
        <>
          <p className="mt-3 text-[10px] font-semibold uppercase tracking-wide text-white/55">Wire it (AI)</p>
          <input
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            placeholder="Optional detail, e.g. pass the plan name"
            aria-label="Detail for wiring"
            className="mt-1 w-full rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] outline-none placeholder:text-white/55"
          />
          <div className="mt-1 grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => onChoose({ mode: "wire", behaviour: "toggle", request: extra || undefined })}
              className="rounded-md bg-white/5 px-2 py-1.5 text-left hover:bg-white/15"
            >
              Show it on click
            </button>
            <button
              type="button"
              onClick={() => onChoose({ mode: "wire", behaviour: "dialog", request: extra || undefined })}
              className="rounded-md bg-white/5 px-2 py-1.5 text-left hover:bg-white/15"
            >
              Open in a dialog
            </button>
          </div>
        </>
      )}
    </div>
  );
}

type DraftFocusProps = {
  /** Just added here: its words are typed over next. */
  fresh?: Element | null;
  onFresh?: () => void;
  draft: DraftEntry;
  background: string;
  area: { left: number; top: number; width: number; height: number };
  selected: Element | null;
  onSelectElement: (el: Element, add?: boolean) => void;
  onClose: () => void;
  dragging?: ({ x: number; y: number } & DropOptions) | null;
  registerDrop?: (resolve: DropResolver | null) => void;
  landing?: Insertion | null;
  tools?: PartTools;
  onMove?: (el: Element, drop: PartDrop, more: Element[]) => void;
  onAdd?: (drop: PartDrop, at: { x: number; y: number }) => void;
  check?: DropCheck;
  /** For an element: picks where on the page it goes. */
  onAddTo?: (e: React.MouseEvent) => void;
  onSave?: () => void;
};

/**
 * A draft at its real size, over the board. Like a page card: click a part to
 * select it (the inspector opens), drag it to move it. "Try it" makes it
 * usable instead (type in it, open its menus).
 */
export function DraftFocus(props: DraftFocusProps) {
  const { draft, background, area, selected, onSelectElement, onClose, dragging, registerDrop, landing, tools, onMove, onAdd, check, fresh, onFresh, onAddTo, onSave } = props;
  const title = draftTitle(draft);
  const screens = check?.screens;
  const HEADER = 44;
  const FOOTER = onAddTo ? 48 : 0;
  const PAD = 24;
  const [trying, setTrying] = useState(false);
  const [height, setHeight] = useState(120);
  const zoom = useZoom({
    content: { width: FRAME_W, height },
    // Without the header and the dashed border.
    frame: { width: area.width - 4, height: area.height - HEADER - FOOTER - 4 },
    pad: PAD,
    top: true,
    id: draft.id,
    using: trying,
  });
  const [hover, setHover] = useState<Element | null>(null);
  const layer = useRef<HTMLDivElement | null>(null);
  const body = zoom.frameProps.ref;
  /** The draft's own outer element, inside its preview's shadow root. */
  const draftRoot = useCallback(
    () =>
      body.current?.querySelector(`[data-draft-preview="${draft.id}"]`)?.shadowRoot?.querySelector("[data-frame] > *") ?? null,
    [draft.id, body],
  );
  const resolve = useCallback<DropResolver>(
    (x, y, options) => {
      const root = draftRoot();
      const frame = body.current?.getBoundingClientRect();
      if (!root || !frame || x < frame.left || y < frame.top || x > frame.right || y > frame.bottom) return null;
      const ins = dropAt(root, x, y, (t) => t.getBoundingClientRect(), { ...options, screens });
      if (draft.element && LEAF.has(root.tagName.toUpperCase()) && (!ins || ins.anchor === root))
        return { anchor: root, position: "inside-end" as const, line: root.getBoundingClientRect(), scope: root, refused: true, why: "This draft is one element. For several, make a New component" };
      // Around the draft itself but over its frame: inside it, since nothing can go next to it yet.
      const hit =
        ins && (ins.anchor !== root || ins.free || ins.loose || ins.refused)
          ? ins
          : sourceOf(root)
            ? { anchor: root, position: "inside-end" as const, line: root.getBoundingClientRect() }
            : null;
      return hit && { ...hit, scope: root };
    },
    [draftRoot, body, screens, draft.element],
  );
  useEffect(() => {
    registerDrop?.(resolve);
    return () => registerDrop?.(null);
  }, [resolve, registerDrop]);

  // The inspector follows: the draft itself when it opens, and the same part again after its code changed.
  const last = useRef<string | null>(null);
  const isMine = Boolean(selected && draftRoot()?.contains(selected));
  // Also when it was picked in the card's drawing of it, before this one was there.
  if (selected && (selected.getRootNode() as ShadowRoot).host?.getAttribute("data-draft-preview") === draft.id) last.current = selected.getAttribute(POINT_EDIT.attr);
  const selectRef = useRef(onSelectElement);
  selectRef.current = onSelectElement;
  const shown = useRef<Element | null>(null);
  useEffect(() => {
    const until = Date.now() + 5000;
    const timer = window.setInterval(() => {
      const root = draftRoot();
      if (Date.now() > until) return window.clearInterval(timer);
      if (!root || root === shown.current) return;
      window.clearInterval(timer);
      shown.current = root;
      const again = last.current && root.querySelector(`[${POINT_EDIT.attr}="${CSS.escape(last.current)}"]`);
      selectRef.current(again || root);
    }, 60);
    return () => window.clearInterval(timer);
  }, [draft.revision, draftRoot]);

  const hit = (x: number, y: number) => {
    const root = draftRoot();
    const at = root && unlocked(partAt(root, x, y));
    return at && root.contains(at) ? at : null;
  };
  const kept = useRef(new Map<Element, string>());
  const parts = usePartDrag({
    id: draft.id,
    root: draftRoot,
    selected: isMine ? selected : null,
    more: isMine ? tools?.more : undefined,
    hit,
    resolve: (x, y, options) => resolve(x, y, { ...options, barred: (holder) => kept.current.get(holder) }),
    onSelect: onSelectElement,
    onMove: tools && onMove,
    onPan: zoom.pan,
  });
  const insertion = dragging ? resolve(dragging.x, dragging.y, dragging) : parts.insertion;
  useKept(draftRoot, parts.parts, kept, check);
  const fit = useFit(insertion, parts.drag?.el ?? null, parts.count > 1, check);
  const model = insertion && !insertion.refused ? boxModel(insertion) : null;
  const top = draftRoot();
  useEdgePan(zoom, { width: FRAME_W, height }, dragging ?? parts.drag, parts.shift);
  const origin = layer.current?.getBoundingClientRect();
  const outline = (el: Element | null, width: 1 | 2, style?: "dashed") => {
    if (!el?.isConnected || !origin) return null;
    const r = el.getBoundingClientRect();
    return (
      <div
        data-outline={width === 2 ? "selected" : undefined}
        className="pointer-events-none absolute"
        style={{ left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height, ...inkBox(width, style) }}
      />
    );
  };
  const [words, setWords] = useState<Words | null>(null);
  useEffect(() => setWords(null), [draft.revision, trying]);
  useFresh(fresh, tools && !trying ? draftRoot() : null, setWords, onFresh);
  const adding = useAddHere(resolve, tools && !trying ? onAdd : undefined, Boolean(dragging || parts.drag || parts.panning || words || landing), draft.code, zoom.scale);
  const inLayer = (r: DOMRect) => ({
    left: r.left - (origin?.left ?? 0),
    top: r.top - (origin?.top ?? 0),
    width: r.width,
    height: r.height,
  });

  // Outlines are measured while rendering: measure again once the preview has drawn.
  const [, redraw] = useState(0);
  useEffect(() => {
    const t = window.setTimeout(() => redraw((n) => n + 1), 80);
    return () => window.clearTimeout(t);
  }, [selected, draft.revision, area.width]);
  useLayoutEffect(() => redraw((n) => n + 1), [zoom.scale, zoom.x, zoom.y]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !isTyping(e) && onClose();
    return onKeyDown(onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-0" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pointer-events-none absolute inset-0 bg-black/55" />
      <section
        aria-label={`Draft ${title}, full size`}
        className="absolute flex flex-col overflow-hidden rounded-xl border border-dashed border-white/50 bg-neutral-900 shadow-2xl"
        style={{ left: area.left, top: area.top, width: area.width, height: area.height }}
      >
        <header className="@container flex shrink-0 items-center gap-2 border-b border-white/10 px-3 text-xs" style={{ height: HEADER }}>
          <span className="rounded bg-white/20 px-1 text-[10px] font-semibold uppercase tracking-wide text-white">
            {draft.saved ? "Reusable" : "Draft"}
          </span>
          <span className={`min-w-12 truncate text-sm font-semibold text-white ${draft.element ? "" : "font-mono"}`}>{title}</span>
          {!draft.element && <span className="truncate text-white/55">{draft.file}</span>}
          <span className="flex-1" />
          {tools && !trying && <PartToolbar tools={tools} move={parts.move} />}
          <button
            type="button"
            aria-pressed={trying}
            onClick={() => setTrying((t) => !t)}
            title="Use it (click, type) instead of selecting its parts"
            className={`shrink-0 rounded-md px-2 py-1 font-semibold ${trying ? "bg-white text-black" : "bg-white/10 hover:bg-white/15"}`}
          >
            Try it
          </button>
          <Widen part="center" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close full size"
            className="shrink-0 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
        </header>
        <div {...zoom.frameProps} className={`relative flex-1 overflow-hidden ${zoom.cursor}`}>
          <div className="absolute" style={{ left: zoom.x, top: zoom.y }}>
            <DraftPreview
              draft={draft}
              revision={draft.revision}
              width={FRAME_W * zoom.scale}
              maxHeight={Infinity}
              background={background}
              live
              onHeight={setHeight}
            />
            <div
              ref={layer}
              role={trying ? undefined : "application"}
              aria-label={
                trying ? undefined : `Parts of ${title}: click to select, ${parts.move?.on ? "drag to move it, " : "drag what's selected to move it, "}double-click text to change it`
              }
              className={`absolute inset-0 select-none ${trying ? "pointer-events-none" : zoom.cursor || (parts.drag || parts.panning ? "cursor-grabbing" : parts.move?.on ? "cursor-grab" : "cursor-crosshair")}`}
              {...parts.handlers}
              onPointerMove={(e) => {
                parts.handlers.onPointerMove(e);
                setHover(hit(e.clientX, e.clientY));
                adding.move(e.clientX, e.clientY);
              }}
              onPointerLeave={() => {
                setHover(null);
                adding.leave();
              }}
              onDoubleClick={(e) => {
                const part = hit(e.clientX, e.clientY);
                const found = part && wordsAt(part, e.clientX, e.clientY, (r) => r);
                if (found) setWords(found);
                else tools?.say("There's no text there to change.");
              }}
            >
              {!trying && isMine && outline(selected, 2)}
              {!trying && isMine && tools?.more.map((e, i) => <Fragment key={i}>{outline(e, 2)}</Fragment>)}
              {!trying && tools && emptyIn(draftRoot() ?? document.createElement("i")).map((e, i) => <Fragment key={i}>{outline(e, 1, "dashed")}</Fragment>)}
              {!trying && !words && !insertion && hover !== selected && outline(hover, 1)}
              {!trying && !words && !insertion && top && origin && (
                <AddMarks
                  add={adding}
                  origin={origin}
                  empties={emptyIn(top).map((e) => ({
                    box: inLayer(e.getBoundingClientRect()),
                    drop: () => ({ anchor: e, position: "inside-end" as const, line: e.getBoundingClientRect(), scope: top }),
                  }))}
                />
              )}
              {tools && !tools.locked && !tools.more.length && !trying && isMine && selected?.isConnected && !parts.drag && !words && (
                <ResizeHandles
                  el={selected}
                  box={inLayer(selected.getBoundingClientRect())}
                  scale={zoom.scale}
                  sizing={tools.sizing}
                  onResize={tools.onResize}
                />
              )}
              {words && tools && (
                <TextEdit
                  key={words.from}
                  words={words}
                  place={inLayer}
                  scale={zoom.scale}
                  background={background}
                  onDone={(text) => {
                    setWords(null);
                    if (text !== null) tools.onText(words.el, words.from, text);
                  }}
                />
              )}
              {insertion && top && <Blocked root={top} dragged={{ parts: parts.parts, carry: dragging?.carry }} kept={kept.current} place={inLayer} />}
              {model && <BoxGuides model={model} place={inLayer} />}
              {(insertion ?? landing) && origin && (
                <InsertionMark
                  insertion={(insertion ?? landing)!}
                  landing={!insertion}
                  origin={origin}
                  pointer={dragging ?? parts.drag}
                  fit={fit && { ...fit, place: fit.place && inLayer(fit.place as DOMRect) }}
                />
              )}
            </div>
          </div>
          <BoxNumbers insertion={insertion} model={model} fit={fit} />
          <ZoomControls zoom={zoom} />
        </div>
        {onAddTo && (
          <footer className="flex shrink-0 items-center gap-2 border-t border-white/10 px-3 text-xs" style={{ height: FOOTER }}>
            <p className="min-w-0 flex-1 truncate text-white/55">
              {draft.saved ? `Its look changes everywhere ${draft.saved.name} is used. The words here are only what a new one starts with.` : "Only a draft so far. Your app hasn't changed."}
            </p>
            {onSave && (
              <button type="button" onClick={onSave} title={SAVE} className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 font-semibold hover:bg-white/15">
                Save as reusable
              </button>
            )}
            <button type="button" onClick={onClose} title="It's under Drafts in Elements, for whenever you need it" className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 font-semibold hover:bg-white/15">
              {draft.saved ? "Done" : "Keep as draft"}
            </button>
            <button type="button" onClick={onAddTo} title="Pick where on the page it goes. The draft stays, to use again" className="shrink-0 rounded-lg bg-white px-3 py-1.5 font-semibold text-black hover:bg-neutral-200">
              Add to…
            </button>
          </footer>
        )}
      </section>
      {parts.drag && <MoveChip drag={parts.drag} count={parts.count} />}
    </div>
  );
}
