import { titleOf } from "../inspect/title";
import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Copy, ExternalLink, X } from "lucide-react";
import { POINT_EDIT, can, runtimeConfig } from "../config";
import {
  componentChain,
  componentProps,
  draftIdOf,
  fileName,
  nearestSource,
  previewValue,
  type SourceLocation,
} from "../inspect/componentInfo";
import { contrastOf } from "../inspect/contrast";
import { later } from "./later";
import { copyText } from "./CopyButton";
import {
  EDITOR_OPTIONS,
  canOpenLocally,
  getCustomTemplate,
  getEditorChoice,
  githubUrl,
  openInEditor,
  setCustomTemplate,
  setEditorChoice,
  type EditorChoice,
} from "../inspect/openSource";
import { MORPH_MS } from "../patch/apply";
import type { ChangeRecord } from "../patch/changes";
import type { ApplyActions } from "./ChangesPanel";
import { isCanvas } from "./describe";
import { canvasDetail } from "../inspect/canvas";
import { diagnose, type Fix } from "../inspect/diagnose";

const Diagnose = later(() => import("./Diagnose"));
// The code view loads only once something with source is selected.
const CodeView = later(() => import("./CodeView"), <p className="text-xs text-white/50">Loading code…</p>);
// The change lists load with the first change worth listing.
const ChangesPanel = later(() => import("./ChangesPanel"));
const ChangeItem = later(async () => ({ default: (await import("./ChangesPanel")).ChangeItem }));

export type DockTab = "inspect" | "code" | "diagnose" | "changes" | "history";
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

const TABS: { value: DockTab; label: string }[] = [
  { value: "inspect", label: "Inspect" },
  { value: "code", label: "Code" },
  { value: "diagnose", label: "Diagnose" },
  { value: "changes", label: "Changes" },
  { value: "history", label: "History" },
];

/** Placeholder for tabs whose engines land later in v0.1. */
function Upcoming({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-4 py-6 text-xs text-white/60">
      <p className="mb-1 text-sm font-semibold text-white/85">{title}</p>
      {children}
    </div>
  );
}

const MAX_PROPS = 20;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-white/10 px-4 py-3">
      <h3 className="mb-2 text-xs font-semibold text-white">{title}</h3>
      {children}
    </section>
  );
}

