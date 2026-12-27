import { useState } from "react";
import { Bot, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, ExternalLink, FileCode2, GitPullRequest, Loader2, Send, Sparkles, Undo2 } from "lucide-react";
import { DEV_MCP_ENDPOINT } from "@point-edit/core";
import type { ApplyPlan } from "@point-edit/core";
import { describeOp, type ChangeRecord } from "../patch/changes";
import { writeIssueOf } from "../patch/applyToCode";
import { accessTokenOf } from "../config";
import { AGENT_LABELS } from "../patch/agent";
import CopyButton from "./CopyButton";
import { RunStatus, StartAgent, type AgentActions } from "./AgentRunView";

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
  /** Absent when no dev server agent endpoint exists (e.g. a production build). */
  onSendAgent?: () => void;
  /** Starting an installed agent on what was sent. */
  agent?: AgentActions;
  /** Send for review; absent when the team can't, or there's no dev server. */
  onReview?: () => void;
  onWithdraw: (change: ChangeRecord) => void;
  onOpen: (change: ChangeRecord) => void;
  /** Re-apply a change whose element was edited elsewhere, on the code as it is now. */
  onRebase?: (change: ChangeRecord) => void;
  /** For a style change to a component a library draws: the AI writes it with that component's own options. */
  options?: { fits: (change: ChangeRecord) => boolean; onWrite: (change: ChangeRecord) => void };
};

const STATUS_STYLES: Record<ChangeRecord["status"], string> = {
  previewing: "bg-amber-400/20 text-amber-200",
  kept: "bg-emerald-500/20 text-emerald-300",
  sent: "bg-violet-500/20 text-violet-200",
  applied: "bg-sky-500/20 text-sky-200",
  discarded: "bg-white/10 text-white/50",
  undone: "bg-white/10 text-white/50",
};

export function ChangeItem({
  change,
  onUndo,
  onOpen,
  onRebase,
  onOptions,
}: {
  change: ChangeRecord;
  onUndo?: () => void;
  onOpen?: () => void;
  onRebase?: () => void;
  onOptions?: () => void;
}) {
  const changed = change.status === "kept" ? change.codeChanged : undefined;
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
      {changed && (
        <div role="status" className="mt-2 rounded border border-amber-400/40 bg-amber-400/10 p-2 text-[11px] text-amber-100">
          <p className="flex items-center gap-1.5 font-semibold">
            <CircleAlert size={12} className="shrink-0" />
            {changed.now ? "Changed in your code since you kept this" : "No longer in your code"}
          </p>
          <p className="mt-1 text-amber-100/70">Was</p>
          <code className="block break-all font-mono text-[10px] text-white/70">{change.look}</code>
          {changed.now && (
            <>
              <p className="mt-1 text-amber-100/70">Now</p>
              <code className="block break-all font-mono text-[10px] text-white/90">{changed.now}</code>
            </>
          )}
          <div className="mt-2 flex gap-2">
            {changed.now && onRebase && (
              <button type="button" onClick={onRebase} className="rounded bg-amber-400 px-2 py-0.5 font-semibold text-black hover:bg-amber-300">
                Re-apply on the new code
              </button>
            )}
            {onUndo && (
              <button type="button" onClick={onUndo} className="rounded border border-white/20 px-2 py-0.5 hover:bg-white/10">
                Discard
              </button>
            )}
          </div>
        </div>
      )}
      {change.status === "kept" && !changed && onOptions && (
        <div className="mt-2 text-[11px] text-white/70">
          <p>A library draws this element. The AI can write the change with the component&apos;s own options; you review it before it&apos;s saved.</p>
          <button type="button" onClick={onOptions} className="mt-1.5 inline-flex items-center gap-1.5 rounded bg-amber-400 px-2 py-0.5 font-semibold text-black hover:bg-amber-300">
            <Sparkles size={12} /> Write with AI
          </button>
        </div>
      )}
      {change.status === "kept" && !changed && !onOptions && (change.writeIssue ?? writeIssueOf(change)) && (
        <p className="mt-1.5 flex gap-1.5 text-[11px] text-amber-200/80">
          <Send size={12} className="mt-px shrink-0" />
          <span>For your editor: {change.writeIssue ?? writeIssueOf(change)}</span>
        </p>
      )}
      {change.status === "applied" && change.verified === false && (
        <p className="mt-1.5 text-[11px] text-amber-200/80">Written, but the reloaded page doesn't show it yet. Check the diff in your editor.</p>
      )}
      {change.agent && <AgentLine change={change} />}
      {onUndo && !changed && change.agent?.status !== "working" && (
        <button type="button" onClick={onUndo} className="mt-2 rounded border border-white/20 px-2 py-0.5 text-[11px] hover:bg-white/10">
          {change.status === "sent" ? "Take back" : "Undo"}
        </button>
      )}
    </li>
  );
}

