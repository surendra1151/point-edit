import { titleOf } from "../inspect/title";
import { useEffect, useMemo, useState } from "react";
import { Section } from "./Section";
import { ArrowLeft, ChevronRight, History, X } from "lucide-react";
import { POINT_EDIT, can } from "../config";
import {
  componentChain,
  componentProps,
  fileName,
  nearestSource,
  type SourceLocation,
} from "../inspect/componentInfo";
import { contrastOf } from "../inspect/contrast";
import { later } from "./later";
import { MORPH_MS } from "../patch/apply";
import type { ChangeRecord } from "../patch/changes";
import type { ApplyActions } from "./ChangesPanel";
import { isCanvas } from "./describe";
import { canvasDetail } from "../inspect/canvas";
import { diagnose, type Fix } from "../inspect/diagnose";

const Diagnose = later(() => import("./Diagnose"));
// The code view loads only once something with source is selected.
const CodeTab = later(() => import("./CodeTab"), <p className="px-4 py-3 text-xs text-white/50">Loading code…</p>);
// The change lists load with the first change worth listing.
const ChangesPanel = later(() => import("./ChangesPanel"));
const ChangeItem = later(async () => ({ default: (await import("./ChangesPanel")).ChangeItem }));

/** "inspect" is Design on the canvas, where things can be changed. */
export type DockTab = "inspect" | "behavior" | "code" | "diagnose" | "changes" | "history";
/** "component": edits change the component's source, so every instance changes. "instance": just this one. */
export type Scope = "component" | "instance";

type Props = {
  /** Null when the dock is open just for Changes and History. */
  selected: Element | null;
  /** Every instance rendered from the same JSX line (just `selected` when it isn't repeated). */
  group: Element[];
  scope: Scope;
  onScope: (scope: Scope) => void;
  tab: DockTab;
  onTab: (tab: DockTab) => void;
  onSelect: (el: Element) => void;
  onClose: () => void;
  changes: ChangeRecord[];
  onUndo: (id: string) => void;
  onHoverElement: (el: Element | null) => void;
  onFix: (fix: Fix) => void;
  /** Opens the code editor on this element's source. */
  onEditCode: (source: SourceLocation) => void;
  busy: boolean;
  apply: ApplyActions;
  /** On the canvas: where the selected part's settings go. */
  settingsSlot?: (el: HTMLElement | null) => void;
  /** Where the canvas puts the button that maximizes this. */
  widenSlot: (el: HTMLElement | null) => void;
};

/** Placeholder for tabs whose engines land later in v0.1. */
function Upcoming({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-4 py-6 text-xs text-white/60">
      <p className="mb-1 text-sm font-semibold text-white/85">{title}</p>
      {children}
    </div>
  );
}

export default function Dock({
  selected,
  group,
  scope,
  onScope,
  tab,
  onTab,
  onSelect,
  onClose,
  changes,
  onUndo,
  onHoverElement,
  onFix,
  onEditCode,
  busy,
  apply,
  settingsSlot,
  widenSlot,
}: Props) {
  const listed = tab === "changes" || tab === "history";
  if (!selected || listed) return <ChangesOnly {...{ tab, onTab, onClose, changes, onUndo, apply, widenSlot }} back={selected ? () => onTab("inspect") : undefined} />;
  return <ElementDock {...{ selected, group, scope, onScope, tab, onTab, onSelect, onClose, changes, onHoverElement, onFix, onEditCode, busy, settingsSlot, widenSlot }} waits={changes.length > 0 || apply.state.stage !== "idle" || Boolean(apply.agent?.run ?? apply.onReview)} />;
}

