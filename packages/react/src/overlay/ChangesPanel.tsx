import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, CircleAlert, ExternalLink, FileCode2, Loader2, Send, Undo2 } from "lucide-react";
import type { ApplyPlan } from "@point-edit/core";
import { describeOp, type ChangeRecord } from "../patch/changes";
import { writeIssueOf } from "../patch/applyToCode";

export type ApplyStage =
  | { stage: "idle" }
  | { stage: "busy"; label: string }
  | { stage: "review"; plan: ApplyPlan; ids: string[] }
  | { stage: "done"; applyId: string; files: string[]; ids: string[]; verified: number };

export type ApplyActions = {
  state: ApplyStage;
  /** Kept changes Apply to code could write (no known issue yet). */
  writable: number;
  onPlan: () => void;
  onWrite: () => void;
  onCancel: () => void;
  onUndoApply: (applyId: string) => void;
  onSend: () => void;
  onOpen: (change: ChangeRecord) => void;
};

const STATUS_STYLES: Record<ChangeRecord["status"], string> = {
  previewing: "bg-amber-400/20 text-amber-200",
  kept: "bg-emerald-500/20 text-emerald-300",
  applied: "bg-sky-500/20 text-sky-200",
  discarded: "bg-white/10 text-white/50",
  undone: "bg-white/10 text-white/50",
};

