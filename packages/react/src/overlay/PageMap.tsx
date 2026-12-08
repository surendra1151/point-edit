import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, EyeOff, ListTree, PanelLeftClose, Search } from "lucide-react";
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
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  const nodes = usePageMap(view);
  const visible = useMemo(() => filterTree(nodes, query), [nodes, query]);
  const selectedPath = useMemo(() => (selected ? findPath(nodes, selected) : []), [nodes, selected]);
  const selectedKey = selectedPath[selectedPath.length - 1];
  const selectedRow = useRef<HTMLDivElement | null>(null);

  const changeView = (next: MapView) => {
    setView(next);
    setToggled(new Map());
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Storage can be blocked; the choice just won't persist.
    }
  };

  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: "nearest" });
  }, [selectedKey]);

  const isOpen = (node: MapNode, depth: number) =>
    query.trim() !== "" || (toggled.get(node.key) ?? (depth < 2 || selectedPath.includes(node.key)));

  const toggle = (node: MapNode, depth: number) =>
    setToggled((prev) => new Map(prev).set(node.key, !isOpen(node, depth)));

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

  const renderRow = (node: MapNode, depth: number): React.ReactNode => {
    const open = isOpen(node, depth);
    const active = node.key === selectedKey;
    const count = node.elements.length;
    const activeIndex = active && selected ? node.elements.indexOf(selected) : -1;
    return (
      <li key={node.key} role="treeitem" aria-expanded={node.children.length ? open : undefined} aria-selected={active}>
        <div
          ref={active ? selectedRow : undefined}
          className={`group flex items-center gap-1 rounded-md pr-1.5 text-xs ${active ? "bg-amber-400/15 text-amber-200" : "text-white/75 hover:bg-white/5"} ${node.hidden ? "opacity-45" : ""}`}
          style={{ paddingLeft: 4 + depth * 12 }}
          onPointerEnter={() => onHover(node)}
          onPointerLeave={() => onHover(null)}
        >
          {node.children.length > 0 ? (
            <button
              type="button"
              onClick={() => toggle(node, depth)}
              aria-label={open ? "Collapse" : "Expand"}
              className="rounded p-0.5 text-white/40 hover:text-white"
            >
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          ) : (
            <span className="w-[16px]" />
          )}
          <button
            type="button"
            onClick={() => onPick(node)}
            title={node.source ? `${node.source.file}:${node.source.line}` : undefined}
            className={`flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left ${view === "components" ? "font-mono" : ""}`}
          >
            <span className="truncate">{node.label}</span>
            {node.detail && <span className="truncate text-white/35">{node.detail}</span>}
          </button>
          {node.hidden && <EyeOff size={11} className="shrink-0 text-white/40" aria-label="Hidden" />}
          {count > 1 && <span className="shrink-0 font-mono text-[10px] text-white/45">×{count}</span>}
        </div>
        {active && count > 1 && (
          <div className="flex flex-wrap gap-1 py-1" style={{ paddingLeft: 24 + depth * 12 }}>
            {node.elements.map((el, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onPick(node, i)}
                onPointerEnter={() => onHover({ ...node, elements: [el] })}
                onPointerLeave={() => onHover(null)}
                aria-label={`Instance ${i + 1} of ${count}`}
                className={`min-w-[22px] rounded px-1 py-0.5 font-mono text-[10px] ${i === activeIndex ? "bg-amber-400 text-black" : "bg-white/5 text-white/60 hover:bg-white/10"}`}
              >
                {i + 1}
              </button>
            ))}
          </div>
        )}
        {open && node.children.length > 0 && (
          <ul role="group">{node.children.map((child) => renderRow(child, depth + 1))}</ul>
        )}
      </li>
    );
  };

  return (
    <aside
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      aria-label="Page map"
      className="fixed left-4 top-4 bottom-32 flex w-[272px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-white/15 bg-neutral-950/95 text-white shadow-2xl backdrop-blur"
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

      <div className="flex-1 overflow-y-auto px-1.5 pb-2">
        {visible.length === 0 ? (
          <p className="px-2 py-4 text-xs text-white/50">
            {query
              ? "Nothing matches."
              : view === "components"
                ? "No tagged components found. Is @point-edit/vite-plugin installed?"
                : "No recognisable UI elements found."}
          </p>
        ) : (
          <ul role="tree" aria-label={view === "ui" ? "UI elements" : "Components"}>
            {visible.map((node) => renderRow(node, 0))}
          </ul>
        )}
      </div>
      <p className="border-t border-white/10 px-3 py-2 text-[11px] text-white/40">
        {view === "ui" ? "Grouped by what you see on the page" : "Grouped by your React components"}
      </p>
    </aside>
  );
}
