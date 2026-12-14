import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BadgeCheck, Check, TriangleAlert } from "lucide-react";
import type {
  DesignComponent,
  DesignKind,
  DesignRequest,
  DesignResponse,
  DesignStyle,
  DesignSystem,
  DesignUse,
  StyleKind,
} from "@point-edit/core";
import { runtimeConfig } from "../../config";
import { openInEditor } from "../../inspect/openSource";
import { CARD_W, THUMB_H } from "../../inspect/board";
import { Dialog, dialogButton } from "../compose/Dialog";
import DraftPreview from "../compose/DraftPreview";
import { Thumbnail } from "../Thumbnail";

/**
 * The design system, read from the code: every component of the project and
 * every colour, size and corner it uses, how often and where. Approving one
 * makes it the team's standard; values that are nearly the same as another
 * are pointed out.
 */

async function design(body: DesignRequest): Promise<DesignResponse> {
  try {
    const res = await fetch(runtimeConfig().designEndpoint!, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return ((await res.json().catch(() => null)) as DesignResponse | null) ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

type Item = DesignComponent | DesignStyle;
const isStyle = (item: Item): item is DesignStyle => "kind" in item;
const kindOf = (item: Item): DesignKind => (isStyle(item) ? item.kind : "component");
const keyOf = (item: Item) => (isStyle(item) ? `${item.kind}:${item.name}` : `component:${item.file}#${item.name}`);

const SECTIONS: [StyleKind, string][] = [
  ["color", "Colors"],
  ["text", "Text sizes"],
  ["weight", "Font weights"],
  ["font", "Fonts"],
  ["spacing", "Spacing"],
  ["radius", "Corners"],
];
const SAMPLE: Record<StyleKind, string> = { color: "bg", text: "text", weight: "font", font: "font", spacing: "p", radius: "rounded" };

/** The class to write for it, or the value when it isn't one. */
function writtenAs(s: DesignStyle): string {
  if (s.kind === "radius" && s.name === "default") return "rounded";
  if (s.from === "code" && !s.name.startsWith("[")) return s.name;
  return `${SAMPLE[s.kind]}-${s.name}`;
}

const label = (s: DesignStyle) => (s.kind === "color" ? s.name : writtenAs(s));
const likeLabel = (s: DesignStyle) => (s.like && s.kind !== "color" ? writtenAs({ ...s, name: s.like }) : s.like);
const times = (n: number) => (n === 0 ? "Not used" : n === 1 ? "Used once" : `Used ${n} times`);
const size = (s: DesignStyle) => (s.name === "full" ? "fully round" : s.px !== undefined ? `${s.px}px` : s.value);

type Show = "all" | "approved" | "close";

type Props = {
  query: string;
  /** Components on the page now, by `file#Name`. */
  onPage: Map<string, { label: string; el: Element }>;
  version: number;
  background: string;
  /** Room for the toolbar above and the inspector on the right. */
  top: number;
  right: number;
  onShow: (el: Element) => void;
};

export default function DesignView({ query, onPage, version, background, top, right, onShow }: Props) {
  const [system, setSystem] = useState<DesignSystem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Show>("all");
  const [open, setOpen] = useState<string | null>(null);
  const box = useRef<HTMLElement | null>(null);
  // Only the newest answer counts.
  const latest = useRef(0);

  const ask = useCallback(async (body: DesignRequest) => {
    const turn = ++latest.current;
    const r = await design(body);
    if (turn !== latest.current) return;
    if (r.ok) setSystem(r.system);
    setError(r.ok ? null : r.error);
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

  const approve = (item: Item) =>
    void ask({
      action: "approve",
      kind: kindOf(item),
      name: item.name,
      file: isStyle(item) ? undefined : item.file,
      approved: !item.approved || item.approved.changed,
    });

  const all = useMemo<Item[]>(() => (system ? [...system.components, ...system.styles] : []), [system]);
  const opened = all.find((i) => keyOf(i) === open);
  const q = query.trim().toLowerCase();
  const matches = (item: Item) =>
    (show === "all" || (show === "approved" ? Boolean(item.approved) : isStyle(item) && Boolean(item.like))) &&
    (!q || item.name.toLowerCase().includes(q) || (isStyle(item) ? writtenAs(item).includes(q) || item.value.toLowerCase().includes(q) : item.file.toLowerCase().includes(q)));

  const components = system?.components.filter(matches) ?? [];
  const counts = {
    all: all.length,
    approved: all.filter((i) => i.approved).length,
    close: all.filter((i) => isStyle(i) && i.like).length,
  };
  const nothing = system && !components.length && !system.styles.some(matches);

  return (
    <section
      ref={box}
      aria-label="Design system"
      className="absolute inset-y-0 left-0 overflow-auto overscroll-contain bg-[#18181b] px-6 text-xs text-white"
      style={{ right, paddingTop: top, paddingBottom: 150 }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="flex gap-1">
          {(
            [
              ["all", "Everything"],
              ["approved", "Approved"],
              ["close", "Nearly the same"],
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              aria-pressed={show === value}
              onClick={() => setShow(value)}
              className={`rounded-full border px-2.5 py-1 ${show === value ? "border-amber-300 bg-amber-300/15 text-amber-100" : "border-white/15 text-white/65 hover:text-white"}`}
            >
              {text} <span className="text-white/45">{counts[value]}</span>
            </button>
          ))}
        </div>
        <p className="text-white/50">
          Read from your code. Approvals are saved in <code>.point-edit/design</code>; commit them to share them with your team.
        </p>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-md bg-red-950 px-3 py-2 text-red-100">
          {error}
        </p>
      )}
      {!system && !error && <p className="mt-6 text-white/50">Reading your code…</p>}
      {nothing && (
        <p className="mt-6 text-white/60">
          {q ? `Nothing matches “${query.trim()}”.` : show === "approved" ? "Nothing is approved yet. Approve the components and values your team should use." : "No values look like they should be another one."}
        </p>
      )}

      {components.length > 0 && (
        <Section title="Components" count={components.length}>
          <div className="flex flex-wrap gap-4">
            {components.map((c) => (
              <Card key={keyOf(c)} item={c} name={c.name} onOpen={() => setOpen(keyOf(c))} onApprove={() => approve(c)} width={CARD_W}
                detail={`${times(c.count)} · ${c.file}`}
              >
                <ComponentPicture component={c} el={onPage.get(`${c.file}#${c.name}`)?.el} version={version} background={background} />
              </Card>
            ))}
          </div>
        </Section>
      )}
      {SECTIONS.map(([kind, title]) => {
        const list = (system?.styles ?? []).filter((s) => s.kind === kind && matches(s)).sort(ORDER[kind] ?? bySize);
        if (!list.length) return null;
        return (
          <Section key={kind} title={title} count={list.length}>
            <div className="flex flex-wrap gap-3">
              {list.map((s) => (
                <Card key={keyOf(s)} item={s} name={label(s)} onOpen={() => setOpen(keyOf(s))} onApprove={() => approve(s)} width={kind === "font" ? 260 : 168}
                  detail={kind === "color" || kind === "font" || kind === "weight" ? times(s.count) : `${size(s)} · ${times(s.count).toLowerCase()}`}
                >
                  <Sample style={s} />
                </Card>
              ))}
            </div>
          </Section>
        );
      })}

      {/* Next to the canvas, not in it, so the inspector and the command bar don't cover it. */}
      {opened &&
        box.current?.parentElement &&
        createPortal(
          <Details
            item={opened}
            el={isStyle(opened) ? undefined : onPage.get(`${opened.file}#${opened.name}`)?.el}
            onApprove={() => approve(opened)}
            onShow={onShow}
            onClose={() => setOpen(null)}
          />,
          box.current.parentElement.parentElement ?? box.current.parentElement,
        )}
    </section>
  );
}

const byUse = (a: DesignStyle, b: DesignStyle) => b.count - a.count || a.name.localeCompare(b.name);
const bySize = (a: DesignStyle, b: DesignStyle) => (a.px ?? Infinity) - (b.px ?? Infinity) || byUse(a, b);
const ORDER: Partial<Record<StyleKind, typeof byUse>> = { color: byUse, font: byUse, weight: (a, b) => Number(a.value) - Number(b.value) };

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-7">
      <h2 className="mb-2.5 text-sm font-semibold">
        {title} <span className="font-normal text-white/45">{count}</span>
      </h2>
      {children}
    </section>
  );
}

type CardProps = {
  item: Item;
  name: string;
  detail: string;
  width: number;
  onOpen: () => void;
  onApprove: () => void;
  children: ReactNode;
};

function Card({ item, name, detail, width, onOpen, onApprove, children }: CardProps) {
  const { approved } = item;
  const like = isStyle(item) ? likeLabel(item) : undefined;
  return (
    <article
      aria-label={name}
      style={{ width }}
      className={`flex flex-col overflow-hidden rounded-lg border bg-neutral-950 ${approved && !approved.changed ? "border-emerald-500/60" : like ? "border-amber-400/60" : "border-white/15"}`}
    >
      {/* The name below does the same for the keyboard. */}
      <div onClick={onOpen} className="cursor-pointer">
        {children}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2">
        <button type="button" onClick={onOpen} title="See where it's used" className="truncate text-left font-mono text-[11px] font-semibold hover:underline">
          {name}
        </button>
        <p className="truncate text-[11px] text-white/50" title={detail}>
          {detail}
        </p>
        {like && (
          <p className="flex items-center gap-1 text-[11px] text-amber-200">
            <TriangleAlert size={11} className="shrink-0" /> Nearly {like}
          </p>
        )}
        <ApproveButton item={item} name={name} onApprove={onApprove} />
      </div>
    </article>
  );
}

function ApproveButton({ item: { approved }, name, onApprove }: { item: Item; name: string; onApprove: () => void }) {
  const current = approved && !approved.changed;
  return (
    <button
      type="button"
      aria-pressed={Boolean(current)}
      aria-label={current ? `${name} is approved. Take the approval back` : `Approve ${name}${approved ? " again" : ""}`}
      title={
        approved
          ? `${approved.changed ? "Changed since it was approved" : "Approved"}${approved.by ? ` by ${approved.by}` : ""} on ${approved.at}`
          : "Make this the one your team should use"
      }
      onClick={onApprove}
      className={`mt-auto inline-flex items-center gap-1 self-start rounded-md px-1.5 py-1 text-[11px] font-semibold ${current ? "bg-emerald-500/20 text-emerald-200" : approved ? "bg-amber-300/20 text-amber-100" : "bg-white/10 text-white/80 hover:bg-white/15"}`}
    >
      {current ? <BadgeCheck size={12} /> : <Check size={12} />}
      {current ? "Approved" : approved ? "Changed: approve again" : "Approve"}
    </button>
  );
}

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
          <div aria-hidden="true" {...{ inert: "" }}>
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
        <div className="h-4 max-w-[80%] rounded-sm bg-sky-400" style={{ width: s.value }} />
      ) : s.kind === "radius" ? (
        <div className="h-10 w-16 border-2 border-sky-400 bg-sky-400/20" style={{ borderRadius: s.value }} />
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

type DetailsProps = { item: Item; el?: Element; onApprove: () => void; onShow: (el: Element) => void; onClose: () => void };

function Details({ item, el, onApprove, onShow, onClose }: DetailsProps) {
  const [note, setNote] = useState<string | null>(null);
  const { approved } = item;
  const name = isStyle(item) ? label(item) : item.name;
  const go = async (use: DesignUse) => setNote(await openInEditor({ ...use, id: "", component: "" }));
  const from = { app: "Defined in your app's theme.", tailwind: "One of Tailwind's defaults.", code: "Written directly in the code, not in a theme." };
  return (
    <Dialog title={name} border="border-white/20" onClose={onClose}>
      <div id="pe-dialog-text" className="mt-2 space-y-1.5 text-white/75">
        {isStyle(item) ? (
          <p>
            <code className="break-all text-amber-100">{item.value}</code>
            {item.px !== undefined && item.name !== "full" && item.value !== `${item.px}px` ? ` (${item.px}px)` : ""}. {from[item.from]}
          </p>
        ) : (
          <button type="button" onClick={() => void go(item)} className="break-all text-left font-mono text-amber-100 hover:underline">
            {item.file}:{item.line}
          </button>
        )}
        {isStyle(item) && item.like && <p className="text-amber-200">Nearly the same as {likeLabel(item)}. It was probably meant to be that one.</p>}
        {approved && (
          <p>
            {approved.changed ? "It changed since it was approved" : "Approved"}
            {approved.by ? ` by ${approved.by}` : ""} on {approved.at}.
          </p>
        )}
        <p>{times(item.count)}{item.count ? ":" : "."}</p>
      </div>
      {item.uses.length > 0 && (
        <ul className="mt-1.5 max-h-60 overflow-auto rounded-md border border-white/15 bg-white/5 py-1">
          {item.uses.map((u, i) => (
            <li key={i}>
              <button type="button" onClick={() => void go(u)} title="Open in your editor" className="w-full truncate px-2 py-0.5 text-left font-mono text-[11px] text-white/80 hover:bg-white/10">
                {u.file}:{u.line}
              </button>
            </li>
          ))}
          {item.count > item.uses.length && <li className="px-2 py-0.5 text-white/50">and {item.count - item.uses.length} more</li>}
        </ul>
      )}
      {note && (
        <p role="alert" className="mt-2 text-amber-200">
          {note}
        </p>
      )}
      <div className="mt-4 flex items-center gap-2">
        <ApproveButton item={item} name={name} onApprove={onApprove} />
        <span className="flex-1" />
        {el && (
          <button type="button" onClick={() => onShow(el)} className={`${dialogButton} bg-white/10 hover:bg-white/15`}>
            Show on the canvas
          </button>
        )}
        <button type="button" data-first onClick={onClose} className={`${dialogButton} text-white/80 hover:bg-white/10`}>
          Close
        </button>
      </div>
    </Dialog>
  );
}