export function ChangeItem({ change, onUndo, onOpen }: { change: ChangeRecord; onUndo?: () => void; onOpen?: () => void }) {
  return (
    <li className="border-t border-white/10 px-4 py-3 first:border-t-0">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold text-white/90">{change.patch.summary}</p>
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_STYLES[change.status]}`}>
          {change.status === "applied" && change.verified === false ? "applied ?" : change.status}
        </span>
      </div>
      <p className="mt-0.5 text-[11px] text-white/50">
        “{change.request}” · {change.target}
        {change.file && (
          <>
            {" · "}
            {onOpen ? (
              <button type="button" onClick={onOpen} className="inline-flex items-center gap-0.5 font-mono text-sky-300 hover:underline" title="Open in editor">
                {change.file.split("/").pop()}:{change.line}
                <ExternalLink size={10} />
              </button>
            ) : (
              <span className="font-mono">
                {change.file.split("/").pop()}:{change.line}
              </span>
            )}
          </>
        )}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {change.patch.ops.flatMap(describeOp).map((op, i) => (
          <code key={`${op}-${i}`} className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-white/70">
            {op}
          </code>
        ))}
      </div>
      {change.status === "kept" && (change.writeIssue ?? writeIssueOf(change)) && (
        <p className="mt-1.5 flex gap-1.5 text-[11px] text-amber-200/80">
          <Send size={12} className="mt-px shrink-0" />
          <span>For your editor: {change.writeIssue ?? writeIssueOf(change)}</span>
        </p>
      )}
      {change.status === "applied" && change.verified === false && (
        <p className="mt-1.5 text-[11px] text-amber-200/80">Written, but the reloaded page doesn't show it yet. Check the diff in your editor.</p>
      )}
      {onUndo && (
        <button type="button" onClick={onUndo} className="mt-2 rounded border border-white/20 px-2 py-0.5 text-[11px] hover:bg-white/10">
          Undo
        </button>
      )}
    </li>
  );
}

function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="max-h-56 overflow-auto rounded bg-black/40 py-1 font-mono text-[10.5px] leading-[1.45]">
      {diff
        .split("\n")
        .slice(2)
        .map((line, i) => (
          <div
            key={i}
            className={`whitespace-pre px-2 ${
              line.startsWith("@@")
                ? "text-sky-300/70"
                : line.startsWith("+")
                  ? "bg-emerald-500/15 text-emerald-200"
                  : line.startsWith("-")
                    ? "bg-red-500/15 text-red-200"
                    : "text-white/55"
            }`}
          >
            {line}
          </div>
        ))}
    </pre>
  );
}

function Review({ plan, ids, onWrite, onCancel }: { plan: ApplyPlan; ids: string[]; onWrite: () => void; onCancel: () => void }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(plan.files.slice(0, 2).map((f) => f.file)));
  const failed = plan.outcomes.filter((o) => !o.ok).length;
  return (
    <section aria-label="Review changes before writing" className="border-b border-white/10 px-4 py-3">
      <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-amber-300/80">Review before writing</h3>
      <p className="mb-2 text-[11px] text-white/60">
        {ids.length} change{ids.length === 1 ? "" : "s"} in {plan.files.length} file{plan.files.length === 1 ? "" : "s"}. Nothing is
        written until you confirm.
        {failed > 0 && ` ${failed} can't be written exactly and stay for Send to editor.`}
      </p>
      <ul className="space-y-2">
        {plan.files.map((f) => {
          const expanded = open.has(f.file);
          return (
            <li key={f.file}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() =>
                  setOpen((s) => {
                    const next = new Set(s);
                    if (expanded) next.delete(f.file);
                    else next.add(f.file);
                    return next;
                  })
                }
                className="flex w-full items-center gap-1.5 text-left font-mono text-[11px] text-white/80 hover:text-white"
              >
                {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <FileCode2 size={12} className="text-sky-300" />
                <span className="min-w-0 flex-1 truncate">{f.file}</span>
                <span className="text-emerald-300">+{f.additions}</span>
                <span className="text-red-300">−{f.deletions}</span>
              </button>
              {expanded && (
                <div className="mt-1">
                  <DiffView diff={f.diff} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onWrite} className="rounded bg-amber-400 px-2.5 py-1 text-xs font-semibold text-black hover:bg-amber-300">
          Write {plan.files.length} file{plan.files.length === 1 ? "" : "s"}
        </button>
        <button type="button" onClick={onCancel} className="rounded border border-white/20 px-2.5 py-1 text-xs hover:bg-white/10">
          Cancel
        </button>
      </div>
    </section>
  );
}

/** The Changes tab: kept changes, Apply to code with a diff review, and Send to editor. */
export default function ChangesPanel({
  changes,
  onUndo,
  apply,
}: {
  changes: ChangeRecord[];
  onUndo: (id: string) => void;
  apply: ApplyActions;
}) {
  const kept = changes.filter((c) => c.status === "kept");
  const applied = changes.filter((c) => c.status === "applied");
  const { state } = apply;

  if (kept.length === 0 && applied.length === 0 && state.stage === "idle") {
    return (
      <div className="px-4 py-6 text-xs text-white/60">
        <p className="mb-1 text-sm font-semibold text-white/85">No changes yet</p>
        Changes you keep from AI previews and Diagnose fixes collect here, ready for Apply to code or Send to editor.
      </div>
    );
  }

  return (
    <div>
      {state.stage === "review" && <Review plan={state.plan} ids={state.ids} onWrite={apply.onWrite} onCancel={apply.onCancel} />}

      {state.stage === "done" && (
        <section aria-label="Apply result" className="flex items-start gap-2 border-b border-white/10 px-4 py-3 text-xs">
          {state.verified === state.ids.length ? (
            <CheckCircle2 size={15} className="mt-px shrink-0 text-emerald-300" />
          ) : (
            <CircleAlert size={15} className="mt-px shrink-0 text-amber-300" />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-white/90">
              Wrote {state.files.length} file{state.files.length === 1 ? "" : "s"}
            </p>
            <p className="text-[11px] text-white/55">
              {state.verified === state.ids.length
                ? `The page reloaded from source and shows all ${state.ids.length} change${state.ids.length === 1 ? "" : "s"}.`
                : `The reloaded page shows ${state.verified} of ${state.ids.length}; check the rest in your editor.`}
            </p>
            <p className="mt-0.5 truncate font-mono text-[10px] text-white/40">{state.files.join(", ")}</p>
          </div>
          <button
            type="button"
            onClick={() => apply.onUndoApply(state.applyId)}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-white/20 px-2 py-0.5 text-[11px] hover:bg-white/10"
          >
            <Undo2 size={12} /> Undo apply
          </button>
        </section>
      )}

      {state.stage === "busy" && (
        <p className="flex items-center gap-2 border-b border-white/10 px-4 py-3 text-xs text-white/70" role="status">
          <Loader2 size={13} className="animate-spin" /> {state.label}
        </p>
      )}

      <ul aria-label="Kept changes">
        {kept.map((c) => (
          <ChangeItem key={c.id} change={c} onUndo={() => onUndo(c.id)} onOpen={c.file ? () => apply.onOpen(c) : undefined} />
        ))}
        {applied.map((c) => (
          <ChangeItem key={c.id} change={c} onOpen={c.file ? () => apply.onOpen(c) : undefined} />
        ))}
      </ul>

      {kept.length > 0 && state.stage !== "review" && (
        <div className="flex flex-wrap gap-2 border-t border-white/10 px-4 py-3">
          <button
            type="button"
            onClick={apply.onPlan}
            disabled={apply.writable === 0 || state.stage === "busy"}
            title={apply.writable === 0 ? "None of these can be written exactly; send them to your editor." : undefined}
            className="rounded bg-amber-400 px-2.5 py-1 text-xs font-semibold text-black hover:bg-amber-300 disabled:opacity-40"
          >
            Apply to code{apply.writable > 0 && apply.writable < kept.length ? ` (${apply.writable})` : ""}
          </button>
          <button
            type="button"
            onClick={apply.onSend}
            disabled={state.stage === "busy"}
            className="inline-flex items-center gap-1.5 rounded border border-white/20 px-2.5 py-1 text-xs hover:bg-white/10 disabled:opacity-40"
          >
            <Send size={12} /> Send to editor
          </button>
        </div>
      )}
    </div>
  );
}
