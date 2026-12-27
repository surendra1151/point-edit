import { DETECTIVE_MODEL } from "../patch/changes";
import { DEMO_MODEL } from "@point-edit/core";
import { Check, Eye, EyeOff, RotateCcw, Sparkles, X } from "lucide-react";
import { POINT_EDIT } from "../config";
import { describeOp, type ChangeRecord } from "../patch/changes";

type Props = {
  change: ChangeRecord;
  /** The AI can write it with the component's own options, once it's kept. */
  options?: boolean;
  showingBefore: boolean;
  onKeep: () => void;
  onDiscard: () => void;
  onToggleBefore: () => void;
  onRetry: () => void;
};

const Key = ({ children }: { children: React.ReactNode }) => (
  <kbd className="rounded border border-current/30 px-1 font-mono text-[10px] opacity-70">{children}</kbd>
);

/** The live preview of an AI change: what it did, and keep, discard or compare. */
export default function PreviewCard({ change, options, showingBefore, onKeep, onDiscard, onToggleBefore, onRetry }: Props) {
  const { patch } = change;
  const ops = patch.ops.flatMap(describeOp);

  return (
    <section
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      aria-label="AI preview"
      className="fixed bottom-[124px] left-1/2 w-[min(600px,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-amber-400/40 bg-neutral-950/95 p-3 text-white shadow-2xl backdrop-blur"
      style={{ zIndex: POINT_EDIT.zIndex + 2 }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles size={14} className="shrink-0 text-amber-300" />
            <span className="truncate">{patch.summary}</span>
          </p>
          <p className="mt-0.5 truncate text-[11px] text-white/50">
            “{change.request}” · {change.target}
            {change.model === DEMO_MODEL ? " · demo answer (no API key)" : ` · by ${change.model}`}
          </p>
        </div>
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${showingBefore ? "bg-white/10 text-white/70" : "bg-amber-400 text-black"}`}
        >
          {showingBefore ? "Before" : "After"}
        </span>
      </div>

      {ops.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {ops.map((op, i) => (
            <code
              key={`${op}-${i}`}
              className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${op.startsWith("−") ? "bg-red-500/15 text-red-200" : op.startsWith("+") ? "bg-emerald-500/15 text-emerald-200" : "bg-sky-500/15 text-sky-200"}`}
            >
              {op}
            </code>
          ))}
        </div>
      )}

      {patch.note && <p className="mt-2 text-xs text-amber-200">{patch.note}</p>}
      {change.writeIssue && (
        <p role="note" className="mt-2 text-xs text-amber-200">
          {options
            ? "A library draws this element, so the change goes into your code through the component's own options. Keep it, then choose Write with AI in Changes."
            : `This can't be written straight to your code: ${change.writeIssue} Keep it to send it to your editor or agent.`}
        </p>
      )}
      {change.missingCss.length > 0 && (
        <p className="mt-2 text-[11px] text-white/50">
          No CSS on this page yet for {change.missingCss.join(", ")}; it will render once the change is written to source.
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={onKeep}
          className="inline-flex items-center gap-1.5 rounded-md bg-amber-400 px-2.5 py-1 font-semibold text-black hover:bg-amber-300"
        >
          <Check size={13} /> Keep <Key>K</Key>
        </button>
        <button
          type="button"
          onClick={onToggleBefore}
          aria-pressed={showingBefore}
          className="inline-flex items-center gap-1.5 rounded-md border border-white/20 px-2.5 py-1 hover:bg-white/10"
        >
          {showingBefore ? <Eye size={13} /> : <EyeOff size={13} />} Before / after <Key>B</Key>
        </button>
        {change.model !== DETECTIVE_MODEL && change.model !== DEMO_MODEL && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/20 px-2.5 py-1 hover:bg-white/10"
          >
            <RotateCcw size={13} /> Try again
          </button>
        )}
        <button
          type="button"
          onClick={onDiscard}
          className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-white/60 hover:bg-white/10 hover:text-white"
        >
          <X size={13} /> Discard <Key>X</Key>
        </button>
      </div>
    </section>
  );
}
