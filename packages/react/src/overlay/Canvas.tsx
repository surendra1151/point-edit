import { ASKED, nameFor, readUsed, writeUsed } from "./compose/reuse";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, EyeOff, MoreHorizontal, Link2, Maximize, Minus, Plus, Search } from "lucide-react";
import { atPosition, draftTitle, isAbsolute, joining, LAYER_ATTR, respace, type AppPage, type AppPages, type AppScreens, type ComposeEnd, type ComposeRequest, type ComposeSpot, type Draft, type ElementKind, type NewPage, type PlacePosition, type WordsFound } from "@point-edit/core";
import { POINT_EDIT, can, runtimeConfig } from "../config";
import { readSaved, save } from "../inspect/storage";
import { CARD_H, CARD_W, connector, layoutBoard, layoutGroups, type PlacedCard } from "../inspect/board";
import { flattenUi } from "../inspect/markers";
import { later } from "./later";
import { wheelFactor } from "./zoom";
import FocusView, { type DropResolver } from "./FocusView";
import type { DropCheck } from "./compose/guides";
import CardMenu, { type CardAction, type CardChoice, type Pick } from "./compose/CardMenu";
import { layoutAt } from "./compose/layout";
import { ELEMENT_SIZE, componentSize, isPlacedFreely, sizeOf, type DropSize } from "./compose/free";
import {
  asideLayout,
  besideNow,
  carryOf,
  checkBox,
  checkFit,
  checkMove,
  classesOf,
  copiesOf,
  type Carry,
  freeOf,
  holderOf,
  type Insertion,
  isTrying,
  kindLabel,
  layoutIssues,
  LEAF,
  layoutSize,
  matchStyle,
  nameOf,
  type Rect,
  firstText,
  kindOf,
  outerOf,
  ownHeight,
  standIn,
  waiting,
  newAt,
  sideOf,
  spacingAt,
  stepFrom,
  tagFor,
  taggedAt,
  tryOut,
  usagesOf,
} from "./compose/elements";
import { Layers } from "./compose/LayersPanel";
import { allowed, canUngroup, emptyIn, lockedAt } from "./compose/layers";
import { LeftPanel, savedSide, SIDE_KEY, type Side } from "./compose/LeftPanel";
import { Divider, PanelsContext, usePanels, Widen, type Right } from "./compose/panels";
import { Toast } from "./compose/Toast";
import { asksElement, describedAs, elementAsk, partsNamed, type ElementAsk } from "./compose/elementAsk";
import { AddMenu } from "./compose/AddMenu";
import { Hint } from "./compose/Hint";
import { ViewSwitch } from "./ViewSwitch";
import { arrived, follow, go, heldUp, isAt, made, madeBy, making as aboutToMake, movedTo, notMade, pageNow, pathFor, settled, type Made } from "./compose/pageMoves";
import type { PageAsk } from "./compose/PageOptions";
import type { PartTools } from "./compose/parts";
import { catchUp, lastWrite, REDONE_EVENT, rememberWrite, UNDONE_EVENT, type UndoneDetail } from "./undoStack";
import { refind, useEdits } from "./compose/useEdits";
import { resizeTo, sizedOf } from "./compose/resize";
import { differs, hiddenOn, isOff, ownClasses, sizeAt, sizesOf, STANDARD } from "./compose/sizes";
import { ask } from "./editing";
import { ShareDialog } from "./compose/ShareDialog";
import { DeleteDialog, type Deletion } from "./compose/DeleteDialog";
import { DragChip, ElementMenu, ElementPalette, itemLabel, type PaletteItem } from "./compose/Palette";
import { buildComponentTree, buildUiTree, filterTree, findPath, type MapNode } from "../inspect/pageMap";
import { Thumbnail } from "./Thumbnail";
import { onPageChange, pageDocument, pageWindow } from "../inspect/page";
import { PageFrame, SizeSwitch, usePageDocument, useScreenSize } from "./ScreenSize";
import { isRedo, isTyping, onEscape, onKeyDown } from "../inspect/events";
import { draftIdOf, instancesOf, sourceOf, twinOf } from "../inspect/componentInfo";
import { drawnBy, ownText } from "../inspect/notes";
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
 * Where the app is edited: the open page in the middle, and on the left its
 * pages, layers, what can be added, and its styles. Besides the page there's
 * a board of all its components, like frames in a design tool. Each card is a live copy of one component, and the
 * cards form the component tree: the app on top, what it renders beneath,
 * joined by lines. Double-click (or the open button) enters a component to
 * see its headings, buttons and fields as cards. Loaded on demand.
 */

const SettingsPanel = later(() => import("./compose/SettingsPanel"));
const ConnectPanel = later(() => import("./compose/ConnectPanel"));
const SizesPanel = later(() => import("./compose/SizesPanel"));
const SizeScope = later(async () => ({ default: (await import("./compose/SizesPanel")).SizeScope }));
const DesignPanel = later(() => import("./compose/DesignPanel"));
const TextPart = later(() => import("./compose/TextPart"));
const ActionsPanel = later(() => import("./compose/ActionsPanel"));
const MakeComponent = later(async () => ({ default: (await import("./compose/MakeComponent")).MakeComponent }));
const PagesPanel = later(async () => ({ default: (await import("./compose/PagesDialog")).PagesPanel }));
const DesignView = later(
  () => import("./design/DesignView"),
  <p role="status" className="p-3 text-white/60">
    Reading your code…
  </p>,
);

type Props = {
  selected: Element | null;
  onPick: (node: MapNode) => void;
  /** A part picked inside a full-size screen: select exactly that element. */
  onSelectElement: (el: Element | null, how?: { scope?: "component" | "instance" }) => void;
  query: string;
  onQueryChange: (query: string) => void;
  /** Shows the running app. */
  onShowPage: () => void;
  /** "@" was typed in the command bar; `onAdding` says it was taken. */
  adding: boolean;
  onAdding: () => void;
  /** Space the inspector dock takes on the right, so fitting avoids it. */
  /** What's open on the right. */
  right: Right;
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
  /** It shows what the part does, not how it looks. */
  behavior: boolean;
  /** Where the panel on the right has its button to maximize it. */
  widenSlot: HTMLElement | null;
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
    let last = -REFRESH_MS;
    setVersion((v) => v + 1);
    // The first change shows at once; one after another, at most so often.
    const changed = () => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        last = performance.now();
        setVersion((v) => v + 1);
      }, Math.max(20, last + REFRESH_MS - performance.now()));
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
      className={`group absolute flex flex-col overflow-visible rounded-xl border bg-neutral-900 shadow-xl ${active ? "border-white ring-2 ring-white/60" : "border-white/10 hover:border-white/40"} ${node.hidden ? "opacity-50" : ""}`}
      style={{ left: card.x, top: card.y, width: CARD_W, height: CARD_H }}
      onDoubleClick={() => canEnter && onEnter(node)}
    >
      <div
        className={`flex h-[34px] items-center gap-1.5 border-b border-white/10 rounded-t-[11px] px-2.5 text-xs ${active ? "bg-white/15 text-white" : "text-white/85"}`}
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
          className="absolute -right-2.5 top-[70px] flex h-5 w-5 items-center justify-center rounded-full border border-white/30 bg-neutral-900 text-white/60 opacity-0 transition-opacity hover:border-white hover:text-white group-hover:opacity-100"
        >
          <Link2 size={10} />
        </button>
      )}
    </div>
  );
}

/**
 * The page behind stays at its top while its picture is worked on: what stays
 * put as a page scrolls (a sticky sidebar) is then where the picture has it.
 * First among its siblings, so it's there before they measure.
 */
function PageAtTop() {
  useLayoutEffect(() => {
    const was = { left: scrollX, top: scrollY };
    const go = (to: { left: number; top: number }) => scrollTo({ ...to, behavior: "instant" });
    const back = () => {
      if (scrollX || scrollY) go({ left: 0, top: 0 });
    };
    back();
    addEventListener("scroll", back, { passive: true });
    return () => {
      removeEventListener("scroll", back);
      go(was);
    };
  }, []);
  return null;
}

