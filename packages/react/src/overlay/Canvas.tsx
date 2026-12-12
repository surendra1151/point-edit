import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  EyeOff,
  Link2,
  Maximize,
  Minus,
  MonitorPlay,
  Plus,
  Search,
  SquarePlus,
  SquareArrowOutUpRight,
  Shapes,
} from "lucide-react";
import type { ElementKind, PlacePosition } from "@point-edit/core";
import { POINT_EDIT, runtimeConfig } from "../config";
import { CARD_H, CARD_W, THUMB_H, connector, layoutBoard, layoutGroups, type PlacedCard } from "../inspect/board";
import { flattenUi } from "../inspect/markers";
import FocusView, { type DropResolver } from "./FocusView";
import { checkFit, kindLabel, layoutIssues, matchStyle, nameOf } from "./compose/elements";
import { DragChip, ElementMenu, ElementPalette } from "./compose/Palette";
import { buildComponentTree, buildUiTree, filterTree, findPath, type MapNode } from "../inspect/pageMap";
import { drawSnapshot, type SnapshotResult } from "../inspect/snapshot";
import { isTyping } from "../inspect/events";
import { nearestSource, sourceOf } from "../inspect/componentInfo";
import type { CodeJob } from "./CodeChangeCard";
import {
  compose,
  ComposerPanel,
  DRAFT_GAP,
  DRAFT_W,
  DraftCard,
  DraftFocus,
  LinkMenu,
  useDrafts,
  type End,
  type LinkChoice,
} from "./compose/Compose";

/**
 * Dev Mode's canvas: the page laid out as cards on a pan-and-zoom board, like
 * frames in a design tool. Each card is a live copy of one component, and the
 * cards form the component tree: the app on top, what it renders beneath,
 * joined by lines. Double-click (or the open button) enters a component to
 * see its headings, buttons and fields as cards. Loaded on demand.
 */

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
  onReview: (job: CodeJob, ids: string[]) => void;
  /** Drafts already written by an open review; not shown. */
  hiddenDrafts: string[];
  /** Bumps when drafts changed outside the canvas (a review closed). */
  draftsVersion: number;
};

type View = { x: number; y: number; k: number };

const REBUILD_DELAY = 400;
const REFRESH_MS = 700;
const MIN_ZOOM = 0.08;
const MAX_ZOOM = 2.5;
// Room for the toolbar above and the command bar below.
const TOP = 72;
const BOTTOM = 136;
const SIDE = 24;

const clamp = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** The component tree, or what you see when the page has no source tags. Rebuilt as the page changes. */
function usePageTree(): { nodes: MapNode[]; tagged: boolean } {
  const build = () => {
    const components = buildComponentTree();
    return components.length ? { nodes: components, tagged: true } : { nodes: buildUiTree(), tagged: false };
  };
  const [tree, setTree] = useState(build);
  useEffect(() => {
    let timer = 0;
    // The overlay lives in a shadow root, so its own updates never reach this observer.
    const observer = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTree(build()), REBUILD_DELAY);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);
  return tree;
}

/** Bumps when the page's classes, styles or structure change, so visible cards redraw (throttled). */
function usePageVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let timer = 0;
    const observer = new MutationObserver(() => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        setVersion((v) => v + 1);
      }, REFRESH_MS);
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style", "src", "value"],
    });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);
  return version;
}

/** The page's own background, so a card looks like the page does. */
function pageBackground(): string {
  for (const el of [document.body, document.documentElement]) {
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

function Thumbnail({ el, version, background }: { el: Element; version: number; background: string }) {
  const host = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<SnapshotResult>("ok");

  // Only cards on screen draw their copy.
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "200px" });
    io.observe(node);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const node = host.current;
    if (node && visible) setResult(drawSnapshot(node, el, CARD_W - 16, THUMB_H - 16));
  }, [el, visible, version]);

  return (
    <div className="flex items-center justify-center overflow-hidden" style={{ background, height: THUMB_H }}>
      <div ref={host} aria-hidden="true" {...{ inert: "" }} />
      {result !== "ok" && (
        <span className="text-[11px] text-slate-500">
          {result === "hidden" ? "Not visible right now" : "Too large to preview"}
        </span>
      )}
    </div>
  );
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
};

