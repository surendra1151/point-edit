import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppWindow, ChevronRight, EyeOff, Files, MoreHorizontal, Layers as LayersIcon, Link2, Maximize, Minus, Plus, Search, SquarePlus, Shapes } from "lucide-react";
import { atPosition, LAYER_ATTR, type AppPage, type AppPages, type AppScreens, type ComposeEnd, type ComposeRequest, type ComposeSpot, type Draft, type ElementKind, type NewPage, type PlacePosition, type WordsFound } from "@point-edit/core";
import { POINT_EDIT, can, runtimeConfig } from "../config";
import { readSaved, save } from "../inspect/storage";
import { CARD_H, CARD_W, connector, layoutBoard, layoutGroups, type PlacedCard } from "../inspect/board";
import { flattenUi } from "../inspect/markers";
import { later } from "./later";
import FocusView, { type DropResolver } from "./FocusView";
import type { DropCheck } from "./compose/guides";
import CardMenu, { type CardAction, type CardChoice, type Pick } from "./compose/CardMenu";
import { layoutAt } from "./compose/layout";
import { ELEMENT_SIZE, componentSize, isPlacedFreely, sizeOf, type DropSize } from "./compose/free";
import {
  asideLayout,
  carryOf,
  checkBox,
  checkFit,
  checkMove,
  classesOf,
  copiesOf,
  type Carry,
  type Insertion,
  isTrying,
  kindLabel,
  layoutIssues,
  LEAF,
  layoutSize,
  matchStyle,
  nameOf,
  type Rect,
  respace,
  sideOf,
  spacingAt,
  stepFrom,
  taggedAt,
  tryOut,
  usagesOf,
} from "./compose/elements";
import { Layers } from "./compose/LayersPanel";
import { canUngroup, lockedAt } from "./compose/layers";
import { arrived, follow, go, heldUp, isAt, made, madeBy, making as aboutToMake, movedTo, notMade, pageNow, pathFor, settled, type Made } from "./compose/pageMoves";
import type { PageAsk } from "./compose/PageOptions";
import type { PartTools } from "./compose/parts";
import { catchUp, lastWrite, REDONE_EVENT, rememberWrite, UNDONE_EVENT, type UndoneDetail } from "./undoStack";
import { refind, useEdits } from "./compose/useEdits";
import { sizedOf } from "./compose/resize";
import { differs, hiddenOn, sizeAt, sizesOf, STANDARD } from "./compose/sizes";
import { ask } from "./editing";
import { ShareDialog } from "./compose/ShareDialog";
import { DeleteDialog, type Deletion } from "./compose/DeleteDialog";
import { DragChip, ElementMenu, ElementPalette, type PaletteItem } from "./compose/Palette";
import { buildComponentTree, buildUiTree, filterTree, findPath, type MapNode } from "../inspect/pageMap";
import { Thumbnail } from "./Thumbnail";
import { onPageChange, pageDocument, pageWindow } from "../inspect/page";
import { PageFrame, SizeSwitch, usePageDocument, useScreenSize } from "./ScreenSize";
import { isRedo, isTyping, onEscape, onKeyDown } from "../inspect/events";
import { draftIdOf, sourceOf, twinOf } from "../inspect/componentInfo";
import { drawnBy } from "../inspect/notes";
import type { CodeJob } from "./CodeChangeCard";
import {
  compose,
  DRAFT_GAP,
  DRAFT_W,
  DraftCard,
  DraftFocus,
  LinkMenu,
  useDrafts,
  type End,
  type LinkChoice,
  placesFor,
} from "./compose/Compose";
import { Conversation } from "./compose/Chat";
import { chatDone, closeChat, openChat, sendLine, useChat, type Destination, type Page } from "./compose/chatStore";

/**
 * Dev Mode's canvas: the page laid out as cards on a pan-and-zoom board, like
 * frames in a design tool. Each card is a live copy of one component, and the
 * cards form the component tree: the app on top, what it renders beneath,
 * joined by lines. Double-click (or the open button) enters a component to
 * see its headings, buttons and fields as cards. Loaded on demand.
 */

// Loads when the Design system tab is opened.
const SettingsPanel = later(() => import("./compose/SettingsPanel"));
const ConnectPanel = later(() => import("./compose/ConnectPanel"));
const SizesPanel = later(() => import("./compose/SizesPanel"));
const LayoutPanel = later(() => import("./compose/LayoutPanel"));
const ActionsPanel = later(() => import("./compose/ActionsPanel"));
const MakeComponent = later(async () => ({ default: (await import("./compose/MakeComponent")).MakeComponent }));
const PagesDialog = later(async () => ({ default: (await import("./compose/PagesDialog")).PagesDialog }));
const DesignView = later(
  () => import("./design/DesignView"),
  <p role="status" className="absolute inset-0 grid place-items-center bg-[#18181b] text-xs text-white/60">
    Opening the design system…
  </p>,
);

type Props = {
  selected: Element | null;
  onPick: (node: MapNode) => void;
  /** A part picked inside a full-size screen: select exactly that element. */
  onSelectElement: (el: Element) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onShowPage: () => void;
  /** Space the inspector dock takes on the right, so fitting avoids it. */
  rightInset: number;
  /** Shows a plan (placing, wiring or creating a draft) in the overlay's review card. `ids` fill in with the drafts it writes. */
  onReview: (job: CodeJob | null, ids: string[]) => void;
  /** The review that's open: the drafts in it, which aren't shown once it wrote them. */
  open: { ids: string[]; written: boolean } | null;
  /** Bumps when drafts changed outside the canvas (a review closed). */
  draftsVersion: number;
  /** A message from the command bar about a new component; `onCreating` says it was taken. */
  creating: { text: string; fresh?: boolean } | null;
  onCreating: () => void;
  /** Whether a conversation is open: what's typed in the command bar goes to it. */
  onChat: (state: "open" | "busy" | null) => void;
  /** Where in the command bar the conversation shows. */
  chatSlot: HTMLElement | null;
  /** Where in the inspector the selected part's settings show. */
  settingsSlot: HTMLElement | null;
  /** Words typed over that a language file holds. */
  onWords: (found: WordsFound, typed: string) => void;
  /** Changes in the page that aren't in the code. */
  unsaved: number;
  /** Reads an answer aloud, when voice is on. */
  onSay: (text: string) => void;
};

type View = { x: number; y: number; k: number };
/** A component something new can go around. */
type Spot = { end: End; el: Element };

const REBUILD_DELAY = 400;
const ROOT_STAYS = "This is the root of the page, so it can't be deleted. Select something inside it.";
const IS_LOCKED = "That's locked. Unlock it in Layers first.";
const REFRESH_MS = 700;
const MIN_ZOOM = 0.08;
/** A card's title can be read from here. */
const READABLE = 0.45;
const MAX_ZOOM = 2.5;
// Room for the toolbar above and the command bar below.
const TOP = 72;
const BOTTOM = 136;
const SIDE = 24;

const clamp = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** The component tree, or what you see when the page has no source tags. Rebuilt as the page changes. */
function usePageTree(page: Document): { nodes: MapNode[]; tagged: boolean } {
  const build = () => {
    const components = buildComponentTree();
    return components.length ? { nodes: components, tagged: true } : { nodes: buildUiTree(), tagged: false };
  };
  const [tree, setTree] = useState(() => ({ ...build(), page }));
  useEffect(() => {
    let timer = 0;
    const read = () => setTree({ ...build(), page });
    if (tree.page !== page) read();
    // The overlay lives in a shadow root, so its own updates never reach this observer.
    const observer = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, REBUILD_DELAY);
    });
    observer.observe(page.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);
  return tree;
}

/** Every component name in the tree. */
function componentNamesOf(nodes: MapNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.kind === "component") out.add(n.label);
    componentNamesOf(n.children, out);
  }
  return out;
}

/** Which child of which child leads from `top` to an element; null when it isn't in there. */
function wayTo(el: Element, top: Element): number[] | null {
  const way: number[] = [];
  for (let at: Element | null = el; at !== top; at = at.parentElement) {
    if (!at?.parentElement) return null;
    way.unshift([...at.parentElement.children].indexOf(at));
  }
  return way;
}

/** Bumps when the page's classes, styles, stylesheets or structure change, so visible cards redraw (throttled). */
function usePageVersion(page: Document): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let timer = 0;
    setVersion((v) => v + 1);
    const changed = () => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        setVersion((v) => v + 1);
      }, REFRESH_MS);
    };
    // Something dragged is measured in the page for a moment; that's no change.
    const observer = new MutationObserver(() => isTrying() || changed());
    const win = page.defaultView;
    win?.addEventListener("resize", changed);
    observer.observe(page.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style", "src", "value"],
    });
    // A theme is often a class or an attribute on <html>.
    observer.observe(page.documentElement, { attributes: true });
    // A class that's new to the app gets its styles a moment after it's on the page.
    observer.observe(page.head, { subtree: true, childList: true, characterData: true });
    const styled = (e: Event) => (e.target as Element | null)?.nodeName === "LINK" && changed();
    page.addEventListener("load", styled, true);
    return () => {
      observer.disconnect();
      page.removeEventListener("load", styled, true);
      win?.removeEventListener("resize", changed);
      window.clearTimeout(timer);
    };
  }, [page]);
  return version;
}

/** The page's own background, so a card looks like the page does. */
function pageBackground(page: Document): string {
  for (const el of [page.body, page.documentElement]) {
    const bg = getComputedStyle(el).backgroundColor;
    if (bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) return bg;
  }
  return "#fff";
}

function findNode(nodes: MapNode[], key: string): MapNode | null {
  for (const node of nodes) {
    if (node.key === key) return node;
    const inside = findNode(node.children, key);
    if (inside) return inside;
  }
  return null;
}

type CardProps = {
  card: PlacedCard;
  active: boolean;
  version: number;
  background: string;
  mono: boolean;
  canEnter: boolean;
  onPick: (node: MapNode) => void;
  onEnter: (node: MapNode) => void;
  onToggle: (key: string, open: boolean) => void;
  /** Start dragging a link from this component to another card. */
  onStartLink?: (e: React.PointerEvent, node: MapNode) => void;
  /** Opens the card's menu: add beside, replace, copy, move. */
  onMenu?: (e: React.MouseEvent, node: MapNode) => void;
};