const AGENT_TEXT: Record<NonNullable<ChangeRecord["agent"]>["status"], string> = {
  pending: "Waiting for your agent",
  working: "Being worked on",
  checking: "Your agent edited the source; checking the page…",
  verified: "Verified on the page",
  failed: "Not on the page yet",
  done: "Your agent says it's done",
};

function AgentLine({ change }: { change: ChangeRecord }) {
  const agent = change.agent!;
  const tone =
    agent.status === "verified" ? "text-emerald-300" : agent.status === "failed" ? "text-amber-200" : "text-violet-200/90";
  return (
    <div className={`mt-1.5 text-[11px] ${tone}`} role="status">
      <p className="flex items-center gap-1.5">
        {agent.status === "checking" ? <Loader2 size={12} className="animate-spin" /> : agent.status === "verified" ? <CheckCircle2 size={12} /> : <Bot size={12} />}
        {AGENT_TEXT[agent.status]}
        {agent.status === "failed" && agent.missing?.length ? `: missing ${agent.missing.join(", ")}` : ""}
        {agent.status === "failed" && agent.extra?.length ? `; also changed ${agent.extra.join(", ")}` : ""}
      </p>
      {agent.summary && <p className="mt-0.5 pl-[18px] text-white/50">“{agent.summary}”</p>}
    </div>
  );
}

/** How to point an agent at this dev server's MCP endpoint. */
function ConnectAgent() {
  const url = `${window.location.origin}${DEV_MCP_ENDPOINT}`;
  // With the plugin's `network` option, agents on other computers need the access token.
  const token = accessTokenOf();
  const header = token ? `Authorization: Bearer ${token}` : "";
  const command = `claude mcp add --transport http point-edit ${url}${header ? ` --header "${header}"` : ""}`;
  return (
    <details className="px-4 pb-3 text-[11px] text-white/55">
      <summary className="cursor-pointer select-none hover:text-white/80">Connect your agent (MCP)</summary>
      <p className="mt-1.5">Claude Code:</p>
      <div className="mt-1 flex items-start gap-1.5">
        <code className="min-w-0 flex-1 break-all rounded bg-black/40 px-2 py-1 font-mono text-[10px] text-sky-200">{command}</code>
        <CopyButton label="Copy command" text={() => command} className="rounded border border-white/20 p-1 hover:bg-white/10" />
      </div>
      <p className="mt-1.5">
        Cursor, Codex and others: add an HTTP MCP server with URL <code className="font-mono text-sky-200">{url}</code>
        {header && (
          <>
            {" "}and header <code className="break-all font-mono text-sky-200">{header}</code>
          </>
        )}
        . Then ask: “apply the Point-and-Edit changes”.
        {header && " The header is only needed from another computer. Keep the token out of Git."}
      </p>
    </details>
  );
}

