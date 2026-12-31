import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Equal, Plus, Search } from "lucide-react";
import type { DesignChange, DesignComponent, DesignRequest, DesignStyle, DesignSystem, StyleKind } from "@point-edit/core";
import { can, runtimeConfig } from "../../config";
import { CARD_W, THUMB_H } from "../../inspect/board";
import type { CodeJob } from "../CodeChangeCard";
import { PanelTitle } from "../compose/LeftPanel";
import DraftPreview from "../compose/DraftPreview";
import { Thumbnail } from "../Thumbnail";
import { Details } from "./Details";
import { design, isStyle, keyOf, label, likeLabel, SECTIONS, size, times, writtenAs, type Item } from "./items";
import { Similar, groupsOf } from "./Similar";
import { NewStyle } from "./StyleForms";
import { INERT } from "../inert";

/**
 * The design system, read from the code: every component of the project and
 * every colour, size and corner it uses, how often and where. Values that are
 * nearly the same are put together, to keep one of them.
 */

type Show = "all" | "close";

type Props = {
  /** Components on the page now, by `file#Name`. */
  onPage: Map<string, { label: string; el: Element }>;
  version: number;
  background: string;
  onShow: (el: Element) => void;
  /** Shows a planned change: its files and diff, before anything is written. */
  onReview: (job: CodeJob) => void;
  onNewComponent?: () => void;
  /** Where what's opened shows, over everything. */
  over: Element | null | undefined;
  onFold: () => void;
  /** Says what an action did, or why it didn't. */
  say: (message: string) => void;
};

/** The new list, with what didn't change kept as it was, so only cards that did are drawn again: there can be thousands. */
function keepSame<T extends Item>(before: T[], after: T[]): T[] {
  const old = new Map(before.map((i) => [keyOf(i), i]));
  return after.map((i) => {
    const was = old.get(keyOf(i));
    return was && JSON.stringify(was) === JSON.stringify(i) ? was : i;
  });
}

