import { useMemo, useState } from "react";
import { ChevronRight, Copy, ExternalLink, Layers, X } from "lucide-react";
import { POINT_EDIT } from "../config";
import {
  componentChain,
  componentProps,
  instancesOf,
  nearestSource,
  previewValue,
  type SourceLocation,
} from "../inspect/componentInfo";
import { contrastOf } from "../inspect/contrast";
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
import { isCanvas } from "./describe";

type Props = {
  selected: Element;
  showInstances: boolean;
  onToggleInstances: () => void;
  onSelect: (el: Element) => void;
  onClose: () => void;
};

const MAX_PROPS = 20;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-white/10 px-4 py-3">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-amber-300/80">{title}</h3>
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
    await navigator.clipboard.writeText(path).catch(() => undefined);
    setMessage("Copied path");
  };

  return (
    <div className="space-y-2">
      <code className="block break-all rounded bg-white/5 px-2 py-1.5 font-mono text-xs text-sky-200">{path}</code>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={open}
          className="inline-flex items-center gap-1.5 rounded bg-amber-400 px-2.5 py-1 text-xs font-semibold text-black hover:bg-amber-300"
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
              className="rounded border border-white/20 bg-neutral-900 px-1.5 py-0.5 text-xs text-white"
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
              placeholder="antigravity://file/{path}:{line}:{column}"
              className="rounded border border-white/20 bg-neutral-900 px-2 py-1 font-mono text-[11px] text-white placeholder:text-white/30"
            />
          )}
        </div>
      )}
      {message && <p className="text-xs text-white/60" role="status">{message}</p>}
    </div>
  );
}

export default function Panel({ selected, showInstances, onToggleInstances, onSelect, onClose }: Props) {
  const info = useMemo(() => {
    const { source, own } = nearestSource(selected);
    const rect = selected.getBoundingClientRect();
    return {
      source,
      own,
      tag: selected.tagName.toLowerCase(),
      size: `${Math.round(rect.width)} × ${Math.round(rect.height)}`,
      classes: (selected.getAttribute("class") ?? "").split(/\s+/).filter(Boolean),
      chain: componentChain(selected),
      instanceCount: own && source ? instancesOf(source.id).length : 0,
      // Only for elements with their own text; a wrapper's text belongs to its children.
      contrast: Array.from(selected.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
        ? contrastOf(selected)
        : null,
      props: source ? componentProps(selected, source.component) : null,
    };
  }, [selected]);

  const propEntries = info.props
    ? Object.entries(info.props).filter(([key]) => key !== "children")
    : [];

  return (
    <aside
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      role="dialog"
      aria-label="Point and Edit inspector"
      className="fixed right-4 top-4 bottom-20 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-amber-400/30 bg-neutral-950/95 text-white shadow-2xl backdrop-blur"
      style={{ zIndex: POINT_EDIT.zIndex + 1 }}
    >
      <header className="flex items-start justify-between gap-2 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">
            {info.source?.component ?? "Unknown component"}
            <span className="ml-1.5 font-mono text-xs font-normal text-white/50">&lt;{info.tag}&gt;</span>
          </p>
          <p className="text-xs text-white/50">{info.size}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-white"
        >
          <X size={16} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto pb-2">
        {info.chain.length > 0 && (
          <Section title="Component chain">
            <nav aria-label="Component chain" className="flex flex-wrap items-center gap-0.5 text-xs">
              {info.chain.map((entry, i) => {
                const current = i === info.chain.length - 1;
                return (
                  <span key={`${entry.component}-${i}`} className="inline-flex items-center">
                    {i > 0 && <ChevronRight size={12} className="text-white/30" />}
                    <button
                      type="button"
                      onClick={() => onSelect(entry.root)}
                      title={`${entry.source.file}:${entry.source.line}`}
                      className={`rounded px-1.5 py-0.5 font-mono hover:bg-white/10 ${current ? "text-amber-300" : "text-white/70"}`}
                    >
                      {entry.component}
                    </button>
                  </span>
                );
              })}
            </nav>
          </Section>
        )}

        <Section title="Source">
          {isCanvas(selected) && (
            <p className="mb-2 text-xs text-white/60">
              This is a 3D canvas. Picking individual meshes arrives in Phase 3; for now this points to the component that renders the canvas.
            </p>
          )}
          {!info.own && info.source && !isCanvas(selected) && (
            <p className="mb-2 text-xs text-white/60">
              This element has no JSX of its own (likely rendered by a library). Showing the nearest component that renders it.
            </p>
          )}
          {info.source ? (
            <SourceActions source={info.source} />
          ) : (
            <p className="text-xs text-white/60">No source information for this element.</p>
          )}
        </Section>

        {info.own && info.instanceCount > 1 && (
          <Section title="Instances">
            <button
              type="button"
              onClick={onToggleInstances}
              aria-pressed={showInstances}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs ${showInstances ? "bg-fuchsia-500 text-white" : "border border-white/20 hover:bg-white/10"}`}
            >
              <Layers size={13} />
              {showInstances ? "Hide" : "Show"} all {info.instanceCount} from this JSX line
            </button>
          </Section>
        )}

        {info.classes.length > 0 && (
          <Section title={`Classes (${info.classes.length})`}>
            <div className="flex flex-wrap gap-1">
              {info.classes.map((c, i) => (
                <code key={`${c}-${i}`} className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[11px] text-emerald-200">
                  {c}
                </code>
              ))}
            </div>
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
                      className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${info.contrast.passesAA ? "bg-emerald-500/20 text-emerald-300" : "bg-red-500/20 text-red-300"}`}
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
                    <dt className="text-sky-300">{key}</dt>
                    <dd className="min-w-0 break-all text-white/80">{previewValue(value)}</dd>
                  </div>
                ))}
                {propEntries.length > MAX_PROPS && (
                  <p className="col-span-2 text-white/40">+{propEntries.length - MAX_PROPS} more</p>
                )}
              </dl>
            )}
          </Section>
        )}
      </div>
    </aside>
  );
}