function Card({ card, active, version, background, mono, canEnter, onPick, onEnter, onToggle, onStartLink }: CardProps) {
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
      <button
        type="button"
        onClick={() => onPick(node)}
        title={node.source ? `${node.source.file}:${node.source.line}` : undefined}
        aria-label={`Select ${node.label}`}
        tabIndex={-1}
        className="block w-full overflow-hidden rounded-t-[11px] text-left"
      >
        {node.elements[0] && <Thumbnail el={node.elements[0]} version={version} background={background} />}
      </button>
      <div
        className={`flex h-[34px] items-center gap-1.5 border-t border-white/10 px-2.5 text-xs ${active ? "bg-amber-400/15 text-amber-100" : "text-white/85"}`}
      >
        <button type="button" onClick={() => onPick(node)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
          <span className={`truncate font-medium ${mono ? "font-mono" : ""}`}>{node.label}</span>
          {node.detail && <span className="truncate text-white/40">{node.detail}</span>}
          {node.hidden && <EyeOff size={11} className="shrink-0 text-white/40" aria-label="Hidden" />}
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
        {canEnter && (
          <button
            type="button"
            onClick={() => onEnter(node)}
            aria-label={`Open ${node.label} to see its elements`}
            title="Open (or double-click) to see its elements"
            className="shrink-0 rounded p-1 text-white/50 hover:bg-white/10 hover:text-white"
          >
            <SquareArrowOutUpRight size={12} />
          </button>
        )}
      </div>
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
type Mode = "components" | "elements";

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
  hiddenDrafts,
  draftsVersion,
}: Props) {
  const { nodes, tagged } = usePageTree();
  const version = usePageVersion();
  const [background] = useState(pageBackground);
  const [entered, setEntered] = useState<string | null>(null);
  // Components: the component tree. Elements: every UI element as its own card, grouped by type.
  const [mode, setModeState] = useState<Mode>(() => {
    try {
      return localStorage.getItem(MODE_KEY) === "elements" ? "elements" : "components";
    } catch {
      return "components";
    }
  });
  const setMode = (next: Mode) => {
    setModeState(next);
    setEntered(null);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // Storage can be blocked; the choice just won't persist.
    }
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
    return { key: "page", label: "Page", kind: "page", elements: [document.body], source: null, hidden: false, children: top };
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
  const { drafts, upsert, remove } = useDrafts(draftsVersion);
  const shownDrafts = drafts.filter((d) => !hiddenDrafts.includes(d.id));
  const [composer, setComposer] = useState<{ into: End | null; near?: string } | null>(null);
  const [linkMenu, setLinkMenu] = useState<{ source: End; target: End; at: { x: number; y: number } } | null>(null);
  const [linkDrag, setLinkDrag] = useState<{ source: End; from: { x: number; y: number }; to: { x: number; y: number } } | null>(
    null,
  );
  const [note, setNote] = useState<string | null>(null);
  const laneX = (board?.width ?? 0) + 120;
  const DRAFT_SLOT = 520;
  const draftPos = (i: number) => ({ x: laneX, y: i * (DRAFT_SLOT + DRAFT_GAP) });

  /** The selected element as a link target, when it has a source tag. */
  const selectedEnd = useMemo<End | null>(() => {
    if (!selected) return null;
    const { source } = nearestSource(selected);
    if (!source) return null;
    const node = selectedKey ? byKey.get(selectedKey)?.node : undefined;
    return {
      file: source.file,
      line: source.line,
      column: source.column,
      component: source.component,
      label: node?.label ?? source.component ?? selected.tagName.toLowerCase(),
      element: node ? node.kind !== "component" : true,
    };
  }, [selected, selectedKey, byKey]);

  const endForCard = useCallback(
    (key: string): End | null => {
      if (key.startsWith("draft:")) {
        const d = drafts.find((x) => x.id === key.slice(6));
        return d ? { draftId: d.id, label: d.name, draft: true } : null;
      }
      const node = byKey.get(key)?.node;
      if (!node?.source) return null;
      const { file, line, column, component } = node.source;
      const element = node.kind !== "component";
      const label = element && node.detail ? `${node.label} “${node.detail.slice(0, 24)}”` : node.label;
      return { file, line, column, component, label, element };
    },
    [byKey, drafts],
  );

  const toBoard = (clientX: number, clientY: number) => {
    const v = viewRef.current;
    return { x: (clientX - v.x) / v.k, y: (clientY - v.y) / v.k };
  };
  const startLink = (e: React.PointerEvent, source: End) => {
    e.preventDefault();
    e.stopPropagation();
    const at = toBoard(e.clientX, e.clientY);
    setLinkDrag({ source, from: at, to: at });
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
      setLinkMenu({ source, target, at: { x: e.clientX + 8, y: e.clientY + 8 } });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    // The drag's source is fixed once it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(linkDrag), endForCard]);

  const strip = ({ label: _l, draft: _d, element: _e, ...end }: End) => end;
  /** Runs a compose request that returns a reviewable plan through the review card. */
  const review = (file: string, run: () => ReturnType<typeof compose>, extra: Partial<CodeJob> = {}) => {
    const ids: string[] = [];
    onReview(
      {
        ...extra,
        file,
        run: async () => {
          const r = await run();
          if (r.ok && r.action === "plan") {
            ids.push(...r.drafts);
            return r;
          }
          return r.ok ? { ok: false as const, error: "Unexpected answer from the dev server." } : r;
        },
      },
      ids,
    );
  };
  const link = async (source: End, target: End, choice: LinkChoice) => {
    setLinkMenu(null);
    if ("draftId" in target) {
      setNote(`Placing ${source.label} inside ${target.label}…`);
      const r = await compose({
        action: "place",
        source: strip(source),
        target: strip(target),
        position: choice.mode === "place" ? choice.position : "inside-end",
      });
      if (r.ok && r.action === "draft-updated") {
        upsert(r.draft);
        setNote(`${target.label} now renders ${source.label}. It's written with ${target.label}.`);
      } else setNote(r.ok ? null : r.error);
      return;
    }
    review(target.file, () =>
      compose(
        choice.mode === "place"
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
  type Drop = { anchor: Element; position: PlacePosition; scope: Element };
  const [palette, setPalette] = useState(false);
  const [elementRequest, setElementRequest] = useState("");
  const [elementDrag, setElementDrag] = useState<{ kind: ElementKind; x: number; y: number } | null>(null);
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

  /** A page or draft element as a compose end; draft previews are tagged with their preview file. */
  const endOf = useCallback(
    (el: Element): End | null => {
      const src = sourceOf(el);
      if (!src) return null;
      const label = nameOf(el).replace(/^the /, "");
      const inDraft = /(?:^|\/)\.point-edit\/drafts\/([\w-]+)\.[jt]sx?$/.exec(src.file);
      if (inDraft) {
        const d = drafts.find((x) => x.id === inDraft[1]);
        return {
          draftId: inDraft[1],
          line: src.line,
          column: src.column,
          label: d ? `${label} in ${d.name}` : label,
          draft: true,
        };
      }
      return { file: src.file, line: src.line, column: src.column, component: src.component, label, element: true };
    },
    [drafts],
  );
  /** The root of the component an element belongs to: what a new element's fit is checked in. */
  const componentRoot = (el: Element) => {
    const name = sourceOf(el)?.component;
    let at = el;
    while (at.parentElement && sourceOf(at.parentElement)?.component === name) at = at.parentElement;
    return at;
  };
  /** A draft card's (or full-size view's) outer element, inside its preview. */
  const draftRootEl = (draftId: string) => {
    const scope = viewport.current?.getRootNode() as ShadowRoot | Document | undefined;
    return (
      (scope ?? document)
        .querySelector(`[data-card="draft:${draftId}"] [data-draft-preview]`)
        ?.shadowRoot?.querySelector("[data-frame] > *") ?? null
    );
  };

  const addElement = async (kind: ElementKind, drop: Drop) => {
    setElementMenu(null);
    const end = endOf(drop.anchor);
    if (!end) return setNote("That spot has no source tag, so there's nowhere to write the element.");
    const request = elementRequest.trim() || undefined;
    const near = [
      ...(drop.position === "before" || drop.position === "after"
        ? [drop.anchor, ...Array.from(drop.anchor.parentElement?.children ?? [])]
        : Array.from(drop.anchor.children)),
    ];
    const { matched, ...spec } = matchStyle(kind, near, [drop.scope, document]);
    const where = { before: "before", after: "after", "inside-start": "at the start of", "inside-end": "at the end of" }[
      drop.position
    ];
    const what = `${kindLabel(kind)} ${where} ${end.label}`;
    const body = {
      action: "element" as const,
      element: spec,
      target: strip(end),
      position: drop.position,
      request,
      label: end.label,
    };

    if ("draftId" in end) {
      const run = async () => {
        setConfirm(null);
        setNote(request ? `The AI is adding the ${what}…` : `Adding the ${what}…`);
        const r = await compose(body);
        if (r.ok && (r.action === "draft-updated" || r.action === "revise")) {
          upsert(r.draft);
          setNote(`Added the ${what}.${matched && !request ? " It copies the look of a similar element on the page." : ""}`);
        } else setNote(r.ok ? null : r.error);
      };
      if (request) return void run();
      const problems = await checkFit(drop.anchor, drop.position, spec, drop.scope);
      if (problems.length) return setConfirm({ title: `The ${what} doesn't fit`, problems, go: () => void run() });
      return void run();
    }

    // Your files: a reviewed plan, with the fit measured before (when it's from the palette) and after writing.
    const scopeId = drop.scope.getAttribute(POINT_EDIT.attr);
    const beforeIssues = layoutIssues(drop.scope);
    const afterWrite = async () => {
      const scope = scopeId ? document.querySelector(`[${POINT_EDIT.attr}="${CSS.escape(scopeId)}"]`) : null;
      return scope ? [...layoutIssues(scope)].filter((i) => !beforeIssues.has(i)) : [];
    };
    const problems = request ? null : await checkFit(drop.anchor, drop.position, spec, drop.scope);
    review(end.file, () => compose(body), {
      afterWrite,
      layout: problems
        ? {
            id: "layout",
            label: "Fits",
            status: problems.length ? "fail" : "pass",
            problems,
            note: "Measured in the page before writing",
          }
        : undefined,
    });
  };

  const pickElement = (kind: ElementKind) => {
    if (!selected) return setNote(`Select a card or a part first, or drag the ${kindLabel(kind).toLowerCase()} where it goes.`);
    const end = endOf(selected);
    if (!end) return setNote("That part has no source tag to add to.");
    setElementMenu({ kind, label: end.label, anchor: selected, draft: false, at: { x: 270, y: 110 } });
  };

  useEffect(() => {
    if (!elementDrag) return;
    const kind = elementDrag.kind;
    const move = (e: PointerEvent) => setElementDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY } : d));
    const up = (e: PointerEvent) => {
      setElementDrag(null);
      const drop = dropZone.current?.(e.clientX, e.clientY);
      if (drop) return void addElement(kind, drop);
      const shadow = viewport.current?.getRootNode() as ShadowRoot | Document | undefined;
      const hits = (shadow && "elementsFromPoint" in shadow ? shadow : document).elementsFromPoint(e.clientX, e.clientY);
      const key = hits
        .map((h) => h.closest("[data-card]"))
        .find(Boolean)
        ?.getAttribute("data-card");
      if (!key) return;
      const at = { x: e.clientX + 8, y: e.clientY + 8 };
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
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    // The dragged kind is fixed once it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(elementDrag)]);

  // The palette sits on the left; full-size views make room for it.
  const paletteW = palette ? 252 : 0;
  const area = useCallback(
    () => ({
      left: SIDE + paletteW,
      top: TOP,
      width: window.innerWidth - SIDE * 2 - rightInset - paletteW,
      height: window.innerHeight - TOP - BOTTOM,
    }),
    [rightInset, paletteW],
  );

  const fit = useCallback(() => {
    if (!board) return;
    const a = area();
    const w = shownDrafts.length ? laneX + DRAFT_W : board.width;
    const h = Math.max(board.height, shownDrafts.length * (DRAFT_SLOT + DRAFT_GAP));
    const k = clamp(Math.min(1, a.width / w, a.height / h));
    setView({ k, x: a.left + (a.width - w * k) / 2, y: a.top + Math.max(0, (a.height - h * k) / 2) });
  }, [board, area, shownDrafts.length, laneX]);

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
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const [panning, setPanning] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      if (e.key === " ") {
        space.current = e.type === "keydown";
        return;
      }
      if (e.type !== "keydown" || e.metaKey || e.ctrlKey || e.altKey) return;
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
  const focusTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(focusTimer.current), []);
  useEffect(() => {
    if (!selected) setFocus(null);
  }, [selected]);
  useEffect(() => setFocus(null), [viewId]);
  const pick = useCallback(
    (node: MapNode) => {
      onPick(node);
      window.clearTimeout(focusTimer.current);
      const el = node.elements[0];
      if (el) focusTimer.current = window.setTimeout(() => setFocus({ key: node.key, el }), FOCUS_DELAY);
    },
    [onPick],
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
  const focusCard = focus ? byKey.get(focus.key) : undefined;
  const focusEl = focus && focus.el.isConnected ? focus.el : undefined;
  const toggle = useCallback((key: string, open: boolean) => setToggled((prev) => new Map(prev).set(key, open)), []);

  const topLabel = !entered ? null : nodes.length === 1 ? nodes[0].label : "Page";
  const grid = 24 * view.k;

  return (
    <div {...{ [POINT_EDIT.overlayAttr]: "" }} className="fixed inset-0 text-white" style={{ zIndex: POINT_EDIT.zIndex }}>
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
                  composeOn && card.node.kind === "component" && card.node.source
                    ? (e, node) => {
                        const end = endForCard(node.key);
                        if (end) startLink(e, end);
                      }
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
                  linkTarget={selectedEnd}
                  onRevised={(d) => upsert(d)}
                  onDiscard={() => remove([draft.id])}
                  onCreate={() => review(draft.file, () => compose({ action: "create", draftId: draft.id }))}
                  onLinkTo={(target) =>
                    setLinkMenu({
                      source: { draftId: draft.id, label: draft.name, draft: true },
                      target,
                      at: { x: window.innerWidth / 2 - 140, y: 140 },
                    })
                  }
                  onStartDrag={(e) => startLink(e, { draftId: draft.id, label: draft.name, draft: true })}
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

      {focusCard && focusEl && (
        <FocusView
          node={focusCard.node}
          el={focusEl}
          selected={selected}
          version={version}
          background={background}
          area={area()}
          canEnter={!enteredNode && !groups && focusCard.node.kind === "component"}
          onEnter={() => enter(focusCard.node)}
          onSelectElement={onSelectElement}
          dragging={elementDrag}
          registerDrop={registerDrop}
          onShowPage={onShowPage}
          onClose={() => setFocus(null)}
        />
      )}

      {openDraft && (
        <DraftFocus
          draft={openDraft}
          background={background}
          area={area()}
          onClose={() => setDraftOpen(null)}
          dragging={elementDrag}
          registerDrop={registerDrop}
        />
      )}

      <div
        role="toolbar"
        aria-label="Canvas tools"
        style={{ maxWidth: `calc(100vw - 2rem - ${rightInset}px)` }}
        className="absolute left-4 top-4 flex flex-wrap items-center gap-2 rounded-xl border border-white/15 bg-neutral-950/95 px-2 py-1.5 text-xs shadow-2xl backdrop-blur"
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
              <ChevronRight size={12} className="text-white/40" />
              <span className="text-amber-200">{enteredNode?.label}</span>
            </>
          ) : (
            <div role="tablist" aria-label="Show the page as" className="flex rounded-md bg-white/5 p-0.5">
              {(
                [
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
        <label className="flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1">
          <Search size={13} className="text-white/40" />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Find a part…"
            aria-label="Find a part of the page"
            className="w-36 bg-transparent text-xs text-white outline-none placeholder:text-white/35"
          />
        </label>
        <div className="flex items-center rounded-md bg-white/5">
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
        </div>
        {composeOn && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              aria-pressed={palette}
              onClick={() => setPalette((p) => !p)}
              title="Drag a heading, button, field… into a component"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${palette ? "bg-sky-500 text-white" : "bg-white/10 hover:bg-white/15"}`}
            >
              <Shapes size={13} /> Add element
            </button>
            <button
              type="button"
              onClick={() =>
                setComposer({ into: null, near: selectedEnd && "file" in selectedEnd ? selectedEnd.file : undefined })
              }
              title="Describe a new component; the AI drafts it on the canvas"
              className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 font-semibold hover:bg-white/15"
            >
              <SquarePlus size={13} /> New component
            </button>
            {selectedEnd && (
              <button
                type="button"
                onClick={() => setComposer({ into: selectedEnd, near: "file" in selectedEnd ? selectedEnd.file : undefined })}
                title={`Describe something to add inside ${selectedEnd.label}`}
                className="inline-flex max-w-[180px] items-center gap-1 rounded-md bg-white/10 px-2 py-1 font-semibold hover:bg-white/15"
              >
                <Plus size={13} /> <span className="truncate">Add to {selectedEnd.label}</span>
              </button>
            )}
            {selectedEnd && shownDrafts.length > 0 && (
              <select
                aria-label={`Link a draft to ${selectedEnd.label}`}
                value=""
                onChange={(e) => {
                  const d = shownDrafts.find((x) => x.id === e.target.value);
                  if (d)
                    setLinkMenu({
                      source: { draftId: d.id, label: d.name, draft: true },
                      target: selectedEnd,
                      at: { x: 16, y: 104 },
                    });
                }}
                className="max-w-[160px] rounded-md border border-white/15 bg-neutral-900 px-1.5 py-1 text-xs text-white"
              >
                <option value="">Link a draft here…</option>
                {shownDrafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={onShowPage}
          title="Back to the live page (C)"
          className="inline-flex items-center gap-1.5 rounded-md bg-amber-400 px-2 py-1 font-semibold text-black hover:bg-amber-300"
        >
          <MonitorPlay size={13} /> Live page
        </button>
      </div>

      {composer && (
        <ComposerPanel
          key={composer.into ? `into:${composer.into.label}` : "new"}
          into={composer.into}
          near={composer.near}
          onDrafted={(draft, intent) => {
            upsert(draft, intent);
            setFocus(null);
            setReveal(draft.id);
            setNote(
              draft.model === "none"
                ? `Started ${draft.name}. Open it full size and drag elements in from Add element.`
                : `Drafted ${draft.name}. ${intent ? `Check it, then Add to ${intent.label}.` : "Drag its handle onto a card to link it."}`,
            );
            if (draft.model === "none") setPalette(true);
          }}
          onClose={() => setComposer(null)}
        />
      )}
      {palette && !composer && (
        <ElementPalette
          request={elementRequest}
          onRequest={setElementRequest}
          onStartDrag={(e, kind) => {
            e.preventDefault();
            setElementDrag({ kind, x: e.clientX, y: e.clientY });
          }}
          onPick={pickElement}
          onClose={() => setPalette(false)}
        />
      )}
      {elementDrag && <DragChip kind={elementDrag.kind} x={elementDrag.x} y={elementDrag.y} />}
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
      {linkMenu && (
        <LinkMenu
          source={linkMenu.source}
          target={linkMenu.target}
          at={linkMenu.at}
          onChoose={(choice) => void link(linkMenu.source, linkMenu.target, choice)}
          onClose={() => setLinkMenu(null)}
        />
      )}
      {note && (
        <p
          role="status"
          className="absolute bottom-[136px] left-4 max-w-[420px] rounded-lg border border-white/15 bg-neutral-950/95 px-3 py-2 text-xs text-white/80 shadow-xl"
        >
          {note}
          <button
            type="button"
            onClick={() => setNote(null)}
            aria-label="Dismiss"
            className="ml-2 text-white/40 hover:text-white"
          >
            ×
          </button>
        </p>
      )}
    </div>
  );
}