function Card({ card, active, version, background, mono, canEnter, onPick, onEnter, onToggle, onStartLink, onMenu }: CardProps) {
  const { node, folded } = card;
  const count = node.elements.length;
  const inside = node.children.length;
  return (
    <div
      role="treeitem"
      aria-level={card.depth + 1}
      aria-selected={active}
      aria-expanded={inside ? !folded : undefined}
      aria-label={node.label}
      data-card={node.key}
      className={`group absolute flex flex-col overflow-visible rounded-xl border bg-neutral-900 shadow-xl ${active ? "border-amber-400 ring-2 ring-amber-400/60" : "border-white/10 hover:border-white/40"} ${node.hidden ? "opacity-50" : ""}`}
      style={{ left: card.x, top: card.y, width: CARD_W, height: CARD_H }}
      onDoubleClick={() => canEnter && onEnter(node)}
    >
      <div
        className={`flex h-[34px] items-center gap-1.5 border-b border-white/10 rounded-t-[11px] px-2.5 text-xs ${active ? "bg-amber-400/15 text-amber-100" : "text-white/85"}`}
      >
        <button type="button" onClick={() => onPick(node)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
          <span className={`truncate font-medium ${mono ? "font-mono" : ""}`}>{node.label}</span>
          {node.detail && <span className="truncate text-white/55">{node.detail}</span>}
          {node.hidden && <EyeOff size={11} className="shrink-0 text-white/55" aria-label="Hidden" />}
          {count > 1 && <span className="shrink-0 font-mono text-[10px] text-white/50">×{count}</span>}
        </button>
        {inside > 0 && (
          <button
            type="button"
            onClick={() => onToggle(node.key, folded)}
            aria-label={`${folded ? "Show" : "Hide"} the ${inside} part${inside === 1 ? "" : "s"} under ${node.label}`}
            className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[10px] text-white/50 hover:bg-white/10 hover:text-white"
          >
            <ChevronRight size={11} className={folded ? "" : "rotate-90"} />
            {inside}
          </button>
        )}
        {onMenu && (
          <button
            type="button"
            onClick={(e) => onMenu(e, node)}
            onDoubleClick={(e) => e.stopPropagation()}
            aria-label={`Actions for ${node.label}${node.detail && node.kind !== "component" ? ` ${node.detail}` : ""}`}
            aria-haspopup="dialog"
            title={node.kind === "component" ? "Add beside, replace or delete" : "Copy, move or delete"}
            className="shrink-0 rounded p-0.5 text-white/50 hover:bg-white/10 hover:text-white"
          >
            <MoreHorizontal size={14} />
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => onPick(node)}
        title={node.source ? `${node.source.file}:${node.source.line}` : undefined}
        aria-label={`Select ${node.label}`}
        tabIndex={-1}
        className="block w-full overflow-hidden rounded-b-[11px] text-left"
      >
        {node.elements[0] && <Thumbnail el={node.elements[0]} version={version} background={background} />}
      </button>
      {onStartLink && (
        <button
          type="button"
          aria-label={`Drag to link ${node.label}`}
          title="Drag onto another card to use this component there"
          onPointerDown={(e) => onStartLink(e, node)}
          className="absolute -right-2.5 top-[70px] flex h-5 w-5 items-center justify-center rounded-full border border-white/30 bg-neutral-900 text-white/60 opacity-0 transition-opacity hover:border-amber-300 hover:text-amber-300 group-hover:opacity-100"
        >
          <Link2 size={10} />
        </button>
      )}
    </div>
  );
}

/** Long enough for a double-click to enter the card instead of opening it full size. */
const FOCUS_DELAY = 260;
const MODE_KEY = "pe:board";
type Mode = "components" | "elements" | "design";

/** What the Elements view groups by, in this order. Regions (header, main, sections) are layout, not elements. */
const ELEMENT_GROUPS: [string, string[]][] = [
  ["Buttons", ["button"]],
  ["Headings", ["heading"]],
  ["Inputs and controls", ["input", "search", "control"]],
  ["Links", ["link"]],
  ["Images and media", ["media"]],
  ["Cards and list items", ["block"]],
  ["Tables", ["table"]],
];

export default function Canvas({
  selected,
  onPick,
  onSelectElement,
  query,
  onQueryChange,
  onShowPage,
  rightInset,
  onReview,
  open,
  draftsVersion,
  creating,
  onCreating,
  onChat,
  chatSlot,
  settingsSlot,
  onSay,
  onWords,
  unsaved,
}: Props) {
  const page = usePageDocument();
  const { nodes, tagged } = usePageTree(page);
  const version = usePageVersion(page);
  const background = useMemo(() => pageBackground(page), [page]);
  const [entered, setEntered] = useState<string | null>(null);
  const designOn = Boolean(runtimeConfig().designEndpoint);
  // Components: the component tree. Elements: every UI element as its own card, grouped by type.
  // Design: the components and styles the whole project uses, whatever is on this page.
  const [mode, setModeState] = useState<Mode>(() => {
    const saved = readSaved(MODE_KEY);
    return saved === "elements" || (saved === "design" && designOn) ? saved : "components";
  });
  const setMode = (next: Mode) => {
    setModeState(next);
    setEntered(null);
    if (next === "design") {
      setPalette(false);
      setLayers(false);
    }
    save(MODE_KEY, next);
  };
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const viewport = useRef<HTMLDivElement | null>(null);

  // The board's top card: the app itself, a page frame over several roots, or the component you entered.
  const enteredNode = entered ? findNode(nodes, entered) : null;
  useEffect(() => {
    if (entered && !enteredNode) setEntered(null);
  }, [entered, enteredNode]);

  const root = useMemo<MapNode | null>(() => {
    if (mode === "elements") return null;
    if (enteredNode) {
      const el = enteredNode.elements[0];
      return { ...enteredNode, children: el ? filterTree(buildUiTree(el), query) : [] };
    }
    const top = filterTree(nodes, query);
    if (top.length === 0) return null;
    if (top.length === 1) return top[0];
    return { key: "page", label: "Page", kind: "page", elements: [pageDocument().body], source: null, hidden: false, children: top };
    // `version` re-reads the elements of an entered component as the page changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, nodes, enteredNode, query, version]);

  const groups = useMemo(() => {
    if (mode !== "elements") return null;
    // Each element is its own card here: no nesting, no "parts inside".
    const all = flattenUi(filterTree(buildUiTree(), query)).map((n) => ({ ...n, children: [] }));
    return ELEMENT_GROUPS.map(([title, kinds]) => ({ title, nodes: all.filter((n) => kinds.includes(n.kind)) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, nodes, query, version]);

  const selectedPath = useMemo(() => {
    if (!selected) return [];
    if (groups) {
      const hit = groups.flatMap((g) => g.nodes).find((n) => n.elements.includes(selected));
      return hit ? [hit.key] : [];
    }
    return root ? findPath([root], selected) : [];
  }, [root, groups, selected]);
  const selectedKey = selectedPath[selectedPath.length - 1];

  const isOpen = useCallback(
    (node: MapNode, depth: number) =>
      query.trim() !== "" || (toggled.get(node.key) ?? (depth < 2 || selectedPath.includes(node.key))),
    [query, toggled, selectedPath],
  );
  const board = useMemo(() => {
    if (groups) return groups.some((g) => g.nodes.length) ? layoutGroups(groups) : null;
    return root ? layoutBoard(root, isOpen) : null;
  }, [root, groups, isOpen]);
  const viewId = mode === "elements" ? "@elements" : (entered ?? "@top");
  const byKey = useMemo(() => new Map(board?.cards.map((c) => [c.node.key, c]) ?? []), [board]);

  // ── Compose: drafts on the canvas and links between cards ──────────────────
  const composeOn = Boolean(runtimeConfig().composeEndpoint);
  const { drafts, upsert, forget } = useDrafts(draftsVersion);
  const hiddenDrafts = open?.written ? open.ids : [];
  const shownDrafts = drafts.filter((d) => !hiddenDrafts.includes(d.id));
  const chat = useChat();
  const [folded, setFolded] = useState(false);
  const startChat = (near?: string) => {
    openChat(near);
    setFolded(false);
    setPalette(false);
    setLayers(false);
  };
  const [linkMenu, setLinkMenu] = useState<{
    source: End;
    target: End;
    /** The page elements behind them, when both are on the page: the source can move. */
    from?: Element;
    to?: Element;
    at: { x: number; y: number };
  } | null>(null);
  const [linkDrag, setLinkDrag] = useState<{
    source: End;
    el?: Element;
    from: { x: number; y: number };
    to: { x: number; y: number };
  } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const screen = useScreenSize(setNote);
  /** The widths the app's classes go by. */
  const [screens, setScreens] = useState<AppScreens>(STANDARD);
  const [sizing, setSizing] = useState<{ el: Element; only: boolean } | null>(null);
  useEffect(() => {
    if (composeOn) void ask({ action: "screens" }).then((r) => r.ok && r.action === "screens" && setScreens(r));
  }, [composeOn]);
  const laneX = (board?.width ?? 0) + 120;
  const DRAFT_SLOT = 520;
  const draftPos = (i: number) => ({ x: laneX, y: i * (DRAFT_SLOT + DRAFT_GAP) });

  /** A page or draft element as a compose end; draft previews are tagged with their preview file. */
  const endOf = useCallback(
    (el: Element): End | null => {
      const src = sourceOf(el);
      if (!src) return null;
      const label = nameOf(el).replace(/^the /, "");
      const inDraft = draftIdOf(src.file);
      if (inDraft) {
        const d = drafts.find((x) => x.id === inDraft);
        return {
          draftId: inDraft,
          line: src.line,
          column: src.column,
          label: d ? `${label} in ${d.name}` : label,
          draft: true,
        };
      }
      return {
        file: src.file,
        line: src.line,
        column: src.column,
        component: src.component,
        usage: usagesOf(el),
        label,
        element: true,
      };
    },
    [drafts],
  );
  /** The selected element as a link target, when it has a source tag. */
  const selectedEnd = useMemo<End | null>(() => {
    const el = taggedAt(selected);
    const end = el && endOf(el);
    if (!end || "draftId" in end) return end;
    const node = selectedKey ? byKey.get(selectedKey)?.node : undefined;
    return { ...end, label: node?.label ?? end.label, element: node ? node.kind !== "component" : true };
  }, [selected, selectedKey, byKey, endOf]);

  const nearSelected = selectedEnd && "file" in selectedEnd ? selectedEnd.file : undefined;
  useEffect(() => {
    if (!creating) return;
    onCreating();
    if (mode === "design") setMode("components");
    if (!chat || creating.fresh) startChat(nearSelected);
    setFolded(false);
    if (creating.text) tell(creating.text);
    // Once for each request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creating]);

  const endForCard = useCallback(
    (key: string): End | null => {
      if (key.startsWith("draft:")) {
        const d = drafts.find((x) => x.id === key.slice(6));
        return d ? { draftId: d.id, label: d.name, draft: true } : null;
      }
      const node = byKey.get(key)?.node;
      if (!node?.source) return null;
      const element = node.kind !== "component";
      const label = element && node.detail ? `${node.label} “${node.detail.slice(0, 24)}”` : node.label;
      const end = node.elements[0] ? endOf(node.elements[0]) : null;
      return end && { ...end, label, element };
    },
    [byKey, drafts, endOf],
  );

  const toBoard = (clientX: number, clientY: number) => {
    const v = viewRef.current;
    return { x: (clientX - v.x) / v.k, y: (clientY - v.y) / v.k };
  };
  const startLink = (e: React.PointerEvent, source: End, el?: Element) => {
    e.preventDefault();
    e.stopPropagation();
    const at = toBoard(e.clientX, e.clientY);
    setLinkDrag({ source, el, from: at, to: at });
  };
  useEffect(() => {
    if (!linkDrag) return;
    const move = (e: PointerEvent) => setLinkDrag((d) => (d ? { ...d, to: toBoard(e.clientX, e.clientY) } : d));
    const up = (e: PointerEvent) => {
      const source = linkDrag.source;
      setLinkDrag(null);
      const shadow = viewport.current?.getRootNode() as ShadowRoot | Document | undefined;
      const hits = (shadow && "elementsFromPoint" in shadow ? shadow : document).elementsFromPoint(e.clientX, e.clientY);
      const card = hits.map((h) => h.closest("[data-card]")).find(Boolean);
      const key = card?.getAttribute("data-card");
      if (!key) return;
      const target = endForCard(key);
      if (!target) return setNote("That card has no source tag to link to.");
      if ("draftId" in source && "draftId" in target && source.draftId === target.draftId) return;
      setLinkMenu({ source, target, from: linkDrag.el, to: byKey.get(key)?.node.elements[0], at: { x: e.clientX + 8, y: e.clientY + 8 } });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    // The drag's source is fixed once it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(linkDrag), endForCard, byKey]);

  const strip = ({ label: _l, draft: _d, element: _e, ...end }: End) => end;
  /** Runs a compose request that returns a reviewable plan through the review card. */
  const review = (file: string, run: () => ReturnType<typeof compose>, extra: Partial<CodeJob> = {}) => {
    const ids: string[] = [];
    onReview(
      {
        keep: () => edits.keep(),
        ...extra,
        file,
        run: async () => {
          const r = await run();
          if (r.ok && r.action === "plan") {
            ids.push(...r.drafts);
            return r;
          }
          // The code turned out to be a draft's: it's changed already, with nothing to review.
          if (r.ok && r.action === "draft-updated") {
            upsert(r.draft);
            setNote(`Changed ${r.draft.name}.`);
            onReview(null, []);
          }
          return r.ok ? { ok: false as const, error: "Unexpected answer from the dev server." } : r;
        },
      },
      ids,
    );
  };
  const [pagesOpen, setPagesOpen] = useState(false);
  /** A change to the app's pages, looked at first; `then` is the page to open after it. */
  const changePages = (request: Parameters<typeof compose>[0], then?: Omit<Made, "from">) => {
    setPagesOpen(false);
    review("", () => compose(request), then && {
      preview: { off: () => aboutToMake({ ...then, from: location.pathname + location.search + location.hash }), on: notMade },
      afterWrite: async () => {
        const now = made(lastWrite());
        if (now) follow(now);
        return [];
      },
    });
  };
  const addPage = (page: NewPage, path: string, address: string) =>
    changePages({ action: "page", page }, { path, address, name: page.name, what: [`Add the page ${page.name} (`, ")"], undone: `Took back the page ${page.name}` });
  const changePage = ({ address, name }: AppPage, asked: PageAsk, app: AppPages) => {
    if (asked.do === "title") return changePages({ action: "page-title", address, title: asked.title });
    if (asked.do === "address") {
      const { to } = asked;
      const at = movedTo(app, address, to, asked.under);
      return changePages({ action: "page-address", address, to }, at ? { path: pathFor(at, app), address: at, name, what: ["Change the address of ", ` to ${to}`], undone: `Took back the new address of ${name}` } : undefined);
    }
    const gone = { path: pathFor("/", app), address: "/", name, what: ["Delete the page ", ` (${address})`] as [string, string], says: `Deleted the page ${name}`, undone: `Put the page ${name} back` };
    changePages({ action: "page-delete", address, instead: asked.instead }, pageNow(app)?.address === address ? gone : undefined);
  };
  /** The code to change is a draft's: `end` is in one, or is a page component used in one. */
  const changesDraft = (end: End, position: PlacePosition) =>
    "draftId" in end || Boolean(draftIdOf(fileOfEnd(end, position)));
  /** Shows a draft's change. If the code was a project file's after all, its plan is reviewed as usual. */
  const settle = (r: Awaited<ReturnType<typeof compose>>, done: string) => {
    if (r.ok && (r.action === "draft-updated" || r.action === "revise")) {
      upsert(r.draft);
      setNote(done);
      if (r.action === "draft-updated" && r.applyId)
        rememberWrite({ applyId: r.applyId, what: done.replace(/\.$/, ""), endpoint: runtimeConfig().composeEndpoint ?? "" });
    } else if (r.ok && r.action === "plan") {
      setNote(null);
      review(r.file ?? "", async () => r);
    } else setNote(r.ok ? null : r.error);
  };
  const link = async (source: End, target: End, choice: LinkChoice) => {
    setLinkMenu(null);
    if ("draftId" in target || (choice.mode === "place" && changesDraft(target, choice.position))) {
      setNote(`Placing ${source.label} inside ${target.label}…`);
      const r = await compose({
        action: "place",
        source: strip(source),
        target: strip(target),
        position: choice.mode !== "wire" ? choice.position : "inside-end",
      });
      const into = r.ok && r.action === "draft-updated" ? r.draft.name : target.label;
      settle(r, `${into} now renders ${source.label}. It's written with ${into}.`);
      return;
    }
    review(fileOfEnd(target, choice.mode !== "wire" ? choice.position : "inside-end"), () =>
      compose(
        choice.mode !== "wire"
          ? { action: "place", source: strip(source), target: strip(target), position: choice.position }
          : {
              action: "wire",
              source: strip(source),
              target: strip(target),
              behaviour: choice.behaviour,
              request: choice.request,
            },
      ),
    );
  };

  // ── Elements from the palette ──────────────────────────────────────────────
  type Drop = Partial<Insertion> & { anchor: Element; position: PlacePosition; scope: Element };
  /** Where something was just dropped, until the page shows it. */
  const [landing, setLanding] = useState<Insertion | null>(null);
  const [palette, setPalette] = useState(false);
  /** The layers panel; it shares its place with the elements. */
  const [layers, setLayers] = useState(false);
  /** Counts locks and unlocks, which nothing on the page shows. */
  const [, setLocks] = useState(0);
  /** Parts selected besides the main one, for as long as that stays selected. */
  const [others, setOthers] = useState<{ main: Element; more: Element[] } | null>(null);
  const more = others && others.main === selected ? others.more.filter((e) => e.isConnected) : [];
  const [elementRequest, setElementRequest] = useState("");
  const [elementDrag, setElementDrag] = useState<{
    item: PaletteItem;
    size: DropSize;
    carry?: Carry;
    x: number;
    y: number;
    sx: number;
    sy: number;
    flip: boolean;
  } | null>(null);
  const [elementMenu, setElementMenu] = useState<{
    kind: ElementKind;
    label: string;
    anchor: Element;
    draft: boolean;
    at: { x: number; y: number };
  } | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; problems: string[]; go: () => void } | null>(null);
  const dropZone = useRef<DropResolver | null>(null);
  const registerDrop = useCallback((resolve: DropResolver | null) => {
    dropZone.current = resolve;
  }, []);

  /** The root of the component an element belongs to: what a new element's fit is checked in. */
  const componentRoot = (el: Element) => {
    const name = sourceOf(el)?.component;
    let at = el;
    while (at.parentElement && sourceOf(at.parentElement)?.component === name) at = at.parentElement;
    return at;
  };
  /** A draft card's (or full-size view's) outer element, inside its preview. */
  const draftRootEl = (draftId: string, full = false) => {
    const scope = viewport.current?.getRootNode() as ShadowRoot | Document | undefined;
    const at = (within: string) =>
      (scope ?? document)
        .querySelector(`${within} [data-draft-preview="${draftId}"]`)
        ?.shadowRoot?.querySelector("[data-frame] > *") ?? null;
    return (full ? at('[aria-label$=", full size"]') : null) ?? at("[data-card]");
  };

  /** The code place of a drop, as the page has it now. */
  /** Classes and layout of the row a part and what's dropped to its side go in. */
  const rowFor = (drop: Drop, size: DropSize, isBox: boolean) => drop.aside && asideLayout(drop.aside, drop.anchor, drop.position, size, isBox);
  const targetOf = (drop: Drop, anchor = drop.anchor) => {
    const end = endOf(anchor);
    return end && { ...strip(end), ...("file" in end && { tag: drawnBy(anchor) ?? anchor.tagName.toLowerCase() }), outside: drop.outside };
  };
  /** Writes a drop at once. What reaches further than the one place, or doesn't fit, is shown first. */
  const put = (drop: Drop, d: { plan: (target: ComposeEnd) => ReturnType<typeof compose>; what: string; done: string; plain?: string; problems: string[] | null }) => {
    const scope = scopeFor(drop);
    const job = measured(scope, d.problems);
    const copies = drop.copies ?? copiesOf(drop);
    if (drop.line) setLanding(drop as Insertion);
    setNote(null);
    void edits.drop(drop.anchor, {
      ...d,
      plan: async (anchor) => {
        const target = targetOf(drop, anchor);
        return target ? d.plan(target) : { ok: false, error: "That spot has no source tag, so there's nowhere to write it." };
      },
      look: Boolean(d.problems?.length) || copies > 1,
      after: job.afterWrite,
      settled: () => setLanding((l) => (l === drop ? null : l)),
      review: (plan) => {
        const issues = [...plan.review.issues];
        if (copies > 1 && !plan.note)
          issues.push({ severity: "warning", message: `This code shows in ${copies} places on the page, so all of them change.` });
        if (plan.files.length > 1) issues.push({ severity: "warning", message: `It changes ${plan.files.length} files.` });
        review(plan.file ?? "", async () => ({ ...plan, review: { ...plan.review, issues } }), job);
      },
    });
  };

  /** A new element for a place: its look, and the row it goes in. */
  const elementFor = (kind: ElementKind, drop: Drop) => {
    const near =
      drop.position === "before" || drop.position === "after"
        ? [drop.anchor, ...Array.from(drop.anchor.parentElement?.children ?? [])]
        : Array.from(drop.anchor.children);
    const { matched, ...spec } = matchStyle(kind, near, [drop.scope, pageDocument()]);
    // Vertical spacing follows the new neighbours, not the element whose look it copies.
    const { free } = drop;
    const aside = rowFor(drop, ELEMENT_SIZE[kind], false);
    const spacing = free ? undefined : aside ? "" : spacingAt(drop.anchor, drop.position);
    if (free) spec.className = atPosition(classesOf(spec).join(" "), free.classes);
    else if (spacing !== undefined) spec.className = respace(classesOf(spec).join(" "), spacing);
    return { spec, matched, free, aside };
  };
  /** A part for a new place: its row, its spacing, and what would go wrong. Null problems: they can't be told. */
  const partFor = (el: Element, drop: Drop, copy?: boolean, took?: (place: Rect) => void) => {
    const { free } = drop;
    const aside = rowFor(drop, sizeOf(el), !LEAF.has(el.tagName.toUpperCase()));
    const spacing = free ? undefined : aside ? "" : spacingAt(drop.anchor, drop.position, el);
    const sameTree = el.getRootNode() === drop.anchor.getRootNode();
    const problems = sameTree && !el.contains(drop.anchor) ? checkMove(el, drop.anchor, drop.position, scopeFor(drop), { copy, spacing, free, aside, took }) : null;
    return { free, aside, spacing, problems };
  };
  /** A component from the palette: measured as it is on the page, else as a box of its size. */
  const componentAt = (el: Element | null, label: string, drop: Drop, size: DropSize, took?: (place: Rect) => void) => {
    const { free } = drop;
    const aside = rowFor(drop, size, true);
    const known = el && el.getRootNode() === drop.anchor.getRootNode();
    const problems =
      free || !known
        ? checkBox(drop.anchor, drop.position, size, scopeFor(drop), label, { free, aside, took })
        : checkMove(el, drop.anchor, drop.position, scopeFor(drop), { copy: true, aside, took });
    // A box says where it goes, but not how what's in it adapts to the width there.
    return { aside, problems: free || known ? problems : null };
  };
  const addElement = async (kind: ElementKind, drop: Drop) => {
    setElementMenu(null);
    if (drop.refused) return setNote(`${drop.why}. Try another place.`);
    const end = endOf(drop.anchor);
    if (!end) return setNote("That spot has no source tag, so there's nowhere to write the element.");
    const request = elementRequest.trim() || undefined;
    const { spec, matched, free, aside } = elementFor(kind, drop);
    const where = free
      ? "in"
      : drop.aside
        ? sideOf(drop).toLowerCase()
        : { before: "before", after: "after", "inside-start": "at the start of", "inside-end": "at the end of" }[drop.position];
    const what = `${kindLabel(kind)} ${where} ${end.label}`;
    const body = {
      action: "element" as const,
      element: spec,
      target: targetOf(drop)!,
      position: drop.position,
      free,
      aside,
      request,
      label: end.label,
    };
    const plain =
      runtimeConfig().tailwind === false
        ? " It has the page's plain look: select it and say how it should look."
        : matched
          ? " It copies the look of a similar element on the page."
          : "";
    const add = (problems: string[] | null) =>
      put(drop, { plan: (target) => compose({ ...body, target }), what: `Added the ${what}`, done: `Added the ${what}.`, plain, problems });

    if (changesDraft(end, drop.position)) {
      if (request) {
        setNote(`The AI is adding the ${what}…`);
        return settle(await compose(body), `Added the ${what}.`);
      }
      const problems = await checkFit(drop.anchor, drop.position, spec, drop.scope, free, aside);
      const go = () => {
        setConfirm(null);
        add(null);
      };
      return problems.length ? setConfirm({ title: `The ${what} doesn't fit`, problems, go }) : go();
    }

    const scope = scopeFor(drop);
    if (request) return review(fileOfEnd(end, drop.position), () => compose(body), measured(scope, null));
    add(await checkFit(drop.anchor, drop.position, spec, scope, free, aside));
  };

  /** What a palette component is: where its code comes from, and the element it shows as now. */
  const paletteSource = (key: string): { source: End; el: Element | null } | null => {
    if (key.startsWith("draft:")) {
      const d = drafts.find((x) => x.id === key.slice(6));
      return d ? { source: { draftId: d.id, label: d.name, draft: true }, el: draftRootEl(d.id) } : null;
    }
    const picked = components.get(key);
    const end = picked && endOf(picked.el);
    return end ? { source: { ...end, label: picked.label }, el: picked.el } : null;
  };
  /** What a palette item is as HTML, for where it may go. */
  const carried = (item: PaletteItem): Carry | undefined => {
    if ("kind" in item) return carryOf(item.kind);
    const from = paletteSource(item.key);
    if (!from?.el) return undefined;
    // It would render itself, forever. A draft can be put on the page it's shown over.
    return { ...carryOf(from.el), own: "draftId" in from.source ? undefined : from.el };
  };
  /** A component or draft dropped into a full-size view. */
  const [already, setAlready] = useState<{ label: string; move: () => void; copy: () => void } | null>(null);
  const placeComponent = (key: string, drop: Drop, size: DropSize, asked = false) => {
    if (drop.refused) return setNote(`${drop.why}. Try another place.`);
    const from = paletteSource(key);
    const target = endOf(drop.anchor);
    if (!from || !target) return setNote("That can't be placed there.");
    const { source, el } = from;
    const beside = drop.position === "before" || drop.position === "after";
    // It would render itself, forever.
    if (!("draftId" in source) && el?.contains(beside ? drop.anchor.parentElement : drop.anchor))
      return setNote(`${source.label} can't go inside itself.`);
    const { free } = drop;
    // It's on the page already: dropping it may mean moving it, so ask instead of quietly adding a second one.
    if (!asked && el && !("draftId" in source) && !changesDraft(target, drop.position))
      return setAlready({
        label: source.label,
        move: () => void moveElement(el, drop, { label: source.label }),
        copy: () => placeComponent(key, drop, size, true),
      });
    const { aside, problems } = componentAt(el, source.label, drop, size);
    const what = `Added ${source.label} ${drop.aside ? sideOf(drop).toLowerCase() : "to"} ${target.label}`;
    const go = (problems: string[] | null) =>
      put(drop, {
        plan: (target) => compose({ action: "place", source: strip(source), target, position: drop.position, free, aside }),
        what,
        done: `${what}.`,
        problems,
      });
    if (changesDraft(target, drop.position) && problems?.length)
      return setConfirm({
        title: `${source.label} doesn't fit there`,
        problems,
        go: () => {
          setConfirm(null);
          go(null);
        },
      });
    go(problems);
  };

  /** Beside a component's outer element, the layout to check is the parent's. */
  const scopeFor = (drop: Drop) => {
    const beside = drop.position === "before" || drop.position === "after";
    const holder = beside && componentRoot(drop.anchor) === drop.anchor ? taggedAt(drop.anchor.parentElement) : null;
    return holder ? componentRoot(holder) : drop.scope;
  };
  /** The file to name while a plan is made: the parent's when the change goes beside a component. */
  const fileOfEnd = (end: End, position: PlacePosition) =>
    "draftId" in end ? "" : ((position === "before" || position === "after") && end.usage?.[0].file) || end.file;
  /** The fit, measured before writing (`problems`, when known) and again on the reloaded page. */
  const measured = (scope: Element, problems: string[] | null): Partial<CodeJob> => {
    const scopeId = scope.getAttribute(POINT_EDIT.attr);
    const before = layoutIssues(scope);
    return {
      afterWrite: async () => {
        const now = scopeId ? pageDocument().querySelector(`[${POINT_EDIT.attr}="${CSS.escape(scopeId)}"]`) : null;
        return now ? [...layoutIssues(now)].filter((i) => !before.has(i)) : [];
      },
      layout: problems
        ? {
            id: "layout",
            label: "Fits",
            status: problems.length ? "fail" : "pass",
            problems,
            note: "Measured in the page before writing",
          }
        : undefined,
    };
  };

  /** How many places an item goes earlier or later when it's dropped by another of its list; null when it isn't. */
  const withinList = (el: Element, anchor: Element, position: PlacePosition): number | null => {
    if (el === anchor || el.parentElement !== anchor.parentElement || (position !== "before" && position !== "after")) return null;
    if (el.getAttribute(POINT_EDIT.attr) !== anchor.getAttribute(POINT_EDIT.attr)) return null;
    const [from, there] = [edits.itemOf(el), edits.itemOf(anchor)];
    if (!from || !there) return null;
    const to = there.index + (position === "after" ? 1 : 0);
    return (to > from.index ? to - 1 : to) - from.index;
  };

  /** Moves or copies an existing element: the JSX goes where the line showed, with spacing that fits there. */
  const moveElement = async (
    el: Element,
    drop: Drop,
    options: { copy?: boolean; request?: string; label?: string } = {},
  ) => {
    const { copy, request } = options;
    const by = copy ? null : withinList(el, drop.anchor, drop.position);
    if (by !== null) return by ? edits.stepItem(el, by) : setNote("It's already there.");
    if (drop.refused) return setNote(`${drop.why}. Try another place.`);
    const source = endOf(el);
    const target = endOf(drop.anchor);
    if (!source || !target) return setNote("That part has no source tag, so its code can't be moved.");
    const { free, aside, spacing, problems } = partFor(el, drop, copy);
    const label = options.label ?? nameOf(el).replace(/^the /, "");
    const find = refind(el);
    const run = (to: ComposeEnd = targetOf(drop)!): ReturnType<typeof compose> => {
      // Drops before this one may have moved its code.
      const again = find();
      const now = again && endOf(again);
      if (!now) return Promise.resolve({ ok: false, error: "That part was just redrawn. Move it again." });
      return compose({
        action: "move",
        source: { ...strip(now), ...("file" in source && { tag: drawnBy(el) ?? el.tagName.toLowerCase() }) },
        target: to,
        position: drop.position,
        free,
        aside,
        copy,
        spacing,
        request,
        label,
        // Beside a component, or into it: its name. Beside an element: the element's.
        near:
          drop.anchor === componentRoot(drop.anchor)
            ? ("component" in target && target.component) || undefined
            : `the ${nameOf(drop.anchor).replace(/^the /, "")}`,
      });
    };
    const left = el.parentElement;
    const beside = drop.position === "before" || drop.position === "after";
    const rest = left?.textContent?.replace(el.textContent ?? "", "").trim();
    const empties = !copy && left && (beside ? drop.anchor.parentElement : drop.anchor) !== left && left.children.length === 1 && !rest;
    const what = `${copy ? "Copied" : "Moved"} the ${label}`;
    const done = `${what}.${empties ? ` The ${nameOf(left).replace(/^the /, "")} it was in is empty now.` : ""}`;
    const go = (problems: string[] | null) => put(drop, { plan: run, what, done, problems });
    const scope = scopeFor(drop);
    if (changesDraft(target, drop.position)) {
      if (request) {
        setNote(`The AI is adapting the ${label}…`);
        return settle(await run(), done);
      }
      const start = () => {
        setConfirm(null);
        go(null);
      };
      return problems?.length ? setConfirm({ title: `The ${label} doesn't fit there`, problems, go: start }) : start();
    }
    if (request) return review(fileOfEnd(target, drop.position), () => run(), measured(scope, null));
    go(problems);
  };

  /** What a drag asks while it's over a screen. */
  const check: DropCheck = {
    reach: async (parts, holders) => {
      const end = (el: Element) => {
        const at = endOf(el);
        return at && strip(at);
      };
      const [sources, targets] = [parts.map(end), holders.map(end)];
      // A place whose code isn't known is left out, and its answer with it.
      const known = targets.flatMap((t, i) => (t ? [{ t, i }] : []));
      if (sources.some((s) => !s) || !known.length) return [];
      const r = await compose({ action: "reach", sources: sources as ComposeEnd[], targets: known.map((k) => k.t) });
      const out: (string | null)[] = holders.map(() => null);
      if (r.ok && r.action === "reach") known.forEach(({ i }, n) => (out[i] = r.why[n]?.replace(/\.$/, "") ?? null));
      return out;
    },
    fit: async (at, moving) => {
      let place: Rect | null = null;
      const took = (p: Rect) => (place = p);
      let problems: string[] | null = null;
      const item = elementDrag?.item;
      if (moving) problems = tryOut(() => partFor(moving, at, false, took)).problems;
      else if (item && "kind" in item) {
        const { spec, free, aside } = tryOut(() => elementFor(item.kind, at));
        problems = await checkFit(at.anchor, at.position, spec, scopeFor(at), free, aside, took);
      } else if (item && elementDrag) {
        const from = paletteSource(item.key);
        if (from) problems = tryOut(() => componentAt(from.el, from.source.label, at, elementDrag.size, took)).problems;
      }
      // Another place in its own list is only another order.
      const reorder = moving && withinList(moving, at.anchor, at.position) !== null;
      return { place, problems: reorder ? [] : (problems ?? []) };
    },
  };
  /** Several parts to one place, in one change. */
  const moveParts = (parts: Element[], drop: Drop) => {
    if (parts.length < 2) return void moveElement(parts[0], drop);
    if (drop.refused) return setNote(`${drop.why}. Try another place.`);
    const find = refind(drop.anchor);
    const aside = rowFor(drop, sizeOf(parts[0]), !LEAF.has(parts[0].tagName.toUpperCase()));
    const spacing = aside ? "" : spacingAt(drop.anchor, drop.position, parts[0]);
    setNote(null);
    edits.moveAll(
      parts,
      () => {
        const anchor = find();
        const to = anchor && targetOf(drop, anchor);
        return to ? { to, position: drop.position, spacing, aside } : null;
      },
      measured(scopeFor(drop), null).afterWrite,
    );
  };
  /** A click on a part, or one more with Shift or Cmd/Ctrl; again takes it out. */
  const selectPart = (el: Element, add = false) => {
    const part = taggedAt(el);
    const main = taggedAt(selected);
    // One screen's parts go together, and never what holds them.
    const screen = openDraft ? draftRootEl(openDraft.id, true) : focusEl;
    if (!add || !part || !main || part === screen || main === screen || !main.isConnected) {
      setOthers(null);
      return onSelectElement(el);
    }
    const all = [main, ...more.map((e) => taggedAt(e)!)];
    const rest = all.filter((e) => e !== part && !e.contains(part) && !part.contains(e));
    const next = all.includes(part) ? rest : [part, ...rest];
    if (!next.length) return;
    setOthers({ main: next[0], more: next.slice(1) });
    onSelectElement(next[0]);
  };

  const [sharing, setSharing] = useState<Draft | null>(null);
  /** What's selected and open, for after the page has redrawn. */
  const place = useRef<{ selected: Element | null; focus: { key: string; el: Element } | null }>({ selected: null, focus: null });
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const edits = useEdits({
    endOf: (el) => {
      const end = endOf(el);
      return end && strip(end);
    },
    componentRoot,
    upsert,
    onSelect: onSelectElement,
    hold: () => {
      const { selected: was, focus: open } = place.current;
      const [same, alike] = was ? [refind(was), refind(was, false)] : [];
      const screen = open && refind(open.el, false);
      const within = open && was && was !== open.el ? wayTo(was, open.el) : null;
      return () => {
        const { selected: now, focus: still } = place.current;
        const el = open && still === open && !open.el.isConnected ? screen!() : null;
        if (el) setFocus({ key: open!.key, el });
        // Only what the page made anew: something else may be selected by now.
        if (was && now === was && !was.isConnected) {
          // A box that became a form is another tag, in the same place.
          const top = el ?? (open?.el.isConnected ? open.el : null);
          const there = within && top ? within.reduce<Element | undefined>((at, i) => at?.children[i], top) : undefined;
          const again = same!() ?? alike!() ?? (there?.hasAttribute(POINT_EDIT.attr) ? there : null);
          if (again) onSelectElement(again);
        }
      };
    },
    say: setNote,
    onConfirm: setDeletion,
    onWords,
    onOnlyHere: (el, from, to) =>
      change(
        el,
        (part) => {
          const [target, owner] = [endOf(part), endOf(componentRoot(part))];
          return target && owner ? { action: "text-here", target: strip(target), owner: strip(owner), from, to } : null;
        },
        `change “${from.slice(0, 40)}” in one place`,
        "Changed the text only here.",
      ),
    onDraftGone: (id) => {
      forget(id);
      setDraftOpen((open) => (open === id ? null : open));
    },
  });
  /** A change to the code that can go over several files: those are looked at before they're written. */
  const change = (el: Element, request: (el: Element) => ComposeRequest | null, what: string, done: string) => {
    setNote(null);
    const job = measured(componentRoot(el), null);
    edits.drop(el, {
      plan: async (part) => {
        const body = request(part);
        return body ? compose(body) : { ok: false, error: "That part has no source tag, so its code can't be changed." };
      },
      what,
      done,
      after: job.afterWrite,
      settled: () => {},
      review: (plan) => review(plan.file, async () => plan, job),
    });
  };
  /** Parts that get a component of their own, once it has a name. */
  const [making, setMaking] = useState<Element[] | null>(null);
  const makeComponent = ([first, ...rest]: Element[], name: string) =>
    change(
      first,
      (part) => {
        const [target, ...also] = [part, ...rest].map((e) => (e.isConnected ? endOf(e) : null));
        return target && also.every(Boolean) ? { action: "extract", target: strip(target), also: also.map((e) => strip(e!)), name } : null;
      },
      `make the component ${name}`,
      `Made ${name}. It's under Components now, to use again.`,
    );
  /** The outer element of what the page starts from: nothing on the page renders it, so it can't go. */
  const isPageRoot = (el: Element) => !taggedAt(el.parentElement) && !draftIdOf(sourceOf(el)?.file);

  /** How many times a linked card's component is on the page, when it can move to the target card; else 0. */
  const movable = ({ from, to }: NonNullable<typeof linkMenu>) => {
    if (!from || !to || from.contains(to) || isPageRoot(from)) return 0;
    return Math.max(1, [...byKey.values()].find(({ node }) => node.elements[0] === from)?.node.elements.length ?? 1);
  };

  const [tidying, setTidying] = useState(false);
  const tidy = async (root: Element) => {
    const end = endOf(root);
    if (!end) return setNote("That component has no source tag.");
    const problems = [...layoutIssues(root)];
    if (!("draftId" in end)) {
      const target = strip(end);
      return review(end.file, () => compose({ action: "tidy", target, problems }), measured(root, null));
    }
    setTidying(true);
    setNote("The AI is tidying the layout…");
    const r = await compose({ action: "tidy", target: strip(end), problems });
    setTidying(false);
    if (r.ok && r.action === "revise") {
      upsert(r.draft);
      setNote(`Tidied: ${r.draft.summary}`);
    } else setNote(r.ok ? null : r.error);
  };

  // ── Card menus: add beside, replace, copy to, move to ──────────────────────
  const [cardMenu, setCardMenu] = useState<{ el: Element; end: End; actions: CardAction[]; at: { x: number; y: number } } | null>(
    null,
  );
  const components = useMemo(() => {
    const seen = new Map<string, { label: string; el: Element }>();
    for (const n of flattenUi(nodes)) {
      const key = n.source && `${n.source.file}#${n.source.component}`;
      if (key && n.kind === "component" && n.elements[0] && !seen.has(key)) seen.set(key, { label: n.label, el: n.elements[0] });
    }
    return seen;
  }, [nodes]);
  /** The page for the AI, as it is now: the components something can go around. Its places refer to them by index. */
  const readPage = (): Page<Spot> => {
    const el = taggedAt(selected);
    const found = flattenUi(nodes)
      // Copies made from a list share one line of code, so nothing can go beside just one of them.
      .filter((n) => n.kind === "component" && !n.hidden && n.elements.length === 1)
      .flatMap((n) => {
        const root = n.elements[0];
        const end = endOf(root);
        if (!end || "draftId" in end) return [];
        const inside = sourceOf(taggedAt(root.parentElement) ?? root)?.component;
        const spot: ComposeSpot = {
          label: n.label,
          inside: inside === n.label ? undefined : inside,
          text: (root as HTMLElement).innerText?.slice(0, 160),
          places: placesFor({ ...end, element: false }).map(([position]) => position),
          file: end.file,
        };
        return [{ end: { ...end, label: n.label }, el: root, spot }];
      })
      .slice(0, 60);
    return {
      spots: found.map((f) => f.spot),
      at: (i) => found[i],
      // The innermost component around what's selected.
      on: el ? found.filter((f) => f.el.contains(el)).at(-1)?.spot.label : undefined,
      // Not the app's root: its file is often outside the folder components are kept in.
      fileFor: ({ end }) => ("file" in end && end.usage?.length ? end.file : undefined),
      layoutFor: ({ el }, position) => layoutAt(el, position, (e) => found.find((f) => f.el === e)?.spot.label),
    };
  };
  /** A finished draft whose place is picked by clicking a card. */
  const [picking, setPicking] = useState<End | null>(null);
  const pickPlace = (source: End) => {
    setPicking(source);
    setNote(`Click the card ${source.label} goes next to or into. Esc keeps it as a draft.`);
  };
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setPicking(null);
      setNote(`${picking.label} stays a draft.`);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [picking]);
  const placeDrafted = (draft: Draft, to: Destination<Spot>) => {
    const source: End = { draftId: draft.id, label: draft.name, draft: true };
    if (to === "draft")
      return setNote(`Drafted ${draft.name}. Drag its handle onto a card, or use its Link to, to put it on the page.`);
    if (to === "pick") return pickPlace(source);
    const { at, position } = to;
    setNote(null);
    // The page may have re-rendered since: then there's nothing to measure, but the place in the code still holds.
    const scope = at.el.isConnected ? scopeFor({ anchor: at.el, position, scope: componentRoot(at.el) }) : null;
    review(
      fileOfEnd(at.end, position),
      () => compose({ action: "place", source: strip(source), target: strip(at.end), position }),
      { ...(scope ? measured(scope, null) : {}), elsewhere: () => pickPlace(source) },
    );
  };
  // What the conversation led to: the draft shows up, and the diff that places it opens.
  const todo = chat?.todo;
  const lastPlace = useRef<{ id: string; to: Destination<Spot> } | null>(null);
  const reopen = useRef<typeof lastPlace.current>(null);
  const tell = (text: string | null) => {
    // An open diff would hide the answer, and has the old code if this changes the draft.
    if (open?.ids.length && !open.written) {
      if (lastPlace.current && open.ids.includes(lastPlace.current.id)) reopen.current = lastPlace.current;
      onReview(null, []);
    }
    setFolded(false);
    void sendLine(text, readPage());
  };
  /** What needs the room more than the conversation: an open diff, or the cards to pick from. */
  const roomNeeded = open !== null || picking !== null;
  useEffect(() => {
    if (!todo) return;
    chatDone();
    const { draft } = todo;
    upsert(draft);
    setFocus(null);
    // Changed while its diff was open: it opens again, with the new code.
    const to = (todo.to as Destination<Spot> | undefined) ?? (reopen.current?.id === draft.id ? reopen.current.to : undefined);
    reopen.current = null;
    if (to) lastPlace.current = { id: draft.id, to };
    // Picking needs the page's cards in view, not the draft.
    if (to !== "pick") setReveal(draft.id);
    if (to) placeDrafted(draft, to);
    // Once for each thing to do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todo]);
  // Written: it's a component of the page now, and the conversation is over.
  const chatWritten = Boolean(chat?.draftId && hiddenDrafts.includes(chat.draftId));
  useEffect(() => {
    if (chatWritten) closeChat();
  }, [chatWritten]);
  const chatState = chat && mode !== "design" ? (chat.busy ? "busy" : "open") : null;
  useEffect(() => onChat(chatState), [chatState, onChat]);
  useEffect(() => () => onChat(null), [onChat]);
  // The AI's lines that came since this opened, not the ones that were there.
  const lineCount = chat?.lines.length ?? 0;
  const heard = useRef(lineCount);
  useEffect(() => {
    const line = lineCount > heard.current ? chat?.lines.at(-1) : undefined;
    heard.current = lineCount;
    if (line?.role === "assistant") onSay(line.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineCount]);

  const menuPicks = (): { components: Pick[]; targets: Pick[] } => {
    const draftPicks = shownDrafts.map((d) => ({
      key: `draft:${d.id}`,
      label: d.name,
      draft: true,
      places: placesFor({ draftId: d.id, label: d.name }),
    }));
    const pagePicks = [...components].flatMap(([key, { label, el }]) => {
      const end = endOf(el);
      return end ? [{ key, label, draft: false, places: placesFor({ ...end, element: false }) }] : [];
    });
    const own =
      cardMenu && components.get(cardMenu.end && "file" in cardMenu.end ? `${cardMenu.end.file}#${cardMenu.end.component}` : "");
    // The component itself, and the app that holds it, can't go beside or inside it.
    const usable = pagePicks.filter(
      (p) => !components.get(p.key)!.el.contains(own?.el ?? cardMenu?.el ?? null) && components.get(p.key)!.el !== own?.el,
    );
    return { components: [...draftPicks, ...usable], targets: [...pagePicks, ...draftPicks] };
  };
  const menuPlaces = (node: MapNode) => {
    const end = node.elements[0] && endOf(node.elements[0]);
    return end ? placesFor({ ...end, element: node.kind !== "component" }) : [];
  };
  const openMenu = (e: React.MouseEvent, el: Element, label: string, actions: CardAction[]) => {
    const end = endOf(el);
    if (!end) return setNote("That card has no source tag, so its code can't be changed.");
    const r = e.currentTarget.getBoundingClientRect();
    setCardMenu({ el, end: { ...end, label, element: actions.includes("copy") }, actions, at: { x: r.left, y: r.bottom + 6 } });
  };
  const chooseFromMenu = (choice: CardChoice) => {
    const menu = cardMenu;
    setCardMenu(null);
    if (!menu) return;
    const draftId = choice.key.startsWith("draft:") ? choice.key.slice(6) : null;
    if (choice.action === "bring") {
      // Move a component that's on the page to this card: its use in the code moves, so there's still one.
      const from = components.get(choice.key)?.el;
      if (!from) return setNote("That component isn't showing right now.");
      if (from === menu.el || from.contains(menu.el)) return setNote("It can't move next to or into itself.");
      const name = components.get(choice.key)?.label;
      return void moveElement(from, { anchor: menu.el, position: choice.position, scope: menu.el }, { label: name });
    }
    if (choice.action === "copy" || choice.action === "move") {
      const anchor = draftId ? draftRootEl(draftId) : components.get(choice.key)?.el;
      if (!anchor) return setNote("That component isn't showing right now.");
      return void moveElement(
        menu.el,
        { anchor, position: choice.position, scope: anchor },
        { copy: choice.action === "copy", request: choice.request },
      );
    }
    const picked = draftId ? null : components.get(choice.key);
    const source: End | null = draftId
      ? { draftId, label: drafts.find((d) => d.id === draftId)?.name ?? "Draft", draft: true }
      : picked
        ? { ...endOf(picked.el)!, label: picked.label }
        : null;
    if (!source) return;
    if (choice.action === "add") return void link(source, menu.end, { mode: "place", position: choice.position });
    review(fileOfEnd(menu.end, "after"), () => compose({ action: "replace", source: strip(source), target: strip(menu.end) }));
  };

  /** The size looked at, and whether a dragged size is for it only: what was picked, else as the part has it already. */
  const sizedPart = taggedAt(selected);
  // A draft is drawn in this window, whatever size the page is shown at.
  const sizeHere = screens.why ? undefined : sizeAt(sizesOf(screens), (sizedPart?.ownerDocument.defaultView ?? pageWindow()).innerWidth);
  const onlyHere = Boolean(sizeHere && sizedPart && (sizing?.el === sizedPart ? sizing.only : differs(sizedOf(sizedPart), screens)));

  /** Moving and tidying for an open full-size view. */
  const toolsFor = (root: Element | null | undefined, draft?: Draft): PartTools | undefined => {
    if (!composeOn) return undefined;
    const part = taggedAt(selected);
    const inside = Boolean(root && part && part !== root && root.contains(part));
    // A draft's outer element is the draft.
    const locked = [part, ...more].some((e) => lockedAt(e));
    const loose = !locked && (inside || Boolean(part && part === root && !draft && !isPageRoot(part)));
    const all = part ? [part, ...more] : [];
    const several = more.length > 0;
    /** The layout before, to compare with once it's changed. */
    const check = () => measured(componentRoot(all[0].parentElement ?? all[0]), null).afterWrite;
    return {
      more,
      locked,
      onGroup: inside && !locked ? () => edits.group(all, check()) : null,
      onUngroup: inside && !locked && !several && canUngroup(part!) && !usagesOf(part!) ? () => edits.ungroup(part!, check()) : null,
      onRepeat: loose && (several || !edits.itemOf(part!)) ? () => edits.repeat(all) : null,
      onMake: inside && !locked && !draft && !(usagesOf(part!) && !several) ? () => setMaking(all) : null,
      onDuplicate: loose ? () => (several ? edits.duplicateAll(all) : edits.duplicate(part!)) : null,
      onDelete: draft && !inside ? () => edits.removeDraft(draft) : loose ? () => (several ? edits.removeAll(all) : edits.remove(part!)) : null,
      whole: inside ? null : (draft?.name ?? (root && usagesOf(root) ? sourceOf(root)!.component : null) ?? null),
      onText: edits.retype,
      onResize: edits.resize,
      sizing: { screens, only: onlyHere ? sizeHere : undefined },
      say: setNote,
      // A free position has no earlier or later.
      canStep: (by) => Boolean(inside && !locked && !several && !isPlacedFreely(part!) && stepFrom(part!, by)),
      onStep: (by) => {
        const to = stepFrom(part!, by);
        const places = to && withinList(part!, to.anchor, to.position);
        if (places) edits.stepItem(part!, places);
        else if (to && root) void moveElement(part!, { ...to, scope: root });
      },
      onSend: inside && !locked && !several ? (e) => openMenu(e, part!, nameOf(part!).replace(/^the /, ""), ["copy", "move"]) : null,
      onTidy: () => root && void tidy(root),
      tidying,
    };
  };

  /** A click on a palette tile (or Enter): add it to the open draft, else to the selected card or part. */
  const pickItem = (item: PaletteItem) => {
    if ("kind" in item) return pickElement(item.kind);
    const source = paletteSource(item.key)?.source;
    const d = draftOpen && drafts.find((x) => x.id === draftOpen);
    const target: End | null = d ? { draftId: d.id, label: d.name, draft: true } : selected && endOf(selected);
    if (!source || !target) return setNote(`Select a card first, or drag ${item.label} where it goes.`);
    setLinkMenu({ source, target, at: { x: 270, y: 110 } });
  };
  const pickElement = (kind: ElementKind) => {
    if (draftOpen) {
      // A part selected in it: around that. Else in the draft itself.
      const root = draftRootEl(draftOpen, true);
      const part = taggedAt(selected);
      if (root && part && part !== root && root.contains(part)) {
        const end = endOf(part);
        if (end) return setElementMenu({ kind, label: end.label, anchor: part, draft: false, at: { x: 270, y: 110 } });
      }
      const d = drafts.find((x) => x.id === draftOpen);
      if (root && d) return setElementMenu({ kind, label: d.name, anchor: root, draft: true, at: { x: 270, y: 110 } });
    }
    if (!selected) return setNote(`Select a card or a part first, or drag the ${kindLabel(kind).toLowerCase()} where it goes.`);
    const end = endOf(selected);
    if (!end) return setNote("That part has no source tag to add to.");
    setElementMenu({ kind, label: end.label, anchor: selected, draft: false, at: { x: 270, y: 110 } });
  };

  useEffect(() => {
    if (!elementDrag) return;
    const { item, size, carry } = elementDrag;
    const move = (e: PointerEvent) => setElementDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY, flip: e.altKey } : d));
    const { sx, sy } = elementDrag;
    const up = (e: PointerEvent) => {
      setElementDrag(null);
      // Barely moved: a click, which adds to what's selected.
      if (Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return pickItem(item);
      const drop = dropZone.current?.(e.clientX, e.clientY, { size, carry, flip: e.altKey });
      if (drop) return void ("kind" in item ? addElement(item.kind, drop) : placeComponent(item.key, drop, size));
      const shadow = viewport.current?.getRootNode() as ShadowRoot | Document | undefined;
      const hits = (shadow && "elementsFromPoint" in shadow ? shadow : document).elementsFromPoint(e.clientX, e.clientY);
      const key = hits
        .map((h) => h.closest("[data-card]"))
        .find(Boolean)
        ?.getAttribute("data-card");
      if (!key) return;
      const at = { x: e.clientX + 8, y: e.clientY + 8 };
      if (!("kind" in item)) {
        const source = paletteSource(item.key)?.source;
        const target = endForCard(key);
        if (source && target) setLinkMenu({ source, target, at });
        return;
      }
      const { kind } = item;
      if (key.startsWith("draft:")) {
        const root = draftRootEl(key.slice(6));
        const d = drafts.find((x) => x.id === key.slice(6));
        if (root && d) setElementMenu({ kind, label: d.name, anchor: root, draft: true, at });
        return;
      }
      const node = byKey.get(key)?.node;
      const anchor = node?.elements[0];
      const end = anchor && endOf(anchor);
      if (!anchor || !end) return setNote("That card has no source tag to add to.");
      setElementMenu({ kind, label: node.kind === "component" ? node.label : end.label, anchor, draft: false, at });
    };
    // Heard first: letting go over a resize handle would stop there.
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, { once: true, capture: true });
    const free = onEscape(() => setElementDrag(null));
    return () => {
      free();
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
    };
    // The dragged kind is fixed once it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(elementDrag)]);

  // The palette sits on the left; full-size views make room for it.
  const paletteW = palette || layers ? 252 : 0;
  // So does the toolbar on top, which wraps in a narrow window.
  const toolbar = useRef<HTMLDivElement | null>(null);
  const [top, setTop] = useState(TOP);
  useLayoutEffect(() => {
    const el = toolbar.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setTop(Math.max(TOP, el.offsetTop + el.offsetHeight + 8)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const area = useCallback(
    () => ({
      left: SIDE + paletteW,
      top,
      width: window.innerWidth - SIDE * 2 - rightInset - paletteW,
      height: window.innerHeight - top - BOTTOM,
    }),
    [rightInset, paletteW, top],
  );

  const fit = useCallback(() => {
    if (!board) return;
    const a = area();
    const w = shownDrafts.length ? laneX + DRAFT_W : board.width;
    const h = Math.max(board.height, shownDrafts.length * (DRAFT_SLOT + DRAFT_GAP));
    const k = clamp(Math.min(1, a.width / w, a.height / h));
    // Too small to read: a search shows its first match instead of every way to it.
    const q = query.trim().toLowerCase();
    const hit = q && k < READABLE ? board.cards.find((c) => c.node.label.toLowerCase().includes(q)) : undefined;
    if (hit) return setView({ k: READABLE, x: a.left + a.width / 2 - (hit.x + CARD_W / 2) * READABLE, y: a.top + a.height / 2 - (hit.y + CARD_H / 2) * READABLE });
    setView({ k, x: a.left + (a.width - w * k) / 2, y: a.top + Math.max(0, (a.height - h * k) / 2) });
  }, [board, area, shownDrafts.length, laneX, query]);

  // Fit when the canvas opens and whenever you enter or leave a component. Until you pan or
  // zoom yourself, keep fitting as the page finishes rendering and the board grows.
  const fittedFor = useRef<string | undefined>(undefined);
  const touched = useRef(false);
  useLayoutEffect(() => {
    if (!board) return;
    const sameView = fittedFor.current?.split(":")[0] === viewId;
    if (sameView && touched.current) return;
    const key = `${viewId}:${board.width}x${board.height}:${shownDrafts.length}`;
    if (fittedFor.current === key) return;
    touched.current = false;
    fittedFor.current = key;
    fit();
  }, [board, viewId, fit, shownDrafts.length]);

  // Bring the selected card into view when the selection changes (from the page, /go or the dock).
  useEffect(() => {
    const card = selectedKey ? byKey.get(selectedKey) : undefined;
    if (!card) return;
    const { x, y, k } = viewRef.current;
    const a = area();
    const left = x + card.x * k;
    const top = y + card.y * k;
    if (left >= a.left && top >= a.top && left + CARD_W * k <= a.left + a.width && top + CARD_H * k <= a.top + a.height) return;
    setView({ k, x: a.left + a.width / 2 - (card.x + CARD_W / 2) * k, y: a.top + a.height / 2 - (card.y + CARD_H / 2) * k });
    // Only on a new selection, not every relayout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    touched.current = true;
    setView((v) => {
      const k = clamp(v.k * factor);
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
    });
  }, []);
  const zoomCentre = (factor: number) => {
    const a = area();
    zoomAt(factor, a.left + a.width / 2, a.top + a.height / 2);
  };

  // Wheel pans; pinch or Ctrl/Cmd + wheel zooms around the pointer. Non-passive so the page doesn't scroll.
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // Drag the background (or anything while holding Space, or with the middle button) to pan.
  const space = useRef(false);
  const zoomsPreview = useRef(false);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const [panning, setPanning] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || mode === "design") return;
      if (e.key === " ") {
        space.current = e.type === "keydown";
        return;
      }
      if (e.type !== "keydown" || e.metaKey || e.ctrlKey || e.altKey) return;
      // A full-size preview is open: these zoom it, not the board behind.
      if (zoomsPreview.current && e.key !== "Escape") return;
      if (e.shiftKey && (e.key === "!" || e.code === "Digit1")) {
        e.preventDefault();
        fit();
      } else if (e.key === "=" || e.key === "+") {
        zoomCentre(1.25);
      } else if (e.key === "-") {
        zoomCentre(0.8);
      } else if (e.key === "Escape" && entered && !selected) {
        setEntered(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
    };
  });

  const onPointerDown = (e: React.PointerEvent) => {
    const onBackground = (e.target as Element).closest("[data-card]") === null;
    if (!(onBackground || space.current || e.button === 1)) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    touched.current = true;
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    setPanning(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d) setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
  };
  const endDrag = () => {
    drag.current = null;
    setPanning(false);
  };

  // Picking a card selects it, then opens it full size (unless the click was the start of a double-click).
  // The full-size screen stays on that card while you select parts inside it.
  const [focus, setFocus] = useState<{ key: string; el: Element } | null>(null);
  useEffect(() => void (place.current = { selected, focus }));
  const focusTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(focusTimer.current), []);
  const lastSelected = useRef(selected);
  useEffect(() => {
    const last = lastSelected.current;
    lastSelected.current = selected;
    if (selected || !focus) return;
    // The part was redrawn away, not let go of: what's open stays open.
    if (last && (!last.isConnected || last.ownerDocument !== focus.el.ownerDocument) && focus.el.isConnected) onSelectElement(focus.el);
    else setFocus(null);
  }, [selected]);
  // At another size it's another page: what was open there is opened here.
  useEffect(
    () =>
      onPageChange(() => {
        const open = place.current.focus;
        const twin = open && twinOf(open.el);
        return () => {
          if (!open) return;
          const el = twin!();
          setFocus(el && { key: open.key, el });
          if (!el) setNote("What was open isn't on the page at this size.");
        };
      }),
    [],
  );
  useEffect(() => setFocus(null), [viewId]);
  const pick = useCallback(
    (node: MapNode) => {
      if (picking) {
        const target = endForCard(node.key);
        if (!target) return setNote("That card has no source tag to link to.");
        const shadow = viewport.current?.getRootNode() as ShadowRoot | undefined;
        const card = shadow?.querySelector(`[data-card="${CSS.escape(node.key)}"]`)?.getBoundingClientRect();
        setPicking(null);
        setNote(null);
        return setLinkMenu({ source: picking, target, at: { x: (card?.left ?? 262) + 8, y: (card?.top ?? 78) + 32 } });
      }
      onPick(node);
      window.clearTimeout(focusTimer.current);
      const el = node.elements[0];
      if (el) focusTimer.current = window.setTimeout(() => setFocus({ key: node.key, el }), FOCUS_DELAY);
    },
    [onPick, picking, endForCard],
  );
  const enter = useCallback(
    (node: MapNode) => {
      window.clearTimeout(focusTimer.current);
      setFocus(null);
      setEntered(node.key);
      onPick(node);
    },
    [onPick],
  );
  // Bring a new draft into view, beside the dock if it's open.
  const [reveal, setReveal] = useState<string | null>(null);
  useEffect(() => {
    if (!reveal) return;
    const i = shownDrafts.findIndex((d) => d.id === reveal);
    if (i === -1) return;
    setReveal(null);
    touched.current = true;
    const at = draftPos(i);
    const a = area();
    const k = clamp(Math.min(1, a.height / (DRAFT_SLOT + 40), viewRef.current.k * 1.5));
    setView({ k, x: a.left + a.width - (at.x + DRAFT_W + 40) * k, y: a.top + 16 - at.y * k });
    // Once, when the draft shows up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, shownDrafts]);
  const [draftOpen, setDraftOpen] = useState<string | null>(null);
  const openDraft = draftOpen ? shownDrafts.find((d) => d.id === draftOpen) : undefined;
  // A card goes by its line, which moves when code is added above it: then it's the one that has the element.
  const cardOf = (key: string, el: Element) => {
    const own = byKey.get(key);
    return own?.node.elements.includes(el) ? own : ([...byKey.values()].find(({ node }) => node.elements.includes(el)) ?? own);
  };
  const focusCard = focus ? cardOf(focus.key, focus.el) : undefined;
  const focusEl = focus && focus.el.isConnected ? focus.el : undefined;
  zoomsPreview.current = Boolean((focusCard && focusEl) || openDraft);
  // On a page Dev Mode opened itself: shown full size, or why it isn't there.
  const [landed, setLanded] = useState(arrived);
  const pageThere = tagged && !entered && !groups && nodes.length > 0;
  useEffect(() => {
    // Kept until it's told: some apps load themselves anew once more right after. Not for long, though.
    if (landed) window.setTimeout(() => settled(landed), 3000);
    const on = landed && heldUp(landed);
    if (on) go(on, landed.address, landed.label);
    // The app loaded anew by itself while a page was being written: go on to it.
    const now = landed ? undefined : made(lastWrite());
    if (now) follow(now);
    // Undone or put back while on it: back to where it was made, or to it.
    const step = (applyId: string, undone: boolean) => {
      const page = madeBy(applyId);
      if (!page) return;
      const there = isAt(page.path);
      if (undone && there) go(page.from, "", page.undone);
      else if (!undone && !there) follow(page);
    };
    const moved = (e: Event) => step((e as CustomEvent<UndoneDetail>).detail.applyId, e.type === UNDONE_EVENT);
    let open = true;
    // It loaded anew before the answer to a write or an undo came.
    void catchUp().then((heard) => {
      if (!open || !heard) return;
      const late = heard.state === "applied" ? made(lastWrite()) : undefined;
      if (late) follow(late);
      else step(heard.applyId, heard.state === "undone");
    });
    window.addEventListener(UNDONE_EVENT, moved);
    window.addEventListener(REDONE_EVENT, moved);
    return () => {
      open = false;
      window.removeEventListener(UNDONE_EVENT, moved);
      window.removeEventListener(REDONE_EVENT, moved);
    };
    // Once, when the canvas opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!landed || !pageThere) return;
    const timer = window.setTimeout(() => {
      setLanded(null);
      settled(landed);
      const at = decodeURI(location.hash.startsWith("#/") ? location.hash.slice(1) : location.pathname).replace(/(.)\/$/, "$1");
      const there = !landed.address || at.toLowerCase().endsWith(decodeURI(landed.address).toLowerCase());
      setNote(!landed.address ? `${landed.label}.` : there ? `This is ${landed.address}.` : `The app went on to ${at} instead of ${landed.address}. Pages behind a login need you signed in.`);
      if (landed.address && pageCard) pick(pageCard.node);
    }, 600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed, pageThere]);
  const toggle = useCallback((key: string, open: boolean) => setToggled((prev) => new Map(prev).set(key, open)), []);

  // What the whole page is drawn by: the biggest of the outer components.
  const pageArea = (el?: Element) => (el ? layoutSize(el).w * layoutSize(el).h : 0);
  const pageNode = tagged ? nodes.reduce<MapNode | undefined>((a, b) => (pageArea(b.elements[0]) > pageArea(a?.elements[0]) ? b : a), undefined) : undefined;
  const pageCard = entered || groups || !pageNode ? undefined : byKey.get(pageNode.key);
  /** The layers shown: of what's open, else of the component you're in, or the page. */
  const layerRoot = openDraft ? draftRootEl(openDraft.id, true) : (focusEl ?? enteredNode?.elements[0] ?? pageNode?.elements[0]);
  // With the layers open, parts are worked on from the board too.
  const onBoard = !openDraft && !focusEl && layers && selected && selected !== layerRoot && layerRoot?.contains(selected);

  // Delete, Cmd/Ctrl+D, Cmd/Ctrl+G and Cmd/Ctrl+Z on what's selected.
  const openTools = openDraft
    ? toolsFor(draftRootEl(openDraft.id, true), openDraft)
    : focusCard && focusEl
      ? toolsFor(focusEl)
      : onBoard
        ? toolsFor(layerRoot)
        : undefined;
  useEffect(() => {
    if (deletion || sharing || making || pagesOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.altKey || e.repeat) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      // Undo always answers: what it undid, or that there's nothing to undo.
      if (mod && !e.shiftKey && key === "z") edits.undo();
      else if (isRedo(e)) edits.redo();
      else if (!composeOn || mode === "design") return;
      else if (mod && !e.shiftKey && key === "d") {
        if (openTools?.onDuplicate) openTools.onDuplicate();
        else setNote(openTools?.locked ? IS_LOCKED : "Select a part inside the screen to duplicate it.");
      } else if (mod && key === "g") {
        const go = e.shiftKey ? openTools?.onUngroup : openTools?.onGroup;
        if (go) go();
        else setNote(openTools?.locked ? IS_LOCKED : e.shiftKey ? "Select a group to take apart: a plain container." : "Open a card or the whole page and select the parts to group.");
      }
      else if (!mod && (key === "delete" || key === "backspace") && (openTools || selected)) {
        const root = focusEl ?? selected;
        if (openTools?.onDelete) openTools.onDelete();
        else if (openTools?.locked) setNote(IS_LOCKED);
        else if (root && selected === root && isPageRoot(root)) setNote(ROOT_STAYS);
        else if (openTools) setNote("Select a part to delete first.");
        else edits.remove(selected!);
      } else return;
      e.preventDefault();
    };
    return onKeyDown(onKey);
  });

  const settable = composeOn && mode !== "design" ? taggedAt(selected) : null;
  const settableEnd = settable && endOf(settable);
  const settingsPart = settableEnd && (
    <SettingsPanel
      target={{ ...strip(settableEnd), ...("file" in settableEnd && !settableEnd.usage?.length && { tag: drawnBy(settable) ?? settable.tagName.toLowerCase() }) }}
      item={edits.itemOf(settable, true)}
      version={edits.version}
      locked={lockedAt(settable) ? IS_LOCKED : undefined}
      onSetting={(name, value, everywhere) =>
        everywhere
          ? change(settable, (el) => ({ action: "setting-everywhere", target: strip(endOf(el) ?? settableEnd), name, value }), `set ${name} everywhere`, `Set ${name} in every place.`)
          : edits.setting(settable, name, value)
      }
      onField={(name, value) => edits.field(settable, name, value)}
      onItem={
        edits.itemOf(settable)
          ? { step: (by) => edits.stepItem(settable, by), add: () => edits.duplicate(settable), remove: () => edits.remove(settable) }
          : null
      }
    />
  );

  const sizesPart = settable && !more.length && (
    <SizesPanel
      el={settable}
      sized={sizedOf(settable)}
      screens={screens}
      here={openTools ? sizeHere : undefined}
      only={onlyHere}
      onOnly={(only) => setSizing({ el: settable, only })}
      onShow={(size, shown) => edits.showOn(settable, size, shown, screens)}
      onSame={(size) => edits.sameSize(settable, size, sizesOf(screens)[2], screens)}
      locked={lockedAt(settable) ? IS_LOCKED : undefined}
    />
  );

  const layoutPart = settable && !more.length && openTools && !screens.why && !drawnBy(settable) && (
    <LayoutPanel
      key={settable.getAttribute(POINT_EDIT.attr)}
      el={settable}
      screens={screens}
      here={sizeHere}
      only={onlyHere}
      all={sizing?.el === settable && !sizing.only}
      onLook={(make, what, done) => edits.look(settable, make, what, done)}
      onSelect={onSelectElement}
      locked={lockedAt(settable) ? IS_LOCKED : undefined}
    />
  );

  /** The use of the component an element is in, for what's around that. */
  const ownerEnd = (el: Element | null) => {
    const end = el && endOf(componentRoot(el));
    return end && "file" in end && end.usage?.length ? strip(end) : undefined;
  };
  const used = settableEnd && "file" in settableEnd && settableEnd.usage?.length ? settableEnd : undefined;
  const actionsPart = settable && settableEnd && (
    <ActionsPanel
      target={strip(settableEnd)}
      owner={used ? ownerEnd(taggedAt(settable.parentElement)) : ownerEnd(settable)}
      inside={used && { target: { ...strip(used), usage: undefined }, owner: strip(used) }}
      version={edits.version}
      locked={lockedAt(settable) ? IS_LOCKED : undefined}
      onEdit={(edit, what, done, inside, sure) => edits.act(settable, edit, what, done, inside, sure)}
      onShow={(event, show, name, target, owner) => change(settable, () => ({ action: "show", target, owner, event, show }), `${show.how} ${name}`, `It ${show.how === "toggle" ? "opens and closes" : `${show.how}s`} ${name} now. Try it on the live page.`)}
    />
  );

  /** Asks for the change and shows it: nothing is saved before it was looked at. */
  const connect = (el: Element, body: ComposeRequest, file: string) => review(file, () => compose(body), measured(componentRoot(el), null));
  const connectPart = settable && settableEnd && "file" in settableEnd && (
    <ConnectPanel
      target={strip(settableEnd)}
      version={edits.version}
      locked={lockedAt(settable) ? IS_LOCKED : undefined}
      fields={settable.matches("form") || (!settable.closest("form") && Boolean(settable.querySelector("input, select, textarea")))}
      onData={(change) => connect(settable, { action: "data", target: strip(settableEnd), change }, settableEnd.file)}
      onForm={(change) => connect(settable, { action: "form", target: strip(settableEnd), change }, settableEnd.file)}
    />
  );

  const topLabel = !entered ? null : nodes.length === 1 ? nodes[0].label : "Page";
  const grid = 24 * view.k;

  return (
    <div {...{ [POINT_EDIT.overlayAttr]: "" }} className="fixed inset-0 text-white" style={{ zIndex: POINT_EDIT.zIndex }}>
      {screen.width !== null && <PageFrame screen={screen} />}
      <div
        ref={viewport}
        role="region"
        aria-label="Canvas"
        className={`absolute inset-0 overflow-hidden bg-[#18181b] ${panning ? "cursor-grabbing" : "cursor-default"}`}
        style={{
          backgroundImage: "radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)",
          backgroundSize: `${grid}px ${grid}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
          visibility: mode === "design" ? "hidden" : undefined,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {board ? (
          <div
            role="tree"
            aria-label={
              groups
                ? "Elements by type"
                : enteredNode
                  ? `Elements of ${enteredNode.label}`
                  : tagged
                    ? "Components"
                    : "UI elements"
            }
            className="absolute left-0 top-0 origin-top-left"
            style={{
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
              width: board.width,
              height: board.height,
            }}
          >
            <svg
              className="pointer-events-none absolute left-0 top-0 overflow-visible"
              width={board.width}
              height={board.height}
              aria-hidden="true"
            >
              {board.cards.map((card) => {
                const parent = card.parentKey ? byKey.get(card.parentKey) : undefined;
                return parent ? (
                  <path
                    key={card.node.key}
                    d={connector(parent, card)}
                    fill="none"
                    stroke={selectedPath.includes(card.node.key) ? "rgba(251,191,36,0.8)" : "rgba(255,255,255,0.22)"}
                    strokeWidth={1.5 / view.k}
                  />
                ) : null;
              })}
            </svg>
            {board.labels?.map((label) => (
              <h3
                key={label.text}
                className="absolute whitespace-nowrap text-[22px] font-semibold text-white/80"
                style={{ left: label.x, top: label.y }}
              >
                {label.text}
              </h3>
            ))}
            {board.cards.map((card) => (
              <Card
                key={card.node.key}
                card={card}
                active={card.node.key === selectedKey}
                version={version}
                background={background}
                mono={tagged && !enteredNode && !groups}
                canEnter={!enteredNode && !groups && card.node.kind === "component"}
                onPick={pick}
                onEnter={enter}
                onToggle={toggle}
                onStartLink={
                  composeOn && !groups && card.node.kind === "component" && card.node.source
                    ? (e, node) => {
                        const end = endForCard(node.key);
                        if (end) startLink(e, end, card.node.kind === "component" ? card.node.elements[0] : undefined);
                      }
                    : undefined
                }
                onMenu={
                  composeOn && card.node.elements[0] && sourceOf(card.node.elements[0])
                    ? (e, node) =>
                        openMenu(
                          e,
                          node.elements[0],
                          node.label,
                          node.kind !== "component"
                            ? ["copy", "move"]
                            : menuPlaces(node).length > 2
                              ? ["add", "bring", "replace"]
                              : ["add", "bring"],
                        )
                    : undefined
                }
              />
            ))}
          </div>
        ) : null}
        {board && (shownDrafts.length > 0 || linkDrag) && (
          <div
            role="group"
            aria-label="Drafts"
            className="absolute left-0 top-0 origin-top-left"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
          >
            {shownDrafts.length > 0 && (
              <h3
                className="absolute whitespace-nowrap text-[22px] font-semibold text-amber-200/90"
                style={{ left: laneX, top: -44 }}
              >
                Drafts
              </h3>
            )}
            {shownDrafts.map((draft, i) => {
              const at = draftPos(i);
              return (
                <DraftCard
                  key={draft.id}
                  draft={draft}
                  x={at.x}
                  y={at.y}
                  background={background}
                  linkTarget={groups || (selectedEnd && "draftId" in selectedEnd) ? null : selectedEnd}
                  onRevised={(d) => upsert(d)}
                  onDelete={() => edits.removeDraft(draft)}
                  onShare={() => setSharing(draft)}
                  onCreate={() => review(draft.file, () => compose({ action: "create", draftId: draft.id }))}
                  onLinkTo={(target) =>
                    setLinkMenu({
                      source: { draftId: draft.id, label: draft.name, draft: true },
                      target,
                      at: { x: window.innerWidth / 2 - 140, y: 140 },
                    })
                  }
                  onStartDrag={groups ? undefined : (e) => startLink(e, { draftId: draft.id, label: draft.name, draft: true })}
                  onOpen={() => {
                    setFocus(null);
                    setDraftOpen(draft.id);
                  }}
                />
              );
            })}
            {linkDrag && (
              <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden="true">
                <path
                  d={`M${linkDrag.from.x},${linkDrag.from.y} L${linkDrag.to.x},${linkDrag.to.y}`}
                  stroke="rgb(252,211,77)"
                  strokeWidth={2 / view.k}
                  strokeDasharray={`${6 / view.k} ${4 / view.k}`}
                  fill="none"
                />
                <circle cx={linkDrag.to.x} cy={linkDrag.to.y} r={5 / view.k} fill="rgb(252,211,77)" />
              </svg>
            )}
          </div>
        )}
        {!board && (
          <p className="absolute inset-x-0 top-1/3 text-center text-sm text-white/50">
            {query ? "Nothing on the page matches." : "Nothing to show yet."}
          </p>
        )}
      </div>

      {mode === "design" && (
        <DesignView
          query={query}
          onPage={components}
          version={version}
          background={background}
          top={(toolbar.current?.offsetHeight ?? 40) + 32}
          right={rightInset}
          onReview={(job) => onReview(job, [])}
          say={setNote}
          onNewComponent={
            composeOn
              ? () => {
                  setMode("components");
                  startChat();
                }
              : undefined
          }
          onShow={(el) => {
            setMode("components");
            onSelectElement(el);
          }}
        />
      )}

      {mode !== "design" && focusCard && focusEl && (
        <FocusView
          node={focusCard.node}
          el={focusEl}
          selected={selected}
          version={version}
          background={background}
          area={area()}
          onSelectElement={selectPart}
          dragging={elementDrag}
          registerDrop={registerDrop}
          landing={landing}
          check={composeOn ? check : undefined}
          onShowPage={onShowPage}
          onClose={() => setFocus(null)}
          tools={sourceOf(focusEl) ? openTools : undefined}
          onMove={composeOn ? (el, drop, also) => moveParts([el, ...also], drop) : undefined}
        />
      )}

      {mode !== "design" && openDraft && (
        <DraftFocus
          draft={openDraft}
          background={background}
          area={area()}
          selected={selected}
          onSelectElement={selectPart}
          onClose={() => setDraftOpen(null)}
          dragging={elementDrag}
          registerDrop={registerDrop}
          landing={landing}
          check={check}
          tools={openTools}
          onMove={(el, drop, also) => moveParts([el, ...also], drop)}
        />
      )}

      <div
        ref={toolbar}
        role="toolbar"
        aria-label="Canvas tools"
        style={{ maxWidth: `calc(100vw - 2rem - ${rightInset}px)` }}
        className="absolute left-4 top-4 flex flex-wrap items-center gap-2 rounded-xl border border-white/15 bg-neutral-950/95 px-1.5 py-1.5 text-xs shadow-2xl backdrop-blur"
      >
        <nav aria-label="Where you are" className="flex items-center gap-1 pl-1 font-semibold">
          {topLabel && !groups ? (
            <>
              <button
                type="button"
                onClick={() => setEntered(null)}
                className="rounded px-1 text-white/60 hover:bg-white/10 hover:text-white"
              >
                {topLabel}
              </button>
              <ChevronRight size={12} className="text-white/55" />
              <span className="text-amber-200">{enteredNode?.label}</span>
            </>
          ) : (
            <div role="tablist" aria-label="Show the page as" className="flex rounded-md bg-white/5 p-0.5">
              {(
                [
                  ["components", tagged ? "Components" : "Parts"],
                  ["elements", "Elements"],
                  ...(designOn ? [["design", "Design system"] as const] : []),
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={mode === value}
                  onClick={() => setMode(value)}
                  className={`rounded px-2 py-0.5 ${mode === value ? "bg-white/15 text-white" : "text-white/55 hover:text-white"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </nav>
        {composeOn && can("canvas") && mode !== "design" && (
          <button type="button" onClick={() => setPagesOpen(true)} title="The app's pages: open one, or add one" className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 font-semibold hover:bg-white/15">
            <Files size={13} /> Pages
          </button>
        )}
        <label className="flex min-w-16 max-w-44 flex-1 basis-16 items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1">
          <Search size={13} className="text-white/55" />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Find a part…"
            aria-label="Find a part of the page"
            className="w-full min-w-0 bg-transparent text-xs text-white outline-none placeholder:text-white/55"
          />
        </label>
        <div className={`items-center rounded-md bg-white/5 ${mode === "design" ? "hidden" : "flex"}`}>
          <button
            type="button"
            onClick={() => zoomCentre(0.8)}
            aria-label="Zoom out"
            className="rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <Minus size={13} />
          </button>
          <span className="w-10 text-center font-mono text-[11px] text-white/70" aria-label="Zoom level">
            {Math.round(view.k * 100)}%
          </span>
          <button
            type="button"
            onClick={() => zoomCentre(1.25)}
            aria-label="Zoom in"
            className="rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <Plus size={13} />
          </button>
          {pageCard && (
            <button
              type="button"
              onClick={() => pick(pageCard.node)}
              aria-label="Open the whole page"
              title="Open the whole page"
              className="rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
            >
              <AppWindow size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={fit}
            aria-label="Fit everything"
            title="Fit (Shift+1)"
            className="rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <Maximize size={13} />
          </button>
        </div>
        {mode !== "design" && <SizeSwitch screen={screen} />}
        {tagged && mode !== "design" && (
          <button
            type="button"
            aria-pressed={layers}
            onClick={() => {
              setLayers((l) => !l);
              setPalette(false);
            }}
            title="What's open as a tree: pick, order, name and lock its parts"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${layers ? "bg-sky-500 text-white" : "bg-white/10 hover:bg-white/15"}`}
          >
            <LayersIcon size={13} /> Layers
          </button>
        )}
        {composeOn && mode !== "design" && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              aria-pressed={palette}
              onClick={() => {
                setPalette((p) => !p);
                setLayers(false);
              }}
              title="Drag elements, components and drafts into a full-size view"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${palette ? "bg-sky-500 text-white" : "bg-white/10 hover:bg-white/15"}`}
            >
              <Shapes size={13} /> Add element
            </button>
            <button
              type="button"
              onClick={() => startChat(nearSelected)}
              title="Tell the AI what to add; it asks what it needs, then drafts it"
              className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 font-semibold hover:bg-white/15"
            >
              <SquarePlus size={13} /> New component
            </button>
          </div>
        )}
      </div>

      {chat &&
        chatSlot &&
        mode !== "design" &&
        createPortal(
          <Conversation
            chat={chat}
            taken={[...componentNamesOf(nodes), ...drafts.map((d) => d.name)]}
            folded={folded || roomNeeded}
            onFold={roomNeeded ? undefined : setFolded}
            onSend={tell}
            onBlank={(draft) => {
              closeChat();
              upsert(draft);
              setFocus(null);
              setReveal(draft.id);
              setNote(`Started ${draft.name}. Open it full size and drag elements in from Add element.`);
              setPalette(true);
            }}
            onClose={closeChat}
          />,
          chatSlot,
        )}
      {pagesOpen && <PagesDialog unsaved={unsaved} canAdd={can("canvas")} canDelete={can("code")} onOpen={go} onMake={addPage} onChange={changePage} onClose={() => setPagesOpen(false)} />}
      {making && (
        <MakeComponent
          parts={making.length}
          suggested={(making[0].getAttribute(LAYER_ATTR) ?? "").replace(/[^\w ]/g, "").replace(/(?:^| +)(\w)/g, (_, c: string) => c.toUpperCase())}
          onMake={(name) => makeComponent(making, name)}
          onClose={() => setMaking(null)}
        />
      )}
      {settingsPart && settingsSlot && createPortal(
          <>
            {settingsPart}
            {sizesPart}
            {layoutPart}
            {connectPart}
            {actionsPart}
          </>,
          settingsSlot,
        )}
      {layers && mode !== "design" && (
        <Layers
          root={layerRoot ?? null}
          version={version + (openDraft?.revision ?? 0)}
          parts={selected ? [taggedAt(selected) ?? selected, ...more] : []}
          onSelect={selectPart}
          onMove={composeOn && can("canvas") ? (parts, drop) => moveParts(parts, drop) : undefined}
          onRename={composeOn && can("canvas") ? edits.rename : undefined}
          onLocked={() => setLocks((n) => n + 1)}
          hiddenOn={(el) => (screens.why ? [] : hiddenOn(el, screens))}
          onClose={() => setLayers(false)}
        />
      )}
      {palette && (
        <ElementPalette
          request={elementRequest}
          onRequest={setElementRequest}
          components={[
            ...shownDrafts.map((d) => ({ key: `draft:${d.id}`, label: d.name, draft: true })),
            ...[...components].map(([key, c]) => ({ key, label: c.label, draft: false })),
          ].filter((c) => c.key !== `draft:${draftOpen}`)}
          onStartDrag={(e, item) => {
            e.preventDefault();
            const { clientX: x, clientY: y } = e;
            const el = "kind" in item ? null : paletteSource(item.key)?.el;
            const size = "kind" in item ? ELEMENT_SIZE[item.kind] : componentSize(el);
            setElementDrag({
              item,
              size,
              carry: carried(item),
              x,
              y, sx: x, sy: y, flip: e.altKey });
          }}
          onPick={pickItem}
          onClose={() => setPalette(false)}
        />
      )}
      {elementDrag && Math.hypot(elementDrag.x - elementDrag.sx, elementDrag.y - elementDrag.sy) >= 5 && (
        <DragChip item={elementDrag.item} x={elementDrag.x} y={elementDrag.y} />
      )}
      {elementMenu && (
        <ElementMenu
          kind={elementMenu.kind}
          label={elementMenu.label}
          draft={elementMenu.draft}
          at={elementMenu.at}
          onChoose={(position) =>
            void addElement(elementMenu.kind, {
              anchor: elementMenu.anchor,
              position,
              scope: elementMenu.draft ? elementMenu.anchor : componentRoot(elementMenu.anchor),
            })
          }
          onClose={() => setElementMenu(null)}
        />
      )}
      {cardMenu && (
        <CardMenu
          key={cardMenu.end.label}
          label={cardMenu.end.label}
          at={cardMenu.at}
          actions={cardMenu.actions}
          {...menuPicks()}
          places={placesFor(cardMenu.end)}
          onChoose={chooseFromMenu}
          onNew={() => {
            const near = "file" in cardMenu.end ? cardMenu.end.file : undefined;
            setCardMenu(null);
            startChat(near);
          }}
          onDelete={
            isPageRoot(cardMenu.el)
              ? undefined
              : () => {
                  setCardMenu(null);
                  edits.remove(cardMenu.el);
                }
          }
          onClose={() => setCardMenu(null)}
        />
      )}
      {/* Next to the canvas, not in it, so the inspector and the command bar don't cover it. */}
      {(deletion || sharing) &&
        createPortal(
          deletion ? (
            <DeleteDialog {...deletion} onClose={() => setDeletion(null)} />
          ) : (
            <ShareDialog draft={sharing!} onShared={upsert} onClose={() => setSharing(null)} />
          ),
          viewport.current!.parentElement!.parentElement ?? viewport.current!.parentElement!,
        )}
      {confirm && (
        <section
          role="alertdialog"
          aria-label={confirm.title}
          className="absolute bottom-[136px] left-4 w-[380px] rounded-xl border border-red-400/40 bg-neutral-950/95 p-3 text-xs text-white shadow-2xl"
        >
          <p className="font-semibold text-red-100">{confirm.title}</p>
          <ul className="mt-1 list-disc pl-4 text-red-100/80">
            {confirm.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirm(null)}
              className="rounded-md px-2 py-1 font-semibold text-white/70 hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm.go}
              className="rounded-md bg-red-500/80 px-2 py-1 font-semibold hover:bg-red-500"
            >
              Place anyway
            </button>
          </div>
        </section>
      )}
      {already && (
        <section
          role="alertdialog"
          aria-label={`${already.label} is already on the page`}
          className="absolute bottom-[136px] left-4 w-[380px] rounded-xl border border-amber-400/40 bg-neutral-950/95 p-3 text-xs text-white shadow-2xl"
        >
          <p className="font-semibold">{already.label} is already on the page</p>
          <p className="mt-1 text-white/70">Move it here, or add a second one? Either can change the layout; you see the diff first.</p>
          <div className="mt-2 flex justify-end gap-2">
            {(
              [
                ["Cancel", () => {}, "text-white/70 hover:bg-white/10"],
                ["Add a copy", already.copy, "bg-white/10 hover:bg-white/15"],
                ["Move it", already.move, "bg-amber-400 text-black hover:bg-amber-300"],
              ] as const
            ).map(([name, go, look]) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  setAlready(null);
                  go();
                }}
                className={`rounded-md px-2 py-1 font-semibold ${look}`}
              >
                {name}
              </button>
            ))}
          </div>
        </section>
      )}
      {linkMenu && (
        <LinkMenu
          source={linkMenu.source}
          target={linkMenu.target}
          movable={movable(linkMenu)}
          at={linkMenu.at}
          onChoose={(choice) => {
            const { source, target, from, to } = linkMenu;
            if (choice.mode !== "move") return void link(source, target, choice);
            setLinkMenu(null);
            void moveElement(from!, { anchor: to!, position: choice.position, scope: to! }, { label: source.label });
          }}
          onClose={() => setLinkMenu(null)}
        />
      )}
      {/* A question comes first: this would cover its buttons. */}
      {screen.loading && !note && (
        <p role="status" className="absolute bottom-[136px] left-4 rounded-lg border border-white/15 bg-neutral-950/95 px-3 py-2 text-xs text-white/80 shadow-xl">
          Loading your app at {screen.width} px…
        </p>
      )}
      {note && !already && !confirm && !elementMenu && (
        <p
          role="status"
          className="absolute bottom-[136px] left-4 max-w-[420px] rounded-lg border border-white/15 bg-neutral-950/95 px-3 py-2 text-xs text-white/80 shadow-xl"
        >
          {note}
          {note === edits.undoable && (
            <button type="button" onClick={edits.undo} className="ml-2 font-semibold text-amber-300 hover:text-amber-200">
              Undo
            </button>
          )}
          {note === edits.offer?.message && (
            <button type="button" onClick={edits.offer.go} title="Undo that, and change it in this place only" className="ml-2 font-semibold text-amber-300 hover:text-amber-200">
              Only this one
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setNote(null);
              setPicking(null);
            }}
            aria-label="Dismiss"
            className="ml-2 text-white/55 hover:text-white"
          >
            ×
          </button>
        </p>
      )}
    </div>
  );
}