export default function DesignView({ onPage, version, background, onShow, onReview, onNewComponent, over, onFold, say }: Props) {
  const [query, setQuery] = useState("");
  const [system, setSystem] = useState<DesignSystem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Show>("all");
  const [open, setOpen] = useState<string | null>(null);
  // Only the newest answer counts.
  const latest = useRef(0);

  const ask = useCallback(async (body: DesignRequest) => {
    const turn = ++latest.current;
    const r = await design(body);
    if (turn === latest.current) {
      if (r.ok && "system" in r) {
        const { components, styles } = r.system;
        setSystem((now) => (now ? { components: keepSame(now.components, components), styles: keepSame(now.styles, styles) } : r.system));
      }
      setError(r.ok ? null : r.error);
    }
    return r;
  }, []);

  // Read again after a change was written, and on coming back from an editor or a `git pull`.
  useEffect(() => {
    const again = () => void ask({ action: "read" });
    again();
    window.addEventListener("focus", again);
    window.addEventListener("pe:written", again);
    return () => {
      latest.current++;
      window.removeEventListener("focus", again);
      window.removeEventListener("pe:written", again);
    };
  }, [ask]);

  const openItem = useCallback((item: Item) => setOpen(keyOf(item)), []);

  const [adding, setAdding] = useState<StyleKind | null>(null);
  /** Plans a change and hands it to the review card. Stays open with the reason when it can't be done. */
  const change = async (body: DesignChange): Promise<string | null> => {
    const r = await design({ action: "plan", change: body });
    if (!r.ok) return r.error;
    if (!("planId" in r)) return "Unexpected answer from the dev server.";
    setOpen(null);
    setAdding(null);
    onReview({ file: r.files[0].file, endpoint: runtimeConfig().designEndpoint, run: () => Promise.resolve(r) });
    return null;
  };

  const all = useMemo<Item[]>(() => (system ? [...system.components, ...system.styles] : []), [system]);
  const opened = all.find((i) => keyOf(i) === open);
  const q = query.trim().toLowerCase();
  const matches = (item: Item) =>
    (show === "all" || (isStyle(item) && Boolean(item.like))) &&
    (!q || item.name.toLowerCase().includes(q) || (isStyle(item) ? writtenAs(item).includes(q) || item.value.toLowerCase().includes(q) : item.file.toLowerCase().includes(q)));

  const components = system?.components.filter(matches) ?? [];
  const counts = {
    all: all.length,
    close: all.filter((i) => isStyle(i) && i.like).length,
  };
  const nothing = system && !components.length && !system.styles.some(matches);

  return (
    <section
      aria-label="Design system"
      className="min-h-0 flex-1 overflow-y-auto [scrollbar-color:#ffffff40_transparent] [scrollbar-width:thin] overscroll-contain p-3"
    >
      <PanelTitle title="Styles" close="Close styles" onClose={onFold} />
      <label className="mt-2 flex items-center gap-1.5 rounded-lg pe-field px-2 py-1.5">
        <Search size={12} className="shrink-0 text-white/55" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a color, size, component…" aria-label="Find a style" className="w-full min-w-0 bg-transparent outline-none placeholder:text-white/45" />
      </label>
      <div className="mt-2">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
          {(
            [
              ["all", "Everything"],
              ["close", "Nearly the same"],
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              aria-pressed={show === value}
              onClick={() => setShow(value)}
              className={`rounded-full border px-2 py-0.5 text-[11px] ${show === value ? "border-white bg-white/15 text-white" : "border-white/15 text-white/65 hover:text-white"}`}
            >
              {text} <span className="text-white/55">{counts[value]}</span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-white/50">Everything your app uses, read from your code.</p>
      </div>
      {error && (
        <p role="alert" className="mt-3 break-words rounded-md bg-red-950 px-3 py-2 text-red-100">
          {error}
        </p>
      )}
      {!system && !error && <p className="mt-6 text-white/50">Reading your code…</p>}
      {nothing && (
        <p className="mt-6 text-white/60">
          {q ? `Nothing matches “${query.trim()}”.` : "No values look like they should be another one."}
        </p>
      )}

      {SECTIONS.map(([kind, title]) => {
        const list = (system?.styles ?? []).filter((s) => s.kind === kind && matches(s)).sort(ORDER[kind] ?? bySize);
        // Even an empty group can get its first value.
        if (!list.length && (!system || q || show !== "all")) return null;
        return (
          <Section key={kind} title={title} count={list.length} add={`New ${NEW[kind]}`} onAdd={can("design") ? () => setAdding(kind) : undefined}>
            {can("design") && <Similar groups={groupsOf(system!.styles, kind).filter((g) => g.some(matches))} all={show === "close"} onChange={change} onOpen={openItem} say={say} />}
            <div className="flex flex-wrap gap-2">
              {list.map((s) => (
                <Card key={keyOf(s)} item={s} name={label(s)} onOpen={openItem} width={kind === "font" ? "100%" : "calc(50% - 4px)"}
                  detail={kind === "color" || kind === "font" || kind === "weight" ? times(s.count) : `${size(s)} · ${times(s.count).toLowerCase()}`}
                />
              ))}
            </div>
          </Section>
        );
      })}
      {components.length > 0 && (
        <Section title="Components" count={components.length} add="New component" onAdd={can("canvas") ? onNewComponent : undefined}>
          <div className="space-y-2">
            {components.map((c) => (
              <Card key={keyOf(c)} item={c} name={c.name} onOpen={openItem} width="100%"
                detail={`${times(c.count)} · ${c.file}`}
                el={onPage.get(`${c.file}#${c.name}`)?.el}
                version={version}
                background={background}
              />
            ))}
          </div>
        </Section>
      )}

      {/* Next to the canvas, not in it, so the inspector and the command bar don't cover it. */}
      {(opened || adding) &&
        over &&
        createPortal(
          opened ? (
            <Details
              key={keyOf(opened)}
              item={opened}
              styles={system!.styles}
              el={isStyle(opened) ? undefined : onPage.get(`${opened.file}#${opened.name}`)?.el}
              onChange={change}
              onShow={onShow}
              onClose={() => setOpen(null)}
            />
          ) : (
            <NewStyle kind={adding!} onChange={change} onClose={() => setAdding(null)} />
          ),
          over,
        )}
    </section>
  );
}

const byUse = (a: DesignStyle, b: DesignStyle) => b.count - a.count || a.name.localeCompare(b.name);
const bySize = (a: DesignStyle, b: DesignStyle) => (a.px ?? Infinity) - (b.px ?? Infinity) || byUse(a, b);
const ORDER: Partial<Record<StyleKind, typeof byUse>> = { color: byUse, font: byUse, weight: (a, b) => Number(a.value) - Number(b.value) };

const NEW: Record<StyleKind, string> = { color: "color", text: "text size", weight: "font weight", font: "font", spacing: "spacing", radius: "corner" };

type SectionProps = { title: string; count: number; add: string; onAdd?: () => void; children: ReactNode };

function Section({ title, count, add, onAdd, children }: SectionProps) {
  return (
    <section aria-label={title} className="mt-5">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex-1 font-semibold">
          {title} <span className="font-normal text-white/55">{count}</span>
        </h3>
        {onAdd && (
          <button type="button" onClick={onAdd} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[11px] font-semibold hover:bg-white/15">
            <Plus size={12} /> {add}
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

type CardProps = {
  item: Item;
  name: string;
  detail: string;
  width: string;
  onOpen: (item: Item) => void;
  /** For a component: what it looks like on the page now, and what to draw it on. */
  el?: Element;
  version?: number;
  background?: string;
};

const Card = memo(function Card({ item, name, detail, width, onOpen, el, version = 0, background = "" }: CardProps) {
  const like = isStyle(item) ? likeLabel(item) : undefined;
  return (
    <article
      aria-label={name}
      style={{ width }}
      className={`flex flex-col overflow-hidden rounded-lg border bg-neutral-950 ${like ? "border-white/40" : "border-white/15"}`}
    >
      {/* The name below does the same for the keyboard. */}
      <div onClick={() => onOpen(item)} className="cursor-pointer">
        {isStyle(item) ? <Sample style={item} /> : <ComponentPicture component={item} el={el} version={version} background={background} />}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2">
        <button type="button" onClick={() => onOpen(item)} title="See where it's used" className="truncate text-left font-mono text-[11px] font-semibold hover:underline">
          {name}
        </button>
        <p className="truncate text-[11px] text-white/50" title={detail}>
          {detail}
        </p>
        {like && (
          <p className="flex items-center gap-1 text-[11px] text-white/75">
            <Equal size={11} className="shrink-0" /> Nearly {like}
          </p>
        )}
      </div>
    </article>
  );
});

/** A copy from the page when it's there, else the component rendered on its own. */
function ComponentPicture({ component: c, el, version, background }: { component: DesignComponent; el?: Element; version: number; background: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = box.current;
    if (!node || seen) return;
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && setSeen(true), { rootMargin: "200px" });
    io.observe(node);
    return () => io.disconnect();
  }, [seen]);
  if (el) return <Thumbnail el={el} version={version} background={background} />;
  return (
    <div ref={box} className="relative grid place-items-center overflow-hidden" style={{ background: c.previewUrl ? background : undefined, height: THUMB_H }}>
      {c.previewUrl ? (
        seen && (
          <div aria-hidden="true" {...INERT}>
            <DraftPreview
              draft={{ id: keyOf(c), previewUrl: c.previewUrl, css: null }}
              exported={c.exported}
              width={CARD_W}
              maxHeight={THUMB_H}
              background={background}
            />
          </div>
        )
      ) : (
        <p className="px-4 text-center text-[11px] text-white/50">
          {c.required.length && c.required[0] !== "props"
            ? `Needs ${c.required.join(", ")} to show. Open a page that uses it.`
            : "Can't be shown on its own. Open a page that uses it."}
        </p>
      )}
    </div>
  );
}

function Sample({ style: s }: { style: DesignStyle }) {
  if (s.kind === "color") {
    // Squares behind it, so a see-through color looks see-through.
    return (
      <div className="h-16 bg-[repeating-conic-gradient(#555_0_25%,#333_0_50%)] bg-[length:12px_12px]">
        <div data-swatch className="h-full" style={{ background: s.value }} />
      </div>
    );
  }
  const page = getComputedStyle(document.body).fontFamily;
  return (
    <div className="flex h-16 items-center justify-center overflow-hidden bg-neutral-900 text-white">
      {s.kind === "spacing" ? (
        <div className="h-4 max-w-[80%] rounded-sm bg-white" style={{ width: s.value }} />
      ) : s.kind === "radius" ? (
        <div className="h-10 w-16 border-2 border-white bg-white/20" style={{ borderRadius: s.value }} />
      ) : (
        <span
          className="whitespace-nowrap leading-none"
          style={{
            fontFamily: s.kind === "font" ? s.value : page,
            fontSize: s.kind === "text" ? s.value : 20,
            fontWeight: s.kind === "weight" ? Number(s.value) : undefined,
          }}
        >
          {s.kind === "font" ? "The quick brown fox" : "Ag"}
        </span>
      )}
    </div>
  );
}