function SourceActions({ source }: { source: SourceLocation }) {
  const [editor, setEditor] = useState<EditorChoice>(getEditorChoice);
  const [template, setTemplate] = useState(getCustomTemplate);
  const [message, setMessage] = useState<string | null>(null);
  const local = canOpenLocally();
  const github = githubUrl(source);
  const path = `${source.file}:${source.line}:${source.column}`;

  const open = async () => {
    setMessage(null);
    const error = await openInEditor(source);
    if (error) setMessage(error);
  };

  const copy = async () => {
    setMessage((await copyText(path)) ? "Copied path" : "Couldn't copy the path.");
  };

  return (
    <div className="space-y-2">
      <code className="block break-all rounded bg-white/5 px-2 py-1.5 font-mono text-xs text-white/80">{path}</code>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={open}
          className="inline-flex items-center gap-1.5 rounded bg-white px-2.5 py-1 text-xs font-semibold text-black hover:bg-neutral-200"
        >
          <ExternalLink size={13} />
          {local ? "Open in editor" : "View on GitHub"}
        </button>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1.5 rounded border border-white/20 px-2.5 py-1 text-xs hover:bg-white/10"
        >
          <Copy size={13} /> Copy path
        </button>
        {local && github && (
          <a
            href={github}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded border border-white/20 px-2.5 py-1 text-xs hover:bg-white/10"
          >
            GitHub
          </a>
        )}
      </div>
      {local && (
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-2 text-xs text-white/60">
            Editor
            <select
              value={editor}
              onChange={(e) => {
                const value = e.target.value as EditorChoice;
                setEditor(value);
                setEditorChoice(value);
              }}
              className="rounded-lg pe-field px-1.5 py-0.5 text-xs text-white"
            >
              {EDITOR_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {editor === "custom" && (
            <input
              value={template}
              onChange={(e) => {
                setTemplate(e.target.value);
                setCustomTemplate(e.target.value);
              }}
              placeholder="zed://file/{path}:{line}:{column}"
              className="rounded-lg pe-field px-2 py-1 font-mono text-[11px] text-white placeholder:text-white/55"
            />
          )}
        </div>
      )}
      {message && <p className="text-xs text-white/60" role="status">{message}</p>}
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
  if (!selected) return <ChangesOnly {...{ tab, onTab, onClose, changes, onUndo, apply, widenSlot }} />;
  return <ElementDock {...{ selected, group, scope, onScope, tab, onTab, onSelect, onClose, changes, onUndo, onHoverElement, onFix, onEditCode, busy, apply, settingsSlot, widenSlot }} />;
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
  onUndo,
  onHoverElement,
  onFix,
  onEditCode,
  busy,
  apply,
  settingsSlot,
  widenSlot,
}: Props & { selected: Element }) {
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
  const history = changes.filter((c) => c.status !== "previewing").slice().reverse();

  const propEntries = info.props
    ? Object.entries(info.props).filter(([key]) => key !== "children")
    : [];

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
        <span ref={widenSlot} className="ml-auto" />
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
        {TABS.filter((t) => t.value !== "code" || can("code:read")).map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => onTab(t.value)}
            className={`-mb-px border-b-2 px-2 py-1.5 text-xs ${tab === t.value ? "border-white font-semibold text-white" : "border-transparent text-white/55 hover:text-white"}`}
          >
            {t.label}
            {t.value === "diagnose" && problems > 0 && (
              <span className="ml-1 rounded-full bg-red-400/90 px-1.5 text-[10px] font-semibold text-black">{problems}</span>
            )}
            {t.value === "changes" && kept.length > 0 && (
              <span className="ml-1 rounded-full bg-white px-1.5 text-[10px] font-semibold text-black">{kept.length}</span>
            )}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto [scrollbar-color:#ffffff40_transparent] pb-2">
        {tab === "diagnose" && (
          <Diagnose diagnosis={diagnosis} onSelect={onSelect} onHover={onHoverElement} onFix={onFix} busy={busy} />
        )}
        {tab === "changes" && (
          <ChangesPanel changes={changes} onUndo={onUndo} apply={apply} />
        )}
        {tab === "history" &&
          (history.length === 0 ? (
            <Upcoming title="No history yet">Every change this session is listed here: kept, applied, discarded or undone.</Upcoming>
          ) : (
            <ul>
              {history.map((c) => (
                <ChangeItem key={c.id} change={c} />
              ))}
            </ul>
          ))}
        {tab === "inspect" && (<>
        {isCanvas(selected) && <p className="border-b border-white/10 px-4 py-3 text-xs text-white/60">{canvasDetail(selected)}</p>}
        {settingsSlot && <div ref={settingsSlot} />}
        {info.chain.length > 0 && (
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
        )}

        {info.contrast && (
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
        {tab === "code" && (<>
        <Section title="Source">
          {!info.own && info.source && !isCanvas(selected) && (
            <p className="mb-2 text-xs text-white/60">
              This element has no JSX of its own (likely rendered by a library). Showing the nearest component that renders it.
            </p>
          )}
          {draftIdOf(info.source?.file) ? (
            // A draft isn't in the project's code yet: edit it below, and placing it adds it to the code.
            <p className="text-xs text-white/60">
              This draft isn't in your code yet. Edit it below, and place it on the page to add it.
            </p>
          ) : info.source ? (
            <SourceActions source={info.source} />
          ) : (
            <p className="text-xs text-white/60">No source information for this element.</p>
          )}
        </Section>

        {info.source && runtimeConfig().sourceEndpoint && (
          <Section title="Code">
            <CodeView
              source={info.source}
              onEdit={runtimeConfig().editEndpoint && can("code") ? () => onEditCode(info.source!) : undefined}
            />
          </Section>
        )}

        {info.classes.length > 0 && (
          <Section title={`Classes (${info.classes.length})`}>
            <div className="flex flex-wrap gap-1">
              {info.classes.map((c, i) => (
                <code key={`${c}-${i}`} className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[11px] text-white">
                  {c}
                </code>
              ))}
            </div>
          </Section>
        )}

        {info.source && (
          <Section title={`Props of ${info.source.component}`}>
            {info.props === null ? (
              <p className="text-xs text-white/50">
                Props are readable in dev builds (production minifies component names).
              </p>
            ) : propEntries.length === 0 ? (
              <p className="text-xs text-white/50">No props.</p>
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[11px]">
                {propEntries.slice(0, MAX_PROPS).map(([key, value]) => (
                  <div key={key} className="contents">
                    <dt className="text-white/80">{key}</dt>
                    <dd className="min-w-0 break-all text-white/80">{previewValue(value)}</dd>
                  </div>
                ))}
                {propEntries.length > MAX_PROPS && (
                  <p className="col-span-2 text-white/55">+{propEntries.length - MAX_PROPS} more</p>
                )}
              </dl>
            )}
          </Section>
        )}
        </>)}
      </div>
    </aside>
  );
}

/** The dock with nothing selected: just Changes and History, so kept changes can be applied any time. */
function ChangesOnly({
  tab,
  onTab,
  onClose,
  changes,
  onUndo,
  apply,
  widenSlot,
}: Pick<Props, "tab" | "onTab" | "onClose" | "changes" | "onUndo" | "apply" | "widenSlot">) {
  const current = tab === "history" ? "history" : "changes";
  const kept = changes.filter((c) => c.status === "kept");
  const history = changes.filter((c) => c.status !== "previewing").slice().reverse();
  return (
    <aside
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      role="dialog"
      aria-label="Point and Edit changes"
      className="fixed right-4 top-4 bottom-32 flex w-[var(--pe-right,360px)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl pe-panel text-white"
      style={{ zIndex: POINT_EDIT.zIndex + 1 }}
    >
      <header className="flex items-center justify-between gap-2 px-4 py-3">
        <p className="text-sm font-semibold">Changes</p>
        <span ref={widenSlot} className="ml-auto" />
        <button type="button" onClick={onClose} aria-label="Close changes" className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-white">
          <X size={16} />
        </button>
      </header>
      <div role="tablist" aria-label="Changes sections" className="flex gap-1 border-b border-white/10 px-3">
        {TABS.filter((t) => t.value === "changes" || t.value === "history").map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={current === t.value}
            onClick={() => onTab(t.value)}
            className={`-mb-px border-b-2 px-2 py-1.5 text-xs ${current === t.value ? "border-white font-semibold text-white" : "border-transparent text-white/55 hover:text-white"}`}
          >
            {t.label}
            {t.value === "changes" && kept.length > 0 && (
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
