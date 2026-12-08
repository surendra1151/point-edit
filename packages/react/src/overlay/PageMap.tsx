import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { ListTree, PanelLeftClose, Search } from "lucide-react";
import { POINT_EDIT } from "../config";
import { buildPageMap, filterTree, findPath, type MapNode, type MapView } from "../inspect/pageMap";

type Props = {
  selected: Element | null;
  /** Elements of the row under the pointer, or null when it leaves. */
  onHover: (node: MapNode | null) => void;
  /** A row was chosen; `index` picks one instance of a repeated row. */
  onPick: (node: MapNode, index?: number) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /** Search text; lifted so the command bar's `/find` can set it. */
  query: string;
  onQueryChange: (query: string) => void;
};

// Cards with live thumbnails; their code loads with the first page map.
const Gallery = lazy(() => import("./Gallery"));

const VIEW_KEY = "pe:map-view";
const REBUILD_DELAY = 400;

const readView = (): MapView => {
  try {
    return localStorage.getItem(VIEW_KEY) === "components" ? "components" : "ui";
  } catch {
    return "ui";
  }
};

/** Rebuilds the map now and whenever the page's DOM changes (debounced). */
function usePageMap(view: MapView): MapNode[] {
  const [nodes, setNodes] = useState<MapNode[]>(() => buildPageMap(view));

  useEffect(() => {
    setNodes(buildPageMap(view));
    let timer = 0;
    // The overlay lives in a shadow root, so its own updates never reach this observer.
    const observer = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setNodes(buildPageMap(view)), REBUILD_DELAY);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [view]);

  return nodes;
}

export default function PageMap({ selected, onHover, onPick, collapsed, onCollapsedChange, query, onQueryChange }: Props) {
  const [view, setView] = useState<MapView>(readView);
  const nodes = usePageMap(view);
  const visible = useMemo(() => filterTree(nodes, query), [nodes, query]);
  const selectedPath = useMemo(() => (selected ? findPath(nodes, selected) : []), [nodes, selected]);

  const changeView = (next: MapView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Storage can be blocked; the choice just won't persist.
    }
  };

  if (collapsed) {
    return (
      <button
        type="button"
        {...{ [POINT_EDIT.overlayAttr]: "" }}
        onClick={() => onCollapsedChange(false)}
        className="fixed left-4 top-4 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-neutral-950/95 px-2.5 py-1.5 text-xs font-semibold text-white shadow-2xl"
        style={{ zIndex: POINT_EDIT.zIndex + 1 }}
        aria-label="Open page map"
      >
        <ListTree size={14} className="text-amber-300" /> Page map
      </button>
    );
  }

  return (
    <aside
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      aria-label="Page map"
      className="fixed left-4 top-4 bottom-32 flex w-[304px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-white/15 bg-neutral-950/95 text-white shadow-2xl backdrop-blur"
      style={{ zIndex: POINT_EDIT.zIndex + 1 }}
    >
      <header className="flex items-center justify-between px-3 pt-3">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold">
          <ListTree size={15} className="text-amber-300" /> Page map
        </h2>
        <button
          type="button"
          onClick={() => onCollapsedChange(true)}
          aria-label="Collapse page map"
          className="rounded p-1 text-white/50 hover:bg-white/10 hover:text-white"
        >
          <PanelLeftClose size={15} />
        </button>
      </header>

      <div className="space-y-2 px-3 py-2">
        <label className="flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1">
          <Search size={13} className="text-white/40" />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Find a part…"
            aria-label="Find a part of the page"
            className="w-full bg-transparent text-xs text-white outline-none placeholder:text-white/35"
          />
        </label>
        <div role="tablist" aria-label="Group by" className="flex rounded-md bg-white/5 p-0.5 text-[11px]">
          {(
            [
              ["ui", "UI elements"],
              ["components", "Components"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={view === value}
              onClick={() => changeView(value)}
              className={`flex-1 rounded px-2 py-1 ${view === value ? "bg-white/15 font-semibold text-white" : "text-white/55 hover:text-white"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 pb-2">
        {visible.length === 0 ? (
          <p className="px-2 py-4 text-xs text-white/50">
            {query
              ? "Nothing matches."
              : view === "components"
                ? "No tagged components found. Is @point-edit/vite-plugin installed?"
                : "No recognisable UI elements found."}
          </p>
        ) : (
          <Suspense fallback={<p className="px-2 py-4 text-xs text-white/50">Loading cards…</p>}>
            <Gallery
              nodes={visible}
              view={view}
              query={query}
              selected={selected}
              selectedPath={selectedPath}
              onHover={onHover}
              onPick={onPick}
            />
          </Suspense>
        )}
      </div>
      <p className="border-t border-white/10 px-3 py-2 text-[11px] text-white/40">
        {view === "ui" ? "Grouped by what you see on the page" : "Grouped by your React components"}
      </p>
    </aside>
  );
}