export function DiffView({ diff }: { diff: string }) {
  return (
    <div className="relative">
      <CopyButton
        label="Copy diff"
        text={() => diff}
        className="absolute right-1 top-1 z-[1] rounded bg-neutral-900 p-1 text-white/60 ring-1 ring-white/10 hover:text-white"
      />
      <pre className="max-h-56 overflow-auto rounded bg-black/40 py-1 font-mono text-[10.5px] leading-[1.45]">
      {/* As wide as the longest line, so the row colors reach its end when scrolled. */}
      <div className="w-max min-w-full">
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
      </div>
      </pre>
    </div>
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
      {plan.outcomes.map((o) =>
        o.ok && o.note ? (
          <p key={o.id} role="note" className="mb-2 text-[11px] text-amber-200">
            {o.note}
          </p>
        ) : null,
      )}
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
  const sent = changes.filter((c) => c.status === "sent");
  const { state, agent } = apply;
  const run = agent?.run;
  const waiting = sent.filter((c) => c.agent?.status === "pending" || c.agent?.status === "failed").length;

  const review = apply.onReview && (
    <button
      type="button"
      onClick={apply.onReview}
      title="Put what you changed on a branch and open a pull request for review"
      className="inline-flex items-center gap-1.5 rounded border border-emerald-300/40 px-2.5 py-1 text-xs text-emerald-100 hover:bg-emerald-400/10"
    >
      <GitPullRequest size={12} /> Send for review
    </button>
  );
  if (kept.length === 0 && applied.length === 0 && sent.length === 0 && !run && state.stage === "idle") {
    return (
      <div className="px-4 py-6 text-xs text-white/60">
        <p className="mb-1 text-sm font-semibold text-white/85">No changes yet</p>
        Changes you keep from AI previews and Diagnose fixes collect here, ready for Apply to code or Send to editor.
        {review && <div className="mt-3">{review}</div>}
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
            <p className="mt-0.5 truncate font-mono text-[10px] text-white/55">{state.files.join(", ")}</p>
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

      {agent && run && <RunStatus key={run.id} agent={agent} run={run} />}

      {sent.length > 0 && (
        <>
          <h3 className="px-4 pt-3 text-[11px] font-semibold uppercase tracking-wider text-violet-300/80">With your agent</h3>
          <ul aria-label="Changes with your agent">
            {sent.map((c) => (
              <ChangeItem key={c.id} change={c} onUndo={() => apply.onWithdraw(c)} onOpen={c.file ? () => apply.onOpen(c) : undefined} />
            ))}
          </ul>
          {agent && run?.state !== "running" && waiting > 0 && <StartAgent agent={agent} waiting={waiting} />}
          <ConnectAgent />
        </>
      )}

      <ul aria-label="Kept changes">
        {kept.map((c) => (
          <ChangeItem
            key={c.id}
            change={c}
            onUndo={() => onUndo(c.id)}
            onOpen={c.file ? () => apply.onOpen(c) : undefined}
            onRebase={apply.onRebase ? () => apply.onRebase!(c) : undefined}
            onOptions={state.stage === "idle" && apply.options?.fits(c) ? () => apply.options!.onWrite(c) : undefined}
          />
        ))}
        {applied.map((c) => (
          <ChangeItem key={c.id} change={c} onOpen={c.file ? () => apply.onOpen(c) : undefined} />
        ))}
      </ul>

      {kept.length > 0 && state.stage !== "review" && (
        <div className="flex flex-wrap gap-2 border-t border-white/10 px-4 py-3">
          {apply.writable === 0 && !kept.some((c) => apply.options?.fits(c)) && (
            <p className="w-full text-[11px] text-amber-200">
              {kept.length === 1 ? "This change can't" : "None of these changes can"} be written straight to your code; the reason is above. Send{" "}
              {kept.length === 1 ? "it" : "them"} to your editor or agent instead.
            </p>
          )}
          <button
            type="button"
            onClick={apply.onPlan}
            disabled={apply.writable === 0 || state.stage === "busy"}
            title={apply.writable === 0 ? "None of these can be written exactly. What you can do instead is with each change." : undefined}
            className="rounded bg-amber-400 px-2.5 py-1 text-xs font-semibold text-black hover:bg-amber-300 disabled:opacity-40"
          >
            Apply to code{apply.writable > 0 && apply.writable < kept.length ? ` (${apply.writable})` : ""}
          </button>
          {apply.onSendAgent && (
            <button
              type="button"
              onClick={apply.onSendAgent}
              disabled={state.stage === "busy"}
              title={
                agent?.auto
                  ? `Starts ${AGENT_LABELS[agent.auto]} in your project; you see the diff after and can undo it`
                  : "Start Claude Code or Codex on it, or share it with your own agent over MCP; the page checks the edit"
              }
              className="inline-flex items-center gap-1.5 rounded border border-violet-300/40 px-2.5 py-1 text-xs text-violet-100 hover:bg-violet-400/10 disabled:opacity-40"
            >
              <Bot size={12} /> Send to {agent?.auto ? AGENT_LABELS[agent.auto] : "agent"}
            </button>
          )}
          <button
            type="button"
            onClick={apply.onSend}
            disabled={state.stage === "busy"}
            title="Copy a prompt and open the file"
            className="inline-flex items-center gap-1.5 rounded border border-white/20 px-2.5 py-1 text-xs hover:bg-white/10 disabled:opacity-40"
          >
            <Send size={12} /> Send to editor
          </button>
          {review}
        </div>
      )}
      {kept.length === 0 && review && state.stage !== "review" && <div className="border-t border-white/10 px-4 py-3">{review}</div>}
    </div>
  );
}