function ElementDock({
  selected,
  group,
  scope,
  onScope,
  tab,
  onTab,
  onSelect,
  onClose,
  changes,
  onHoverElement,
  onFix,
  onEditCode,
  busy,
  settingsSlot,
  widenSlot,
  waits,
}: Omit<Props, "onUndo" | "apply"> & { /** There's something under Changes. */ waits: boolean; selected: Element }) {
  // A preview eases in and out, so measure once more when it has come to rest.
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled((n) => n + 1), MORPH_MS + 100);
    return () => window.clearTimeout(timer);
  }, [changes]);
  const info = useMemo(() => {
    const { source, own } = nearestSource(selected);
    const rect = selected.getBoundingClientRect();
    return {
      source,
      own,
      tag: selected.tagName.toLowerCase(),
      title: titleOf(selected, source?.component),
      size: `${Math.round(rect.width)} × ${Math.round(rect.height)}`,
      classes: (selected.getAttribute("class") ?? "").split(/\s+/).filter(Boolean),
      chain: componentChain(selected),
      // Only for elements with their own text; a wrapper's text belongs to its children.
      contrast: Array.from(selected.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
        ? contrastOf(selected)
        : null,
      props: source ? componentProps(selected, source.component) : null,
    };
    // Re-read after AI changes so classes and contrast reflect the page as it is now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, changes, settled]);

  // Re-run after changes too: a kept fix should drop off the list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const diagnosis = useMemo(() => diagnose(selected), [selected, changes, settled]);
  const problems = diagnosis.findings.filter((f) => f.severity !== "info").length;

  const kept = changes.filter((c) => c.status === "kept");
  const onCanvas = Boolean(settingsSlot);
  const tabs: [DockTab, string][] = [
    ["inspect", onCanvas ? "Design" : "Inspect"],
    ...(onCanvas ? [["behavior", "Behavior"] as [DockTab, string]] : []),
    ...(can("code:read") ? [["code", "Code"] as [DockTab, string]] : []),
    // Only when there are some, or when it was asked.
    ...(problems > 0 || tab === "diagnose" ? [["diagnose", "Problems"] as [DockTab, string]] : []),
  ];
  // Nothing is set from the page itself.
  const shown = tab === "behavior" && !onCanvas ? "inspect" : tab;
  const chain = info.chain.length > 0 && (
    <Section title="Component chain">
      <nav aria-label="Component chain" className="flex flex-wrap items-center gap-0.5 text-xs">
        {info.chain.map((entry, i) => {
          const current = i === info.chain.length - 1;
          return (
            <span key={`${entry.component}-${i}`} className="inline-flex items-center">
              {i > 0 && <ChevronRight size={12} className="text-white/55" />}
              <button
                type="button"
                onClick={() => onSelect(entry.root)}
                title={`${entry.source.file}:${entry.source.line}`}
                className={`rounded px-1.5 py-0.5 font-mono hover:bg-white/10 ${current ? "text-white" : "text-white/70"}`}
              >
                {entry.component}
              </button>
            </span>
          );
        })}
      </nav>
    </Section>
  );

  return (
    <aside
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      role="dialog"
      aria-label="Point and Edit inspector"
      className="fixed right-4 top-4 bottom-32 flex w-[var(--pe-right,360px)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl pe-panel text-white"
      style={{ zIndex: POINT_EDIT.zIndex + 1 }}
    >
      <header className="flex items-start justify-between gap-2 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold" title={`<${info.tag}>`}>
            {info.title.name}
            {info.title.text && <span className="font-normal text-white/70"> “{info.title.text}”</span>}
          </p>
          <p className="truncate text-xs text-white/50">
            {info.title.within && `in ${info.title.within} · `}
            <span>{info.size}</span>
          </p>
        </div>
        <span className="ml-auto flex items-center gap-0.5">
          {waits && (
            <button type="button" onClick={() => onTab("changes")} aria-label={kept.length ? `Changes (${kept.length})` : "Changes"} title="Changes you kept: write them to your code or send them for review" className="flex items-center gap-1 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white">
              <History size={14} />
              {kept.length > 0 && <span className="rounded-full bg-white px-1.5 text-[10px] font-semibold text-black">{kept.length}</span>}
            </button>
          )}
          <span ref={widenSlot} />
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-white"
        >
          <X size={16} />
        </button>
      </header>

      {group.length > 1 && (
        <div className="px-4 pb-3">
          <div role="radiogroup" aria-label="What edits change" className="flex rounded-md bg-white/5 p-0.5 text-[11px]">
            {(
              [
                ["instance", "This one"],
                ["component", `All ${group.length}`],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={scope === value}
                onClick={() => onScope(value)}
                className={`flex-1 rounded px-2 py-1 ${scope === value ? "bg-white/15 font-semibold text-white" : "text-white/55 hover:text-white"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-white/50">
            {settingsSlot && "For what you ask the AI. "}
            {scope === "component"
              ? `Edits change ${info.source ? fileName(info.source.file) : "the component"}, so all ${group.length} instances change.`
              : "Edits apply to this instance only, through its props or a className passed in."}
          </p>
        </div>
      )}

      <div role="tablist" aria-label="Inspector sections" className="flex gap-0.5 border-b border-white/10 px-3">
        {tabs.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={shown === value}
            onClick={() => onTab(value)}
            className={`-mb-px border-b-2 px-2 py-1.5 text-xs ${shown === value ? "border-white font-semibold text-white" : "border-transparent text-white/55 hover:text-white"}`}
          >
            {label}
            {value === "diagnose" && problems > 0 && (
              <span className="ml-1 rounded-full bg-red-400/90 px-1.5 text-[10px] font-semibold text-black">{problems}</span>
            )}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto [scrollbar-color:#ffffff40_transparent] pb-2">
        {tab === "diagnose" && (
          <Diagnose diagnosis={diagnosis} onSelect={onSelect} onHover={onHoverElement} onFix={onFix} busy={busy} />
        )}
        {(shown === "inspect" || shown === "behavior") && (<>
        {isCanvas(selected) && <p className="border-b border-white/10 px-4 py-3 text-xs text-white/60">{canvasDetail(selected)}</p>}
        {settingsSlot && <div ref={settingsSlot} />}
        {!onCanvas && chain}

        {!onCanvas && info.contrast && (
          <Section title="Text contrast">
            <div className="flex items-center gap-3 text-xs">
              <span
                className="flex h-8 w-12 items-center justify-center rounded border border-white/20 text-sm font-semibold"
                style={{ color: info.contrast.fg, background: info.contrast.bg }}
                aria-hidden
              >
                Aa
              </span>
              <div>
                <p>
                  <span className="font-mono text-sm">
                    {info.contrast.approximate && "≈ "}
                    {info.contrast.ratio.toFixed(2)}:1
                  </span>{" "}
                  {info.contrast.approximate ? (
                    <span className="ml-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/70">
                      Check manually
                    </span>
                  ) : (
                    <span
                      className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${info.contrast.passesAA ? "bg-white/20 text-white" : "bg-red-500/20 text-red-300"}`}
                    >
                      {info.contrast.passesAA ? "Passes AA" : "Fails AA"}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-white/50">
                  Needs {info.contrast.largeText ? "3:1 (large text)" : "4.5:1"}
                  {info.contrast.approximate &&
                    ". A gradient or image sits behind this text, so the ratio uses the nearest solid colour only."}
                </p>
              </div>
            </div>
          </Section>
        )}
        </>)}
        {tab === "code" && <CodeTab selected={selected} info={info} chain={onCanvas ? chain : null} onEditCode={onEditCode} />}
      </div>
    </aside>
  );
}

/** Changes and History, so kept changes can be applied any time, also with nothing selected. */
function ChangesOnly({
  tab,
  onTab,
  onClose,
  changes,
  onUndo,
  apply,
  widenSlot,
  back,
}: { /** To the selected part. */ back?: () => void } & Pick<Props, "tab" | "onTab" | "onClose" | "changes" | "onUndo" | "apply" | "widenSlot">) {
  const current = tab === "history" ? "history" : "changes";
  const kept = changes.filter((c) => c.status === "kept");
  const history = changes.filter((c) => c.status !== "previewing").slice().reverse();
  return (
    <aside
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      role="dialog"
      aria-label={back ? "Point and Edit inspector" : "Point and Edit changes"}
      className="fixed right-4 top-4 bottom-32 flex w-[var(--pe-right,360px)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl pe-panel text-white"
      style={{ zIndex: POINT_EDIT.zIndex + 1 }}
    >
      <header className="flex items-center justify-between gap-2 px-4 py-3">
        {back && (
          <button type="button" onClick={back} aria-label="Back to the selected part" title="Back" className="-ml-1 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white">
            <ArrowLeft size={15} />
          </button>
        )}
        <p className="text-sm font-semibold">Changes</p>
        <span ref={widenSlot} className="ml-auto" />
        <button type="button" onClick={onClose} aria-label="Close changes" className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-white">
          <X size={16} />
        </button>
      </header>
      <div role="tablist" aria-label="Changes sections" className="flex gap-1 border-b border-white/10 px-3">
        {(["changes", "history"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={current === value}
            onClick={() => onTab(value)}
            className={`-mb-px border-b-2 px-2 py-1.5 text-xs ${current === value ? "border-white font-semibold text-white" : "border-transparent text-white/55 hover:text-white"}`}
          >
            {value === "changes" ? "Changes" : "History"}
            {value === "changes" && kept.length > 0 && (
              <span className="ml-1 rounded-full bg-white px-1.5 text-[10px] font-semibold text-black">{kept.length}</span>
            )}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto [scrollbar-color:#ffffff40_transparent] pb-2">
        {current === "changes" ? (
          <ChangesPanel changes={changes} onUndo={onUndo} apply={apply} />
        ) : history.length === 0 ? (
          <Upcoming title="No history yet">Every change this session is listed here: kept, applied, discarded or undone.</Upcoming>
        ) : (
          <ul>
            {history.map((c) => (
              <ChangeItem key={c.id} change={c} />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