/** Long enough for a double-click to enter the card instead of opening it full size. */
const FOCUS_DELAY = 260;
const MODE_KEY = "pe:open";
type Mode = "page" | "components" | "elements";
/** How wide the panel on the right is. */
const SPOTS_KEY = "pe:drafts";
type Spots = Record<string, { x: number; y: number }>;
/** Where draft cards were put on the board. */
const savedSpots = (): Spots => {
  try {
    return (JSON.parse(readSaved(SPOTS_KEY) ?? "{}") as Spots | null) ?? {};
  } catch {
    return {};
  }
};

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
  onSelectElement: onSelected,
  query,
  onQueryChange,
  onShowPage,
  adding,
  onAdding,
  right,
  onReview,
  open,
  draftsVersion,
  creating,
  onCreating,
  onChat,
  chatSlot,
  settingsSlot,
  behavior,
  widenSlot,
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
  // Page: the whole page, to work on. Components: the component tree, as cards.
  // Elements: every UI element as its own card, grouped by type.
  const [mode, setModeState] = useState<Mode>(() => {
    const saved = readSaved(MODE_KEY);
    return saved === "elements" || saved === "components" ? saved : "page";
  });
  const setMode = (next: Mode) => {
    setModeState(next);
    setEntered(null);
    setFocus(null);
    setDraftOpen(null);
    if (next === "page") onQueryChange("");
    save(MODE_KEY, next);
  };
  // A search is for the cards.
  useEffect(() => {
    if (query.trim() && mode === "page") setMode("components");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  /** Brought into view when the page opens. */
  const [sought, setSought] = useState<Element | null>(null);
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
  /** What's asked for in a reusable one is for all of them. */
  const onSelectElement = (el: Element | null) => {
    const id = ((el?.getRootNode() as Partial<ShadowRoot> | undefined)?.host as HTMLElement | undefined)?.dataset.draftPreview;
    onSelected(el, drafts.some((d) => d.id === id && d.saved) ? { scope: "component" } : undefined);
  };
  const shownDrafts = drafts.filter((d) => !hiddenDrafts.includes(d.id));
  /** Elements are under Elements, components under Components. */
  const boardDrafts = shownDrafts.filter((d) => Boolean(d.element) === Boolean(groups));
  const chat = useChat();
  const [folded, setFolded] = useState(false);
  const startChat = (near?: string) => {
    openChat(near);
    setFolded(false);
    setSide(null);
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
  // Sizes are the page's: one part by itself has no screen to be wide on, so it's shown as on the window's own.
  const sized = mode !== "page" && screen.width !== null;
  useEffect(() => {
    if (sized) screen.pick(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sized]);
  /** Just added, with words that are only a stand-in. */
  const [fresh, setFresh] = useState<Element | null>(null);
  /** Something is open at full size, where its words can be typed over. */
  const opened = useRef(false);
  /** The widths the app's classes go by. */
  const [screens, setScreens] = useState<AppScreens>(STANDARD);
  const [sizing, setSizing] = useState<{ el: Element; only: boolean } | null>(null);
  useEffect(() => {
    if (composeOn) void ask({ action: "screens" }).then((r) => r.ok && r.action === "screens" && setScreens(r));
  }, [composeOn]);
  const laneX = (board?.width ?? 0) + 120;
  const DRAFT_SLOT = 520;
  /** Where a draft was put, else in a column beside the cards. */
  const [spots, setSpots] = useState(savedSpots);
  const draftPos = (i: number) => spots[boardDrafts[i]?.id] ?? { x: laneX, y: i * (DRAFT_SLOT + DRAFT_GAP) };
  const [grab, setGrab] = useState<{ id: string; dx: number; dy: number; x: number; y: number; over: string | null } | null>(null);

  const draftEnd = (d: Draft): End => ({ draftId: d.id, label: draftTitle(d), draft: true, plain: Boolean(d.element) });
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
          label: d ? `${label} in ${draftTitle(d)}` : label,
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
    const thing = !chat && !creating.fresh && asksElement(creating.text) && elementAsk(creating.text);
    if (thing) return addAsked(thing);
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
        return d ? draftEnd(d) : null;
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

  // A draft's card goes where it's dragged; let go over a component's card, it's used there instead.
  useEffect(() => {
    if (!grab) return;
    const under = (e: PointerEvent) => {
      const shadow = viewport.current?.getRootNode() as ShadowRoot | Document | undefined;
      const hits = (shadow && "elementsFromPoint" in shadow ? shadow : document).elementsFromPoint(e.clientX, e.clientY);
      const key = hits.map((h) => h.closest("[data-card]")?.getAttribute("data-card")).find((k) => k && !k.startsWith("draft:"));
      return groups ? null : (key ?? null);
    };
    const to = (e: PointerEvent) => {
      const at = toBoard(e.clientX, e.clientY);
      return { x: Math.round(at.x - grab.dx), y: Math.round(at.y - grab.dy) };
    };
    const move = (e: PointerEvent) => setGrab((g) => g && { ...g, ...to(e), over: under(e) });
    const up = (e: PointerEvent) => {
      setGrab(null);
      if (Math.hypot(to(e).x - grab.x, to(e).y - grab.y) * viewRef.current.k < 5) return;
      const key = under(e);
      const target = key && endForCard(key);
      const draft = drafts.find((d) => d.id === grab.id);
      if (target && draft) return setLinkMenu({ source: draftEnd(draft), target, at: { x: e.clientX + 8, y: e.clientY + 8 } });
      const next = { ...spots, [grab.id]: to(e) };
      setSpots(next);
      save(SPOTS_KEY, JSON.stringify(next));
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, { once: true, capture: true });
    const free = onEscape(() => setGrab(null));
    return () => {
      free();
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
    };
    // Which card it is stays the same for the whole drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grab?.id]);

  const strip = ({ label: _l, draft: _d, element: _e, plain: _p, ...end }: End) => end;
  /** Runs a compose request that returns a reviewable plan through the review card. */
  const review = (file: string, run: (text?: string) => ReturnType<typeof compose>, extra: Partial<CodeJob> = {}) => {
    const ids: string[] = [];
    onReview(
      {
        keep: () => edits.keep(),
        ...extra,
        file,
        run: async (text) => {
          const r = await run(text);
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
  /** A change to the app's pages, looked at first; `then` is the page to open after it. */
  const changePages = (request: Parameters<typeof compose>[0], then?: Omit<Made, "from">) => {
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
  /** What's open on the left. */
  const able = (s: Side) => ({ pages: composeOn && can("canvas"), layers: tagged, add: composeOn, styles: designOn })[s];
  const [side, setSide] = useState<Side | null>(() => savedSide((s) => (s === "layers" ? true : able(s))));
  const layers = side === "layers";
  const openSide = (next: Side | null) => {
    setSide(next);
    save(SIDE_KEY, next ?? "");
  };
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [addMenu, setAddMenu] = useState<{ at: { x: number; y: number }; where: string; drop?: Drop } | null>(null);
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
    /** Not held: it follows the pointer until a click puts it down. */
    carried?: boolean;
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
  const put = (drop: Drop, d: { added?: boolean; /** What a new element says. */ text?: string; /** Those are its real words, not a stand-in. */ said?: boolean; /** Once it's there. */ then?: () => void; plan: (target: ComposeEnd, text?: string) => ReturnType<typeof compose>; what: string; done: string; plain?: string; problems: string[] | null }) => {
    const scope = scopeFor(drop);
    const job = measured(scope, d.problems);
    const copies = drop.copies ?? copiesOf(drop);
    if (drop.line) setLanding(drop as Insertion);
    setNote(null);
    const was = selected;
    const same = was && refind(was, false);
    const added = newAt(drop.anchor, drop.position, (el) => {
      // What holds a freely placed part gets a class for that.
      const [alike, restyled] = [refind(el, false), refind(el, false, false)];
      return () => alike() ?? restyled();
    }, Boolean(drop.aside));
    let planned: ComposeEnd | null = null;
    void edits.drop(drop.anchor, {
      ...d,
      plan: async (anchor) => {
        const target = targetOf(drop, anchor);
        planned = target;
        return target ? d.plan(target) : { ok: false, error: "That spot has no source tag, so there's nowhere to write it." };
      },
      look: Boolean(d.problems?.length) || copies > 1,
      after: job.afterWrite,
      settled: () => setLanding((l) => (l === drop ? null : l)),
      placed: async () => {
        d.then?.();
        if (!d.added) return;
        // A draft is drawn on its card and in full: the one that's open can be the later one.
        let part = added();
        for (let i = 0; !part && i < 15; i++) {
          await new Promise((r) => setTimeout(r, 60));
          part = added();
        }
        // What's new is what's worked on next, unless something else was picked by now.
        const now = place.current.selected;
        if (now !== was && now !== same?.()) return;
        if (!part || taggedAt(part) !== part) return;
        onSelectElement(part);
        setSought(part);
        // Its words are only a stand-in: they're there to be typed over.
        if (d.text !== undefined && !d.said && opened.current) setFresh(part);
      },
      review: (plan) => {
        const issues = [...plan.review.issues];
        if (copies > 1 && !plan.note)
          issues.push({ severity: "warning", message: `This code shows in ${copies} places on the page, so all of them change.` });
        if (plan.files.length > 1) issues.push({ severity: "warning", message: `It changes ${plan.files.length} files.` });
        const noted = (p: typeof plan) => ({ ...p, review: { ...p.review, issues: [...p.review.issues, ...issues.slice(plan.review.issues.length)] } });
        review(
          plan.file ?? "",
          async (text) => {
            if (text === undefined || text === d.text || !planned) return noted(plan);
            const r = await d.plan(planned, text);
            return r.ok && r.action === "plan" ? noted(r) : r;
          },
          { ...job, text: d.text },
        );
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
    const look = classesOf(spec).join(" ");
    const aside = rowFor(drop, ELEMENT_SIZE[kind], false);
    const free = freeOf(drop, look, tagFor(spec)) ?? (aside ? undefined : ownHeight(drop, () => standIn(spec), spacingAt(drop.anchor, drop.position)));
    const spacing = free ? undefined : joining(look, aside ? "" : spacingAt(drop.anchor, drop.position), true);
    if (free) spec.className = atPosition(look, free.classes);
    else if (spacing !== undefined) spec.className = respace(look, spacing);
    return { spec, matched, free, aside };
  };
  /** A part for a new place: its row, its spacing, and what would go wrong. Null problems: they can't be told. */
  const partFor = (el: Element, drop: Drop, copy?: boolean, took?: (place: Rect) => void) => {
    const own = el.getAttribute("class") ?? "";
    const aside = rowFor(drop, sizeOf(el), !LEAF.has(el.tagName.toUpperCase()));
    const away = Boolean(aside) || holderOf(drop) !== el.parentElement;
    const free =
      freeOf(drop, usagesOf(el) ? undefined : own, el.tagName) ??
      (away && !aside && !usagesOf(el) && !el.contains(drop.anchor) ? ownHeight(drop, () => el.cloneNode(true) as Element, spacingAt(drop.anchor, drop.position, el)) : undefined);
    const spacing = free ? undefined : joining(own, aside ? "" : spacingAt(drop.anchor, drop.position, el), away);
    const sameTree = el.getRootNode() === drop.anchor.getRootNode();
    const problems = sameTree && !el.contains(drop.anchor) ? checkMove(el, drop.anchor, drop.position, scopeFor(drop), { copy, spacing, free, aside, took }) : null;
    return { free, aside, spacing, problems };
  };
  /** A component from the palette: measured as it is on the page, else as a box of its size. */
  const componentAt = (el: Element | null, label: string, drop: Drop, size: DropSize, took?: (place: Rect) => void, outer?: ReturnType<typeof outerOf>) => {
    // An element joins the layout there itself, a component with what's around it.
    const aside = rowFor(drop, size, !outer || !LEAF.has(outer.tag.toUpperCase()));
    const own = () => {
      if (el) return el.cloneNode(true) as Element;
      const plain = document.createElement(outer!.tag.replace(/\W/g, ""));
      plain.className = outer!.classes;
      return plain;
    };
    const free = (outer && !drop.free ? freeOf(drop, outer.classes, outer.tag) : freeOf(drop)) ?? (outer && !aside ? ownHeight(drop, own, spacingAt(drop.anchor, drop.position)) : undefined);
    const known = el && el.getRootNode() === drop.anchor.getRootNode();
    const problems =
      isAbsolute(free) || !known
        ? checkBox(drop.anchor, drop.position, size, scopeFor(drop), label, { free, aside, took })
        : checkMove(el, drop.anchor, drop.position, scopeFor(drop), { copy: true, free, aside, took });
    // A box says where it goes, but not how what's in it adapts to the width there.
    return { free, aside, problems: isAbsolute(free) || known ? problems : null };
  };
  const addElement = async (kind: ElementKind, drop: Drop, asked = elementRequest, any = false, words?: string) => {
    setElementMenu(null);
    if (drop.refused) return setNote(`${drop.why}. Try another place.`);
    const end = endOf(drop.anchor);
    if (!end) return setNote("That spot has no source tag, so there's nowhere to write the element.");
    const request = asked.trim() || undefined;
    // It was for this one: the next is plain again.
    if (request) setElementRequest("");
    const { spec, matched, free, aside } = elementFor(kind, drop);
    if (words) spec.text = words;
    const where = drop.free
      ? "in"
      : drop.aside
        ? sideOf(drop).toLowerCase()
        : { before: "before", after: "after", "inside-start": "at the start of", "inside-end": "at the end of" }[drop.position];
    const what = `${any ? "part" : kindLabel(kind)} ${where} ${end.label}`;
    const body = {
      action: "element" as const,
      element: spec,
      target: targetOf(drop)!,
      position: drop.position,
      free,
      aside,
      request,
      any: any || undefined,
      label: end.label,
    };
    const plain =
      runtimeConfig().tailwind === false
        ? " It has the page's plain look: select it and say how it should look."
        : matched
          ? " It copies the look of a similar element on the page."
          : "";
    const add = (problems: string[] | null) =>
      put(drop, { added: true, text: kind === "select" ? undefined : (spec.text ?? firstText(kind)), said: Boolean(words), plan: (target, text) => compose({ ...body, target, element: text === undefined ? spec : { ...spec, text } }), what: `Added the ${what}`, done: `Added the ${what}.`, plain, problems });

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
      return d ? { source: draftEnd(d), el: draftRootEl(d.id) } : null;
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
  /** The outer element of a draft that is one element. */
  const elementOf = (source: End) => {
    const draft = "draftId" in source ? drafts.find((d) => d.id === source.draftId && d.element) : undefined;
    return draft && outerOf(draft.code);
  };
  // ── An element saved as a component of the project ─────────────────────────
  const [saving, setSaving] = useState<{ draft: Draft; added: { file: string; count: number }[] } | null>(null);
  const addedAt = async (draft: Draft) => {
    const r = await compose({ action: "copies", draftId: draft.id });
    return r.ok && r.action === "copies" ? r.files : r.ok ? [] : r.error;
  };
  const saveReusable = async (draft: Draft) => {
    const added = await addedAt(draft);
    if (typeof added === "string") return setNote(added);
    setNote(null);
    setSaving({ draft, added });
  };
  /** An element that was just added again, and what was said then: the time to offer it. */
  const [again, setAgain] = useState<{ draft: Draft; said: string; times: number } | null>(null);
  const usedAgain = async (draft: Draft, said: string) => {
    const used = readUsed();
    if (used[draft.id] === ASKED) return;
    const times = (used[draft.id] ?? 0) + 1;
    const added = times > 1 ? await addedAt(draft) : [];
    // Asked once: after that it's on the draft itself.
    const offer = typeof added !== "string" && added.reduce((n, f) => n + f.count, 0) > 1;
    if (offer) setAgain({ draft, said, times });
    writeUsed({ ...used, [draft.id]: offer ? ASKED : times });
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
    // It's on the page already: dropping it may mean moving it, so ask instead of quietly adding a second one.
    if (!asked && el && !("draftId" in source) && !changesDraft(target, drop.position))
      return setAlready({
        label: source.label,
        move: () => void moveElement(el, drop, { label: source.label }),
        copy: () => placeComponent(key, drop, size, true),
      });
    const draft = "draftId" in source ? drafts.find((d) => d.id === source.draftId && d.element) : undefined;
    const outer = draft && outerOf(draft.code);
    const { free, aside, problems } = componentAt(el, source.label, drop, size, undefined, outer);
    const spacing = outer && !free ? joining(outer.classes, aside ? "" : spacingAt(drop.anchor, drop.position), true) : undefined;
    const what = `Added ${draft ? `the ${source.label.toLowerCase()}` : source.label} ${drop.aside ? sideOf(drop).toLowerCase() : drop.position === "before" || drop.position === "after" ? drop.position : "to"} ${target.label}`;
    const done = `${what}.${draft ? ` ${draft.saved ? "It" : "Its draft"} stays in Elements.` : ""}`;
    const inDraft = changesDraft(target, drop.position);
    const go = (problems: string[] | null) =>
      put(drop, {
        added: true,
        plan: (target) => compose({ action: "place", source: strip(source), target, position: drop.position, free, aside, spacing }),
        what,
        done,
        problems,
        then: draft && !draft.saved && !inDraft ? () => void usedAgain(draft, done) : undefined,
      });
    if (inDraft && problems?.length)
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
    screens,
    reach: async (parts, holders) => {
      setNote(null);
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
        if (from) problems = tryOut(() => componentAt(from.el, from.source.label, at, elementDrag.size, took, elementOf(from.source))).problems;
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
    if (picking && !add) {
      const target = part && endOf(part);
      if (!target) return;
      setPicking(null);
      setNote(null);
      return setLinkMenu({ source: picking, target, at: { x: area().left + 40, y: area().top + 80 } });
    }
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
  // Saved as reusable, or not anymore: another file draws it, so what was selected in it is gone.
  const savedOnes = drafts.filter((d) => d.saved).map((d) => d.id).join(" ");
  const savedBefore = useRef(savedOnes);
  /** What was selected until a redraw took it: the panel lets go of it after a moment, and drawing can take longer. */
  const lost = useRef<Element | null>(null);
  useEffect(() => {
    if (selected) lost.current = selected;
    else if (lost.current?.isConnected) lost.current = null;
  }, [selected]);
  useEffect(() => {
    if (savedBefore.current === savedOnes) return;
    const [now, was] = [savedOnes.split(" "), savedBefore.current.split(" ")];
    savedBefore.current = savedOnes;
    const draft = drafts.find((d) => now.includes(d.id) !== was.includes(d.id));
    const part = place.current.selected ?? lost.current;
    if (!draft || !part) return;
    let tries = 100;
    const timer = window.setInterval(() => {
      const now = place.current.selected;
      if (!tries-- || (now && now !== part)) return window.clearInterval(timer);
      const root = part.isConnected ? null : (draftRootEl(draft.id, true) ?? draftRootEl(draft.id));
      if (root) onSelectElement(root);
    }, 80);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedOnes]);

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
    setDraftOpen(null);
    setNote(`Click the ${mode === "page" ? "part of the page" : "card"} ${source.label} goes next to or into. Esc keeps it as a draft.`);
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
    const source = draftEnd(draft);
    if (to === "draft")
      return setNote(
        mode === "page"
          ? `Drafted ${draft.name}. Close it, then add it like any other part: it's under Add, in Components.`
          : `Drafted ${draft.name}. Drag it onto a card, or use its Link to, to put it on the page.`,
      );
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
    if (to !== "pick") showDraft(draft.id);
    if (to) placeDrafted(draft, to);
    // Once for each thing to do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todo]);
  // Written: it's a component of the page now, and the conversation is over.
  const chatWritten = Boolean(chat?.draftId && hiddenDrafts.includes(chat.draftId));
  useEffect(() => {
    if (chatWritten) closeChat();
  }, [chatWritten]);
  const chatState = chat ? (chat.busy ? "busy" : "open") : null;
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
    const draftPicks = shownDrafts.filter((d) => !d.element).map((d) => ({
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

  /** Drafts and the page's components, to add. */
  const addables = () => [
  ...shownDrafts.map((d) => ({ key: `draft:${d.id}`, label: draftTitle(d), draft: true, element: Boolean(d.element), saved: Boolean(d.saved) })),
  // One that's saved is there already.
  ...[...components].filter(([key]) => !drafts.some((d) => d.saved && key === `${d.saved.file}#${d.saved.name}`)).map(([key, c]) => ({ key, label: c.label, draft: false })),
].filter((c) => c.key !== `draft:${draftOpen}`);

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
      whole: inside ? null : (draft?.saved?.name ?? draft?.name ?? (root && usagesOf(root) ? sourceOf(root)!.component : null) ?? null),
      onText: edits.retype,
      onResize: edits.resize,
      sizing: { screens, only: onlyHere ? sizeHere : undefined },
      say: setNote,
      // A free position has no earlier or later.
      onStep: (by) => {
        const to = inside && !locked && !several && !isPlacedFreely(part!) ? stepFrom(part!, by) : null;
        const places = to && withinList(part!, to.anchor, to.position);
        if (places) edits.stepItem(part!, places);
        else if (to && root) void moveElement(part!, { ...to, scope: root });
        return Boolean(to);
      },
      onSend: inside && !locked && !several ? (e) => openMenu(e, part!, nameOf(part!).replace(/^the /, ""), ["copy", "move"]) : null,
      onTidy: () => root && void tidy(root),
      tidying,
    };
  };

  /** Where something new goes without being dragged: after what's selected, in it when it's an empty box, else at the end of what's open. */
  const nextSpot = (): Drop | null => {
    const root = openDraft ? draftRootEl(openDraft.id, true) : focusEl;
    if (!root) return null;
    const part = taggedAt(selected);
    if (part && part !== root && root.contains(part)) {
      if (emptyIn(root).includes(part)) return { anchor: part, position: "inside-end", scope: root };
      const id = part.getAttribute(POINT_EDIT.attr);
      const same = Array.from(part.parentElement?.children ?? []).filter((e) => e.getAttribute(POINT_EDIT.attr) === id);
      // Beside what a list repeats is beside the list.
      return { anchor: same.at(-1) ?? part, position: "after", scope: root, ...(same.length > 1 && { outside: true }) };
    }
    const main = Array.from(root.querySelectorAll("main, [role=main]")).find((e) => sourceOf(e));
    return { anchor: main ?? root, position: "inside-end", scope: root };
  };
  const saysWhere = ({ anchor, position }: Drop) =>
    `${{ before: "before", after: "after", "inside-start": "at the start of", "inside-end": "at the end of" }[position]} ${nameOf(anchor)}`;
  /** The nearest place from there, going out, that can hold it: a list only takes items, say. */
  const fitting = (item: PaletteItem, drop: Drop): Drop => {
    const carry = carried(item);
    for (let at: Drop | null = drop; at; ) {
      const tried: Insertion = allowed({ ...at, line: at.anchor.getBoundingClientRect() }, [], carry);
      if (!tried.refused) return at;
      const holder = holderOf(tried);
      const out = taggedAt(at.position === "after" || at.position === "before" ? holder : at.anchor);
      at = out && out !== at.scope && at.scope.contains(out) ? { anchor: out, position: "after", scope: at.scope } : null;
    }
    return { ...drop, refused: true, why: `${itemLabel(item)} can't go there` };
  };
  /** `any`: what it is, is in what was asked. */
  const addAt = (item: PaletteItem, drop: Drop, asked?: string, any?: boolean, words?: string) => {
    setAddMenu(null);
    const at = fitting(item, drop);
    if ("kind" in item) void addElement(item.kind, at, asked, any, words);
    else placeComponent(item.key, at, componentSize(paletteSource(item.key)?.el));
  };
  /** The list of what can be added, for "@": by what's selected. */
  const openAdd = () => {
    const drop = nextSpot();
    if (!drop && !(selected && endOf(selected))) return setNote("Open the page first, or select a card to add to.");
    const mark = (viewport.current?.getRootNode() as ShadowRoot | undefined)?.querySelector('[data-outline="selected"]')?.getBoundingClientRect();
    const a = area();
    setAddMenu({
      at: mark ? { x: Math.max(a.left, mark.left), y: mark.bottom + 8 } : { x: a.left + a.width / 2 - 134, y: a.top + a.height / 3 },
      where: drop ? saysWhere(drop) : `to ${nameOf(selected!)}`,
      drop: drop ?? undefined,
    });
  };

  // ── A new element by itself ────────────────────────────────────────────────
  const [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null);
  /** Just made, with words that are only a stand-in. */
  const justMade = useRef<string | null>(null);
  const makeElement = async (kind: ElementKind, more: { text?: string; request?: string; any?: boolean; from?: Element } = {}) => {
    setNewMenu(null);
    const name = more.any ? "element" : kindLabel(kind).toLowerCase();
    setNote(`${more.request ? "The AI is making" : "Making"} the ${name}…`);
    const { matched: _m, ...spec } = matchStyle(kind, [], [pageDocument()]);
    if (spec.className) spec.className = respace(spec.className, "");
    const from = more.from && endOf(more.from);
    const r = await compose({ action: "new-element", element: { ...spec, text: more.text }, from: from ? strip(from) : undefined, near: nearSelected, request: more.request, any: more.any });
    if (!r.ok || r.action !== "new-element") return setNote(r.ok ? null : r.error);
    upsert(r.draft);
    setNote(null);
    setMode("elements");
    if (!more.text && !more.request && !from && firstText(kind)) justMade.current = r.draft.id;
    setDraftOpen(r.draft.id);
  };
  /** An element asked for in words: where it says, by what's selected, else a draft. */
  const addAsked = ({ kind, text, request, where }: ElementAsk) => {
    const part = taggedAt(selected);
    const top = pageDocument();
    if (where) {
      const found = partsNamed(top, where.near);
      const [anchor] = found;
      if (found.length === 1) {
        const inside = where.position.startsWith("inside");
        // A button holds nothing: "in" or "to" it is after it.
        const position = inside && LEAF.has(anchor.tagName.toUpperCase()) ? "after" : where.position;
        return addAt({ kind }, { anchor, position, aside: inside ? undefined : besideNow(anchor, where.side), scope: componentRoot(anchor) }, request ?? "", false, text);
      }
      void makeElement(kind, { text, request }).then(() =>
        setNote(`${found.length ? `“${where.near}” is on the page ${found.length} times` : `There's no “${where.near}” on this page`}, so it's a draft. Use Add to… to pick the place.`),
      );
      return;
    }
    const whole = !part || isPageRoot(part) || (openDraft?.element && LEAF.has(draftRootEl(openDraft.id, true)?.tagName.toUpperCase() ?? ""));
    if (whole) return void makeElement(kind, { text, request });
    addAt({ kind }, nextSpot() ?? { anchor: part, position: "after", scope: componentRoot(part) }, request ?? "", false, text);
  };
  /** Takes an element's draft to the page: it goes along with the pointer until a click puts it down. */
  const addDraftTo = (draft: Draft, e: React.MouseEvent) => {
    const el = draftRootEl(draft.id, true) ?? draftRootEl(draft.id);
    const item: PaletteItem = { key: `draft:${draft.id}`, label: draftTitle(draft), draft: true, element: true, saved: Boolean(draft.saved) };
    const size = el ? componentSize(el) : draft.element && draft.element !== "part" ? ELEMENT_SIZE[draft.element] : componentSize(null);
    const { clientX: x, clientY: y } = e;
    setNote(null);
    // Its preview goes, and what's selected in it.
    if (selected && el?.contains(selected)) onSelectElement(null);
    setMode(tagged ? "page" : "components");
    setElementDrag({ item, size, carry: el ? carryOf(el) : undefined, x, y, sx: x, sy: y, flip: false, carried: true });
  };

  /** What was described in Add, written by the AI by what's selected. */
  const askFor = (request: string) => {
    const spot = nextSpot();
    if (!spot) return setNote("Open the page first: what you describe goes on it.");
    addAt({ kind: "box" }, spot, request, true);
  };

  const openAddAt = (drop: Drop, at: { x: number; y: number }) => setAddMenu({ at, where: saysWhere(drop), drop });

  /** A click on a tile (or Enter): added by what's selected. On the board it asks where in the card. */
  const pickItem = (item: PaletteItem) => {
    const spot = nextSpot();
    if (spot) return addAt(item, spot);
    if ("kind" in item) return pickElement(item.kind);
    const source = paletteSource(item.key)?.source;
    const target = selected && endOf(selected);
    if (!source || !target) return setNote(`Select a card first, or drag ${item.label} where it goes.`);
    setLinkMenu({ source, target, at: { x: 270, y: 110 } });
  };
  const pickElement = (kind: ElementKind) => {
    if (!selected) return setNote(`Select a card or a part first, or drag the ${kindLabel(kind).toLowerCase()} where it goes.`);
    const end = endOf(selected);
    if (!end) return setNote("That part has no source tag to add to.");
    setElementMenu({ kind, label: end.label, anchor: selected, draft: false, at: { x: 270, y: 110 } });
  };

  useEffect(() => {
    if (!elementDrag) return;
    const { item, size, carry, carried: loose } = elementDrag;
    const move = (e: PointerEvent) => setElementDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY, flip: e.altKey } : d));
    const { sx, sy } = elementDrag;
    const up = (e: PointerEvent) => {
      setElementDrag(null);
      // Barely moved: a click, which adds to what's selected.
      if (Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return pickItem(item);
      const drop = dropZone.current?.(e.clientX, e.clientY, { size, carry, flip: e.altKey });
      if (drop) return void ("kind" in item ? addElement(item.kind, drop) : placeComponent(item.key, drop, size));
      onCard(e);
    };
    const onCard = (e: PointerEvent) => {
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
    // Going along with the pointer: a press puts it down, on the page or on a card. Anywhere else it's an ordinary click.
    // Heard inside the overlay: outside it, its events can't be stopped (shieldEvents).
    const own = viewport.current?.getRootNode() as unknown as HTMLElement;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !("key" in item)) return;
      const drop = dropZone.current?.(e.clientX, e.clientY, { size, carry, flip: e.altKey });
      const card = !drop && e.composedPath().some((n) => n instanceof Element && n.hasAttribute("data-card"));
      if (!drop && !card) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // The rest of this click isn't for what's under it.
      const quiet = (c: Event) => c.stopImmediatePropagation();
      own.addEventListener("click", quiet, true);
      window.addEventListener("pointerup", () => window.setTimeout(() => own.removeEventListener("click", quiet, true)), { once: true, capture: true });
      // The mark says why not: try another place.
      if (drop?.refused) return;
      setElementDrag(null);
      if (drop) placeComponent(item.key, drop, size);
      else onCard(e);
    };
    // Heard first: letting go over a resize handle would stop there.
    window.addEventListener("pointermove", move, true);
    if (loose) own.addEventListener("pointerdown", down, true);
    else window.addEventListener("pointerup", up, { once: true, capture: true });
    const free = onEscape(() => {
      setElementDrag(null);
      if (loose) setNote(`${itemLabel(item)} stays ${"saved" in item && item.saved ? "" : "a draft, "}in Elements.`);
    });
    return () => {
      free();
      own?.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
    };
    // The dragged kind is fixed once it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(elementDrag)]);

  // On the page, what's selected always opens in the same place, so the page doesn't move for it.
  const hints = mode === "page" && tagged && window.innerWidth >= 1200;
  const panels = usePanels(Boolean(side), right ?? (hints ? "panel" : null), host);
  const rightInset = panels.right && panels.right + 16;
  // The panels sit on the left; full-size views make room for them.
  const paletteW = panels.left;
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

  /** On top: beside the toolbar, else over the view's title. Never on the page, which is being worked on. */
  const toastAt = () => {
    const a = area();
    const tools = toolbar.current;
    const from = Math.max(a.left, tools ? tools.offsetLeft + tools.offsetWidth + 12 : 0);
    const room = a.left + a.width - from;
    if (room < 300) return { x: a.left + a.width / 2, top: a.top + 3, width: Math.min(460, a.width - 16) };
    const width = Math.min(460, room);
    return { x: Math.max(a.left + a.width / 2, from + width / 2), top: 20, width };
  };

  const fit = useCallback(() => {
    if (!board) return;
    const a = area();
    const w = Math.max(board.width, ...boardDrafts.map((_, i) => draftPos(i).x + DRAFT_W));
    const h = Math.max(board.height, ...boardDrafts.map((_, i) => draftPos(i).y + DRAFT_SLOT + DRAFT_GAP));
    const k = clamp(Math.min(1, a.width / w, a.height / h));
    // Too small to read: a search shows its first match instead of every way to it.
    const q = query.trim().toLowerCase();
    const hit = q && k < READABLE ? board.cards.find((c) => c.node.label.toLowerCase().includes(q)) : undefined;
    if (hit) return setView({ k: READABLE, x: a.left + a.width / 2 - (hit.x + CARD_W / 2) * READABLE, y: a.top + a.height / 2 - (hit.y + CARD_H / 2) * READABLE });
    setView({ k, x: a.left + (a.width - w * k) / 2, y: a.top + Math.max(0, (a.height - h * k) / 2) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, area, boardDrafts.length, laneX, query, spots]);

  // Fit when the canvas opens and whenever you enter or leave a component. Until you pan or
  // zoom yourself, keep fitting as the page finishes rendering and the board grows.
  const fittedFor = useRef<string | undefined>(undefined);
  const touched = useRef(false);
  // Pressed since the view opened. Until then it also makes room for a panel that opens a moment later;
  // after that nothing moves away from under the pointer.
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (!board) return;
    const sameView = fittedFor.current?.split(":")[0] === viewId;
    if (sameView && touched.current) return;
    if (!sameView) pressed.current = false;
    const room = pressed.current ? fittedFor.current?.split(":")[3] : `${paletteW}-${rightInset}`;
    const key = `${viewId}:${board.width}x${board.height}:${boardDrafts.length}:${room}`;
    if (fittedFor.current === key) return;
    touched.current = false;
    fittedFor.current = key;
    fit();
  }, [board, viewId, fit, boardDrafts.length, paletteW, rightInset]);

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

  // The wheel zooms around the pointer, as in an open preview; sideways or with Shift it pans. Non-passive so the page doesn't scroll.
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      if (e.ctrlKey || e.metaKey || (!e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX))) zoomAt(wheelFactor(e), e.clientX, e.clientY);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    const onPress = () => void (pressed.current = true);
    node.addEventListener("wheel", onWheel, { passive: false });
    node.addEventListener("pointerdown", onPress, true);
    return () => {
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("pointerdown", onPress, true);
    };
  }, [zoomAt]);

  // Drag the background (or anything while holding Space, or with the middle button) to pan.
  const space = useRef(false);
  const zoomsPreview = useRef(false);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const [panning, setPanning] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || !boardShown) return;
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
    // The page stays open with nothing selected.
    if (mode === "page") return;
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
    const i = boardDrafts.findIndex((d) => d.id === reveal);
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
  useEffect(() => {
    if (!draftOpen || justMade.current !== draftOpen) return;
    // Once it's drawn, its words can be typed over. That can take a busy computer a while.
    const until = Date.now() + 30_000;
    const timer = window.setInterval(() => {
      // It can be drawn again right then, so until its words are open, it's the one there now.
      if (justMade.current === draftOpen && Date.now() < until) return setFresh(draftRootEl(draftOpen, true));
      window.clearInterval(timer);
      justMade.current = null;
    }, 60);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftOpen]);
  const openDraft = draftOpen ? shownDrafts.find((d) => d.id === draftOpen) : undefined;
  // A card goes by its line, which moves when code is added above it: then it's the one that has the element.
  const cardOf = (key: string, el: Element) => {
    const own = byKey.get(key);
    return own?.node.elements.includes(el) ? own : ([...byKey.values()].find(({ node }) => node.elements.includes(el)) ?? own);
  };
  const showDraft = (id: string) => {
    if (mode === "page") return setDraftOpen(id);
    if (groups) setMode("components");
    setReveal(id);
  };
  const focusCard = focus ? cardOf(focus.key, focus.el) : undefined;
  const focusEl = focus && focus.el.isConnected ? focus.el : undefined;
  zoomsPreview.current = Boolean((focusCard && focusEl) || openDraft);
  opened.current = zoomsPreview.current;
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
      if (landed.address && pageCard && mode !== "page") pick(pageCard.node);
    }, 600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed, pageThere]);
  const toggle = useCallback((key: string, open: boolean) => setToggled((prev) => new Map(prev).set(key, open)), []);

  // What the whole page is drawn by: the biggest of the outer components.
  const pageArea = (el?: Element) => (el ? layoutSize(el).w * layoutSize(el).h : 0);
  const pageNode = tagged ? nodes.reduce<MapNode | undefined>((a, b) => (pageArea(b.elements[0]) > pageArea(a?.elements[0]) ? b : a), undefined) : undefined;
  const pageCard = entered || groups || !pageNode ? undefined : byKey.get(pageNode.key);
  /** The cards, unless the page is what's worked on. */
  const boardShown = mode !== "page" || !pageNode;
  const pageOpen = mode === "page" && Boolean(focusEl) && focusEl === pageNode?.elements[0];
  // The app was kept from showing until there's something here (see the Vite plugin's page script).
  const drawn = mode === "page" && pageNode ? pageOpen : Boolean(board);
  useEffect(() => {
    const timer = window.setTimeout(() => window.dispatchEvent(new Event("pe:ready")), drawn ? 0 : 1500);
    return () => window.clearTimeout(timer);
  }, [drawn]);
  // The page is there whenever nothing else is open in its place.
  useEffect(() => {
    const el = pageNode?.elements[0];
    if (mode !== "page" || openDraft || focusEl || !pageThere || !pageNode || !el) return;
    const open = () => setFocus({ key: pageNode.key, el });
    if (!focus) return open();
    // It was just redrawn: first whatever was open gets the chance to come back.
    const timer = window.setTimeout(open, 1200);
    return () => window.clearTimeout(timer);
  }, [mode, openDraft, focusEl, focus, pageThere, pageNode]);
  useEffect(() => {
    if (!adding || !(boardShown || focusEl || openDraft)) return;
    onAdding();
    openAdd();
    // Once for each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding, boardShown, Boolean(focusEl)]);
  /** The layers shown: of what's open, else of the component you're in, or the page. */
  const layerRoot = openDraft ? draftRootEl(openDraft.id, true) : (focusEl ?? enteredNode?.elements[0] ?? pageNode?.elements[0]);
  const layersSize = screens.why ? undefined : sizeAt(sizesOf(screens), (layerRoot?.ownerDocument.defaultView ?? pageWindow()).innerWidth);
  // With the layers open, parts are worked on from the board too.
  const onBoard = !openDraft && !focusEl && layers && selected && selected !== layerRoot && layerRoot?.contains(selected);

  // Delete, Cmd/Ctrl+D, Cmd/Ctrl+G and Cmd/Ctrl+Z on what's selected; Alt and an arrow moves it, and @ adds to it.
  const openTools = openDraft
    ? toolsFor(draftRootEl(openDraft.id, true), openDraft)
    : focusCard && focusEl
      ? toolsFor(focusEl)
      : onBoard
        ? toolsFor(layerRoot)
        : undefined;
  const settable = composeOn ? taggedAt(selected) : null;
  /** What a component was set to, among what can be picked: its variant, its size. */
  const picked = async (end: End | null) => {
    if (!end || !("file" in end) || !end.component || !end.usage?.length) return undefined;
    const r = await ask({ action: "settings", target: strip(end) });
    if (!r.ok || r.action !== "settings") return undefined;
    return { file: end.file, component: end.component, settings: Object.fromEntries(r.settings.flatMap((s) => (s.kind === "choice" ? [[s.name, s.value ?? null]] : []))) };
  };
  const copyStyle = async (el: Element) => {
    const { styleOf } = await import("./compose/look");
    const { copyClip, looksOf } = await import("./compose/styleClip");
    const from = nameOf(el);
    copyClip({ from, classes: styleOf(ownClasses(el), screens), looks: looksOf(el), width: el.ownerDocument.defaultView?.innerWidth ?? 0, of: await picked(endOf(el)) });
    setNote(`Copied the style of ${from}. Select another part and press Paste style.`);
  };
  const pasteStyle = async (el: Element) => {
    const { copied } = await import("./compose/styleClip");
    const clip = copied();
    if (!clip) return setNote("Copy the style of another part first.");
    if (lockedAt(el)) return setNote(IS_LOCKED);
    const same = clip.of && (await picked(endOf(el)));
    // Two uses of one component differ by what they're set to; its classes are the same for both.
    if (!same || same.file !== clip.of!.file || same.component !== clip.of!.component) return edits.paste(el, clip, screens);
    const other = Object.entries(clip.of!.settings).filter(([name, value]) => value !== (same.settings[name] ?? null));
    if (!other.length) return setNote(`It's set like ${clip.from} already.`);
    for (const [name, value] of other) edits.setting(el, name, value);
  };
  useEffect(() => {
    if (deletion || sharing || making) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.repeat) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (composeOn && !mod && e.key === "@") {
        e.preventDefault();
        return openAdd();
      }
      const by = !mod && e.altKey && { arrowup: -1, arrowleft: -1, arrowdown: 1, arrowright: 1 }[key];
      if (by) {
        if (openTools?.onStep(by as -1 | 1)) e.preventDefault();
        return;
      }
      // By its place on the keyboard: with Alt a Mac types another character.
      if (mod && e.altKey && settable && (e.code === "KeyC" || e.code === "KeyV")) {
        e.preventDefault();
        return void (e.code === "KeyC" ? copyStyle(settable) : pasteStyle(settable));
      }
      if (e.altKey) return;
      // Undo always answers: what it undid, or that there's nothing to undo.
      if (mod && !e.shiftKey && key === "z") edits.undo();
      else if (isRedo(e)) edits.redo();
      else if (!composeOn) return;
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

  const settableEnd = settable && endOf(settable);
  // One piece of text: of several, which one is meant isn't known.
  const typedText = settable?.isConnected && !drawnBy(settable) && !settable.childElementCount ? ownText(settable) : null;
  const ownWords = typedText?.data.replace(/\s+/g, " ").trim();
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
      onOptions={(now, options) => edits.options(settable, now, options)}
      onField={(name, value) => edits.field(settable, name, value)}
      onItem={
        edits.itemOf(settable)
          ? { step: (by) => edits.stepItem(settable, by), add: () => edits.duplicate(settable), remove: () => edits.remove(settable) }
          : null
      }
    />
  );

  // For the page, and a draft, which is drawn at a width of its own. A part by itself has them only when it already differs between them.
  const showSizes = settable && (mode === "page" || openDraft || (!screens.why && (differs(sizedOf(settable), screens) || hiddenOn(settable, screens).length > 0)));
  const sizesPart = settable && showSizes && !more.length && (
    <SizesPanel
      el={settable}
      sized={sizedOf(settable)}
      screens={screens}
      onShow={(size, shown) => edits.showOn(settable, size, shown, screens)}
      onSame={(size) => edits.sameSize(settable, size, sizesOf(screens)[2], screens)}
      locked={lockedAt(settable) ? IS_LOCKED : undefined}
    />
  );

  const designPart = settable && !more.length && openTools && !screens.why && !drawnBy(settable) && (
    <DesignPanel
      key={settable.getAttribute(POINT_EDIT.attr)}
      el={settable}
      sized={sizedOf(settable)}
      screens={screens}
      here={sizeHere}
      only={onlyHere}
      all={sizing?.el === settable && !sizing.only}
      copies={instancesOf(settable.getAttribute(POINT_EDIT.attr) ?? "").length}
      onLook={(make, what, done, expect) => edits.look(settable, make, what, done, expect)}
      onResize={(want) => edits.resize(settable, resizeTo(settable, want, { screens, only: onlyHere ? sizeHere : undefined, exact: true }))}
      onSized={(make, done) => edits.look(sizedOf(settable), make, "size", done)}
      onCopy={() => void copyStyle(settable)}
      onPaste={() => void pasteStyle(settable)}
      onSelect={onSelectElement}
      locked={lockedAt(settable) ? IS_LOCKED : undefined}
    />
  );
  /** What a plain element is set to says what it does; a component's settings, a list item's and a picture's or field's are what it shows. */
  const contentful = Boolean(settableEnd && (("file" in settableEnd && settableEnd.usage?.length) || drawnBy(settable!) || edits.itemOf(settable!, true) || /^(?:img|input|textarea|select|video|audio|iframe)$/i.test(settable!.localName)));
  const textPart = settable && ownWords && (
    <TextPart text={ownWords} closed={waiting(settable)} locked={lockedAt(settable) ? IS_LOCKED : undefined} onChange={(to) => edits.retype(settable, ownWords, to)} />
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
      onShow={(event, show, name, target, owner) => change(settable, () => ({ action: "show", target, owner, event, show }), `${show.how} ${name}`, `It ${show.how === "toggle" ? "opens and closes" : `${show.how}s`} ${name} now. Try it in Preview.`)}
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

  /** What's selected, to start a new element from. */
  const liked = newMenu && !openDraft?.element && selected && !isPageRoot(selected) ? taggedAt(selected) : null;
  /** Where a click in Add puts something. */
  const spotNow = side === "add" ? nextSpot() : null;
  const shownAlone = (el: Element) => `${nameOf(el).replace(/^./, (c) => c.toUpperCase())} is shown by itself here, so there is nowhere to move it.`;
  /** Opens the page with it selected: what's shown by itself has nowhere to move to. */
  const toPage = (el: Element) => {
    setMode("page");
    setSought(el);
    selectPart(el);
    setNote(`Now drag ${nameOf(el)} to its new place.`);
  };

  const topLabel = !entered ? null : nodes.length === 1 ? nodes[0].label : "Page";
  const grid = 24 * view.k;

  return (
    <PanelsContext.Provider value={panels}>
    <div {...{ [POINT_EDIT.overlayAttr]: "" }} ref={setHost} className="fixed inset-0 text-white" style={{ zIndex: POINT_EDIT.zIndex }}>
      <PageAtTop />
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
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {board && boardShown ? (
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
                    stroke={selectedPath.includes(card.node.key) ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.22)"}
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
        {board && boardShown && (shownDrafts.length > 0 || linkDrag) && (
          <div
            role="group"
            aria-label="Drafts"
            className="absolute left-0 top-0 origin-top-left"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
          >
            {boardDrafts.length > 0 && (
              <h3
                className="absolute whitespace-nowrap text-[22px] font-semibold text-white"
                style={{ left: laneX, top: -44 }}
              >
                Drafts
              </h3>
            )}
            {boardDrafts.map((draft, i) => {
              const at = grab?.id === draft.id ? grab : draftPos(i);
              return (
                <DraftCard
                  key={draft.id}
                  draft={draft}
                  x={at.x}
                  y={at.y}
                  background={background}
                  onAddTo={draft.element ? (e) => addDraftTo(draft, e) : undefined}
                  onSave={draft.element && !draft.saved ? () => void saveReusable(draft) : undefined}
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
                  onGrab={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const p = toBoard(e.clientX, e.clientY);
                    setGrab({ id: draft.id, dx: p.x - at.x, dy: p.y - at.y, x: at.x, y: at.y, over: null });
                  }}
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
                  stroke="#fff"
                  strokeWidth={2 / view.k}
                  strokeDasharray={`${6 / view.k} ${4 / view.k}`}
                  fill="none"
                />
                <circle cx={linkDrag.to.x} cy={linkDrag.to.y} r={5 / view.k} fill="#fff" />
              </svg>
            )}
          </div>
        )}
        {!board && boardShown && (
          <p className="absolute inset-x-0 top-1/3 text-center text-sm text-white/50">
            {query ? "Nothing on the page matches." : "Nothing to show yet."}
          </p>
        )}
      </div>

      {focusCard && focusEl && !openDraft && (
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
          page={pageOpen}
          onToPage={pageOpen ? undefined : () => toPage(focusEl)}
          onWhole={() => setNote(shownAlone(focusEl))}
          reveal={pageOpen ? sought : null}
          fresh={fresh}
          onFresh={() => setFresh(null)}
          onAdd={composeOn ? openAddAt : undefined}
          onClose={() => (pageOpen ? setMode("components") : setFocus(null))}
          tools={sourceOf(focusEl) ? openTools : undefined}
          onMove={composeOn ? (el, drop, also) => moveParts([el, ...also], drop) : undefined}
        />
      )}

      {openDraft && (
        <DraftFocus
          draft={openDraft}
          background={background}
          area={area()}
          selected={selected}
          onSelectElement={selectPart}
          onClose={() => {
            // It's there on the board, for when it's needed.
            if (openDraft.element && groups) setReveal(openDraft.id);
            setDraftOpen(null);
          }}
          onAddTo={openDraft.element ? (e) => addDraftTo(openDraft, e) : undefined}
          onSave={openDraft.element && !openDraft.saved ? () => void saveReusable(openDraft) : undefined}
          onAdd={openAddAt}
          dragging={elementDrag}
          registerDrop={registerDrop}
          landing={landing}
          check={check}
          tools={openTools}
          fresh={fresh}
          onFresh={() => {
            justMade.current = null;
            setFresh(null);
          }}
          onMove={(el, drop, also) => moveParts([el, ...also], drop)}
        />
      )}

      <div
        ref={toolbar}
        role="toolbar"
        aria-label="Canvas tools"
        style={{ maxWidth: `calc(100vw - 2rem - ${rightInset}px)` }}
        className="absolute left-4 top-4 flex flex-wrap items-center gap-2 rounded-2xl pe-panel px-1.5 py-1.5 text-xs"
      >
        <ViewSwitch showing="edit" onShow={onShowPage} />
        <nav aria-label="Where you are" className="flex items-center gap-1 font-semibold">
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
              <span className="text-white">{enteredNode?.label}</span>
            </>
          ) : (
            <div role="tablist" aria-label="Show the page as" className="flex rounded-md bg-white/5 p-0.5">
              {(
                [
                  ...(tagged ? [["page", "Page"] as const] : []),
                  ["components", tagged ? "Components" : "Parts"],
                  ["elements", "Elements"],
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
        {boardShown && <label className="flex min-w-16 max-w-44 flex-1 basis-16 items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1">
          <Search size={13} className="text-white/55" />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Find a part…"
            aria-label="Find a part of the page"
            className="w-full min-w-0 bg-transparent text-xs text-white outline-none placeholder:text-white/55"
          />
        </label>}
        {boardShown && <div className="flex items-center rounded-md bg-white/5">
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
          <button
            type="button"
            onClick={fit}
            aria-label="Fit everything"
            title="Fit (Shift+1)"
            className="rounded p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <Maximize size={13} />
          </button>
        </div>}
        {pageOpen && !openDraft && <SizeSwitch screen={screen} />}
      </div>

      {chat &&
        chatSlot &&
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
              showDraft(draft.id);
              setNote(`Started ${draft.name}. ${mode === "page" ? "Drag" : "Open it full size and drag"} elements in from Add.`);
              openSide("add");
            }}
            onClose={closeChat}
          />,
          chatSlot,
        )}
      {making && (
        <MakeComponent
          parts={making.length}
          suggested={(making[0].getAttribute(LAYER_ATTR) ?? "").replace(/[^\w ]/g, "").replace(/(?:^| +)(\w)/g, (_, c: string) => c.toUpperCase())}
          onMake={(name) => makeComponent(making, name)}
          onClose={() => setMaking(null)}
        />
      )}
      {saving && (
        <MakeComponent
          parts={1}
          added={saving.added}
          suggested={nameFor(saving.draft)}
          everywhere={saving.draft.id in readUsed()}
          onMake={(name, everywhere) => {
            const { id } = saving.draft;
            const root = draftRootEl(id, true) ?? draftRootEl(id);
            const save = () => compose({ action: "reusable", draftId: id, name, everywhere });
            // One new file is written at once; the places it's used in are looked at first. From the page the draft isn't drawn.
            if (!root || everywhere) return review(saving.draft.file, save);
            change(root, () => ({ action: "reusable", draftId: id, name, everywhere }), `save ${name} as reusable`, `Saved ${name}. It's under Reusable in Add now.`);
          }}
          onClose={() => setSaving(null)}
        />
      )}
      {settingsPart && settingsSlot && createPortal(
          <>
            {behavior ? (
              <>
                {actionsPart}
                {connectPart}
                {!contentful && settingsPart}
              </>
            ) : (
              <>
                {textPart}
                {contentful && settingsPart}
                {sizesPart && openTools && sizeHere && !screens.why && <SizeScope here={sizeHere} only={onlyHere} onOnly={(only) => setSizing({ el: settable, only })} locked={lockedAt(settable) ? IS_LOCKED : undefined} />}
                {designPart}
                {sizesPart}
              </>
            )}
          </>,
          settingsSlot,
        )}
      {(Object.keys({ pages: 1, layers: 1, add: 1, styles: 1 }) as Side[]).some(able) && (
        <LeftPanel side={side && able(side) ? side : null} able={able} onSide={openSide} top={top} height={area().height} width={paletteW}>
          {side === "pages" && host && (
            <PagesPanel unsaved={unsaved} canAdd={can("canvas")} canDelete={can("code")} onOpen={go} onMake={addPage} onChange={changePage} over={host.parentElement ?? host} onFold={() => openSide(null)} />
          )}
          {side === "styles" && (
            <DesignView
              onPage={components}
              version={version}
              background={background}
              onReview={(job) => onReview(job, [])}
              say={setNote}
              over={host?.parentElement ?? host}
              onFold={() => openSide(null)}
              onNewComponent={composeOn ? () => startChat() : undefined}
              onShow={onSelectElement}
            />
          )}
          {layers && (
            <Layers
              root={layerRoot ?? null}
              version={version + (openDraft?.revision ?? 0)}
              parts={selected ? [taggedAt(selected) ?? selected, ...more] : []}
              onSelect={selectPart}
              onMove={composeOn && can("canvas") ? (parts, drop) => moveParts(parts, drop) : undefined}
              onRename={composeOn && can("canvas") ? edits.rename : undefined}
              onLocked={() => setLocks((n) => n + 1)}
              hiddenOn={(el) => (screens.why ? [] : hiddenOn(el, screens))}
              isOff={(el) => !screens.why && isOff(el, layersSize, screens)}
              onSwitch={composeOn && can("canvas") && !screens.why ? (els, on) => Promise.all(els.map((el) => edits.switchTo(el, on, layersSize, screens))) : undefined}
              onClose={() => openSide(null)}
            />
          )}
          {side === "add" && (
            <ElementPalette
              request={elementRequest}
              onRequest={setElementRequest}
              onAsk={can("canvas") ? askFor : undefined}
              where={spotNow && saysWhere(spotNow)}
              components={addables()}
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
              onNew={() => startChat(nearSelected)}
              onNewElement={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setNewMenu({ x: r.right + 12, y: r.top - 180 });
              }}
              onClose={() => openSide(null)}
            />
          )}
        </LeftPanel>
      )}
      {hints && !right && <Hint width={panels.right} bottom={BOTTOM} />}
      {widenSlot && createPortal(<Widen part="right" />, widenSlot)}
      {side && <Divider side="left" x={area().left - 4} top={top} height={area().height} />}
      {panels.right > 0 && <Divider side="right" x={window.innerWidth - rightInset - 8} top={top} height={area().height} />}
      {addMenu && (
        <AddMenu
          at={addMenu.at}
          where={addMenu.where}
          components={addables()}
          onPick={(item) => {
            setAddMenu(null);
            if (addMenu.drop) addAt(item, addMenu.drop, "");
            else pickItem(item);
          }}
          onAsk={addMenu.drop && can("canvas") ? (request) => addAt({ kind: "box" }, addMenu.drop!, request, true) : undefined}
          onClose={() => setAddMenu(null)}
        />
      )}
      {newMenu && (
        <AddMenu
          at={newMenu}
          title="New element"
          where="Opens by itself, as a draft"
          components={[]}
          like={liked ? { label: nameOf(liked).replace(/^the /, ""), onPick: () => void makeElement(kindOf(liked) ?? "box", { from: liked, any: !kindOf(liked) }) } : undefined}
          onPick={(item) => "kind" in item && void makeElement(item.kind)}
          onAsk={(words) => {
            const ask = describedAs(words);
            void (ask ? makeElement(ask.kind, ask) : makeElement("box", { request: words, any: true }));
          }}
          onClose={() => setNewMenu(null)}
        />
      )}
      {elementDrag?.carried && (
        <Toast text={`Click where ${itemLabel(elementDrag.item).toLowerCase()} goes. Esc ${"saved" in elementDrag.item && elementDrag.item.saved ? "cancels" : "keeps it as a draft"}.`} stays at={toastAt()} onClose={() => setElementDrag(null)} />
      )}
      {grab?.over && (
        <p role="status" className="pointer-events-none absolute bottom-[136px] left-4 rounded-xl pe-panel px-3 py-2 text-xs">
          Let go to use it in {byKey.get(grab.over)?.node.label}.
        </p>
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
          className="absolute bottom-[136px] left-4 w-[380px] rounded-2xl pe-panel p-3 text-xs text-white"
        >
          <p className="font-semibold">{already.label} is already on the page</p>
          <p className="mt-1 text-white/70">Move it here, or add a second one? Either can change the layout; you see the diff first.</p>
          <div className="mt-2 flex justify-end gap-2">
            {(
              [
                ["Cancel", () => {}, "text-white/70 hover:bg-white/10"],
                ["Add a copy", already.copy, "bg-white/10 hover:bg-white/15"],
                ["Move it", already.move, "bg-white text-black hover:bg-neutral-200"],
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
        <p role="status" className="absolute bottom-[136px] left-4 rounded-xl pe-panel px-3 py-2 text-xs text-white/80">
          Loading your app at {screen.width} px…
        </p>
      )}
      {note && !already && !confirm && !elementMenu && !elementDrag && (
        <Toast
          text={note}
          stays={Boolean(picking)}
          at={toastAt()}
          onClose={() => {
            setNote(null);
            setPicking(null);
          }}
        >
          {focusEl && !pageOpen && note === shownAlone(focusEl) && (
            <button type="button" onClick={() => toPage(focusEl)} className="shrink-0 font-semibold text-white hover:text-white/80">
              Move it on the page
            </button>
          )}
          {note === edits.undoable && (
            <button type="button" onClick={edits.undo} className="shrink-0 font-semibold text-white hover:text-white/80">
              Undo
            </button>
          )}
          {again && note === edits.undoable && note.startsWith(again.said) && (
            <button type="button" onClick={() => void saveReusable(again.draft)} title={`You've added it ${again.times} times. As a reusable one, a change to its look changes them all`} className="shrink-0 rounded-md bg-white px-2 py-1 font-semibold text-black hover:bg-neutral-200">
              Used {again.times} times: make it reusable
            </button>
          )}
          {note === edits.offer?.message && (
            <button type="button" onClick={edits.offer.go} title="Undo that, and change it in this place only" className="shrink-0 font-semibold text-white hover:text-white/80">
              Only this one
            </button>
          )}
        </Toast>
      )}
    </div>
    </PanelsContext.Provider>
  );
}
