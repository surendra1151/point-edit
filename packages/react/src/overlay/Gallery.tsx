import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, EyeOff } from "lucide-react";
import type { MapNode, MapView } from "../inspect/pageMap";
import { drawSnapshot, type SnapshotResult } from "../inspect/snapshot";

/**
 * The page map as a gallery: every component (or UI element) is a card that
 * shows its real UI, nested the way the page is built. Loaded on demand.
 */

type Props = {
  nodes: MapNode[];
  view: MapView;
  query: string;
  selected: Element | null;
  selectedPath: string[];
  onHover: (node: MapNode | null) => void;
  onPick: (node: MapNode, index?: number) => void;
};

const THUMB_HEIGHT = 120;
const REFRESH_MS = 700;

/** Bumps when the page's classes, styles or structure change, so visible thumbnails redraw (throttled). */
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
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "src", "value"] });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);
  return version;
}

/** The page's own background, so a thumbnail looks like it does in place. */
function pageBackground(): string {
  for (const el of [document.body, document.documentElement]) {
    const bg = getComputedStyle(el).backgroundColor;
    if (bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) return bg;
  }
  return "#fff";
}

function Thumbnail({ el, version, background }: { el: Element; version: number; background: string }) {
  const host = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<SnapshotResult>("ok");

  // Only cards scrolled into view draw their copy.
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "120px" });
    io.observe(node);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const node = host.current;
    if (!node || !visible) return;
    setResult(drawSnapshot(node, el, node.parentElement?.clientWidth ?? 240, THUMB_HEIGHT));
  }, [el, visible, version]);

  return (
    <div className="flex min-h-12 items-start justify-center overflow-hidden" style={{ background, maxHeight: THUMB_HEIGHT }}>
      <div ref={host} aria-hidden="true" {...{ inert: "" }} />
      {result !== "ok" && (
        <span className="self-center py-3 text-[11px] text-slate-500">{result === "hidden" ? "Not visible right now" : "Too large to preview"}</span>
      )}
    </div>
  );
}

export default function Gallery({ nodes, view, query, selected, selectedPath, onHover, onPick }: Props) {
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  const version = usePageVersion();
  const [background] = useState(pageBackground);
  const selectedKey = selectedPath[selectedPath.length - 1];
  const selectedCard = useRef<HTMLLIElement | null>(null);

  useEffect(() => setToggled(new Map()), [view]);
  useEffect(() => {
    selectedCard.current?.scrollIntoView({ block: "nearest" });
  }, [selectedKey]);

  const isOpen = (node: MapNode, depth: number) =>
    query.trim() !== "" || (toggled.get(node.key) ?? (depth < 1 || selectedPath.includes(node.key)));

  const card = (node: MapNode, depth: number): React.ReactNode => {
    const open = isOpen(node, depth);
    const active = node.key === selectedKey;
    const count = node.elements.length;
    const activeIndex = active && selected ? node.elements.indexOf(selected) : -1;
    const inside = node.children.length;
    return (
      <li
        key={node.key}
        ref={active ? selectedCard : undefined}
        role="treeitem"
        aria-expanded={inside ? open : undefined}
        aria-selected={active}
        className="space-y-1.5"
      >
        <div
          className={`overflow-hidden rounded-lg border ${active ? "border-amber-400 ring-1 ring-amber-400/60" : "border-white/10 hover:border-white/30"} ${node.hidden ? "opacity-50" : ""}`}
          onPointerEnter={() => onHover(node)}
          onPointerLeave={() => onHover(null)}
        >
          <button
            type="button"
            onClick={() => onPick(node)}
            title={node.source ? `${node.source.file}:${node.source.line}` : undefined}
            className="block w-full text-left"
          >
            {node.elements[0] && <Thumbnail el={node.elements[0]} version={version} background={background} />}
            <span className={`flex items-center gap-1.5 border-t border-white/10 px-2 py-1.5 text-xs ${active ? "bg-amber-400/15 text-amber-100" : "bg-white/5 text-white/80"}`}>
              <span className={`truncate font-medium ${view === "components" ? "font-mono" : ""}`}>{node.label}</span>
              {node.detail && <span className="truncate text-white/40">{node.detail}</span>}
              {node.hidden && <EyeOff size={11} className="shrink-0 text-white/40" aria-label="Hidden" />}
              {count > 1 && <span className="ml-auto shrink-0 font-mono text-[10px] text-white/50">×{count}</span>}
            </span>
          </button>
          {active && count > 1 && (
            <div className="flex flex-wrap gap-1 border-t border-white/10 px-2 py-1.5">
              {node.elements.map((el, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onPick(node, i)}
                  onPointerEnter={() => onHover({ ...node, elements: [el] })}
                  onPointerLeave={() => onHover(node)}
                  aria-label={`Instance ${i + 1} of ${count}`}
                  className={`min-w-[22px] rounded px-1 py-0.5 font-mono text-[10px] ${i === activeIndex ? "bg-amber-400 text-black" : "bg-white/5 text-white/60 hover:bg-white/10"}`}
                >
                  {i + 1}
                </button>
              ))}
            </div>
          )}
          {inside > 0 && (
            <button
              type="button"
              onClick={() => setToggled((prev) => new Map(prev).set(node.key, !open))}
              aria-label={`${open ? "Hide" : "Show"} the ${inside} part${inside === 1 ? "" : "s"} inside ${node.label}`}
              className="flex w-full items-center gap-1 border-t border-white/10 px-2 py-1 text-[11px] text-white/50 hover:bg-white/5 hover:text-white"
            >
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              {inside} inside
            </button>
          )}
        </div>
        {open && inside > 0 && (
          <ul role="group" className="ml-1.5 space-y-2 border-l border-white/10 pl-2">
            {node.children.map((child) => card(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <ul role="tree" aria-label={view === "ui" ? "UI elements" : "Components"} className="space-y-2">
      {nodes.map((node) => card(node, 0))}
    </ul>
  );
}
