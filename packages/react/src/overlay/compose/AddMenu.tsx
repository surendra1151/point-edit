import { useEffect, useMemo, useRef, useState } from "react";
import { Component, Copy, Search, Sparkles } from "lucide-react";
import { can } from "../../config";
import { onEscape } from "../../inspect/events";
import { BLOCK_PALETTE, LAYOUT_PALETTE, PALETTE } from "./elements";
import { ICONS, itemLabel, type PaletteComponent, type PaletteItem } from "./Palette";

/**
 * Everything that can be added, in one list to type in. The same one for a
 * "+" on the page and for "@".
 */

const ALSO: Record<string, string> = {
  text: "paragraph words", heading: "title", link: "url", input: "form textbox", image: "picture photo", badge: "tag label chip", divider: "line",
  box: "container card div", row: "horizontal columns", column: "vertical stack", grid: "tiles", section: "container",
  card: "panel box", accordion: "faq questions collapse", tabs: "sections", modal: "dialog popup window", tooltip: "hint hover",
};

/** Those whose name starts with it first, then those that have it anywhere. */
export function addable(items: PaletteItem[], query: string): PaletteItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const rank = (item: PaletteItem) => {
    const name = itemLabel(item).toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    return "kind" in item && ALSO[item.kind]?.split(" ").some((w) => w.startsWith(q)) ? 2 : 3;
  };
  return items.map((item) => ({ item, at: rank(item) })).filter((r) => r.at < 3).sort((a, b) => a.at - b.at).map((r) => r.item);
}

type Props = {
  at: { x: number; y: number };
  /** Where it goes, such as "after the button “Save”". */
  where: string;
  components: PaletteComponent[];
  onPick: (item: PaletteItem) => void;
  /** The AI writes what was typed. */
  onAsk?: (request: string) => void;
  onClose: () => void;
  /** For a new element: its name, what it says under the field, and one that's there to start from. */
  title?: string;
  like?: { label: string; onPick: () => void };
};

const WIDTH = 268;
const HEIGHT = 330;

export function AddMenu({ at, where, components, onPick, onAsk, onClose, title, like }: Props) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const all = useMemo<PaletteItem[]>(() => [...[...PALETTE, ...BLOCK_PALETTE].map(({ kind }) => ({ kind })), ...(title ? [] : LAYOUT_PALETTE.map(({ kind }) => ({ kind }))), ...components], [components, title]);
  const found = addable(all, query);
  const first = like && !query.trim() ? 1 : 0;
  const asks = Boolean(onAsk && query.trim() && can("canvas"));
  const rows = first + found.length + (asks ? 1 : 0);
  useEffect(() => setActive(0), [query]);
  useEffect(() => onEscape(onClose), [onClose]);
  useEffect(() => {
    // A press anywhere else closes it.
    const away = (e: Event) => box.current && !e.composedPath().includes(box.current) && onClose();
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [onClose]);
  useEffect(() => void box.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" }), [active]);
  const go = (i: number) => (i < first ? like!.onPick() : i - first < found.length ? onPick(found[i - first]) : asks && onAsk!(query.trim()));
  const row = (i: number) =>
    ({
      role: "option",
      id: `pe-add-${i}`,
      "data-row": i,
      "aria-selected": i === active,
      onMouseEnter: () => setActive(i),
      // Not click: the field keeps the focus.
      onMouseDown: (e: React.MouseEvent) => {
        e.preventDefault();
        go(i);
      },
      className: `flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 ${i === active ? "bg-white/15" : ""}`,
    }) as const;
  return (
    <div
      ref={box}
      role="dialog"
      aria-label={title ?? "Add"}
      className="fixed flex flex-col rounded-2xl pe-panel p-2 text-xs text-white"
      style={{
        width: WIDTH,
        maxHeight: HEIGHT,
        zIndex: 5,
        left: Math.max(8, Math.min(at.x, window.innerWidth - WIDTH - 8)),
        top: Math.max(8, Math.min(at.y, window.innerHeight - HEIGHT - 8)),
      }}
    >
      <label className="flex items-center gap-1.5 rounded-lg pe-field px-2 py-1.5">
        <Search size={13} className="shrink-0 text-white/55" />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="pe-add-list"
          aria-activedescendant={rows ? `pe-add-${active}` : undefined}
          aria-label="What to add"
          value={query}
          onChange={(e) => setQuery(e.target.value.replace(/^@/, ""))}
          onKeyDown={(e) => {
            const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (by && rows) setActive((i) => (i + by + rows) % rows);
            else if (e.key === "Enter") go(active);
            else return;
            e.preventDefault();
          }}
          placeholder={onAsk ? "Button, image… or describe it" : "Button, image…"}
          className="w-full min-w-0 bg-transparent outline-none placeholder:text-white/45"
        />
      </label>
      <p className="shrink-0 truncate px-2 pb-1 pt-1.5 text-[11px] text-white/55">{title ? where : `Goes ${where}`}</p>
      <ul id="pe-add-list" role="listbox" aria-label="What can be added" className="min-h-0 flex-1 overflow-y-auto [scrollbar-color:#ffffff40_transparent]">
        {first > 0 && (
          <li {...row(0)}>
            <Copy size={14} className="shrink-0 text-white/75" />
            <span className="min-w-0 flex-1 truncate">Like {like!.label}</span>
          </li>
        )}
        {found.map((item, i) => {
          const Icon = "kind" in item ? ICONS[item.kind] : Component;
          return (
            <li key={"kind" in item ? item.kind : item.key} {...row(first + i)}>
              <Icon size={14} className="shrink-0 text-white/75" />
              <span className="min-w-0 flex-1 truncate">{itemLabel(item)}</span>
              {!("kind" in item) && <span className="text-[10px] text-white/45">{item.draft ? "draft" : "component"}</span>}
            </li>
          );
        })}
        {asks && (
          <li {...row(first + found.length)}>
            <Sparkles size={14} className="shrink-0 text-white/75" />
            <span className="min-w-0 flex-1 truncate">Ask AI for “{query.trim()}”</span>
          </li>
        )}
        {!rows && <li className="px-2 py-1.5 text-white/55">Nothing like that to add.</li>}
      </ul>
    </div>
  );
}
