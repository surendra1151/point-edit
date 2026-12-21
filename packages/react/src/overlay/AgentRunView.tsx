import { useState } from "react";
import { Bot, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, FileCode2, Loader2, Undo2 } from "lucide-react";
import type { AgentName, AgentRun } from "@point-edit/core";
import { AGENT_LABELS } from "../patch/agent";
import { DiffView } from "./ChangesPanel";

/** Running the person's own coding agent from the panel. */
export type AgentActions = {
  /** The installed ones; absent when this browser can't start any. */
  installed?: AgentName[];
  run?: AgentRun;
  /** The one Send to agent starts by itself. */
  auto: AgentName | null;
  onAuto: (agent: AgentName | null) => void;
  onStart: (agent: AgentName) => void;
  onStop: () => void;
  onClose: () => void;
  onUndo: (applyId: string) => void;
};

const NAMES = Object.keys(AGENT_LABELS) as AgentName[];
const BUTTON = "inline-flex items-center gap-1 rounded border border-white/20 px-2 py-0.5 text-[11px] hover:bg-white/10";

/** What's waiting can be done now by an agent on this computer. */
export function StartAgent({ agent, waiting }: { agent: AgentActions; waiting: number }) {
  if (!agent.installed) return null;
  return (
    <div role="group" aria-label="Start an agent" className="px-4 pb-3 text-[11px] text-white/60">
      <p>Start one on {waiting === 1 ? "it" : `these ${waiting}`} now. It edits the files in your project; you see the diff after and can undo it.</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {NAMES.map((name) => {
          const here = agent.installed!.includes(name);
          return (
            <button
              key={name}
              type="button"
              disabled={!here}
              onClick={() => agent.onStart(name)}
              className="inline-flex items-center gap-1.5 rounded border border-violet-300/40 px-2.5 py-1 text-xs text-violet-100 hover:bg-violet-400/10 disabled:opacity-50"
            >
              <Bot size={12} /> {AGENT_LABELS[name]}
              {!here && " (not installed)"}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The agent at work, then what it changed. */
export function RunStatus({ agent, run }: { agent: AgentActions; run: AgentRun }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const label = AGENT_LABELS[run.agent];
  const always = (
    <label className="mt-2 flex items-center gap-1.5 text-[11px] text-white/55">
      <input type="checkbox" checked={agent.auto === run.agent} onChange={(e) => agent.onAuto(e.target.checked ? run.agent : null)} />
      Start {label} whenever I send to agent
    </label>
  );
  if (run.state === "running")
    return (
      <section aria-label="Agent" className="border-b border-white/10 px-4 py-3 text-xs">
        <div className="flex items-center gap-2">
          <Loader2 size={13} className="shrink-0 animate-spin text-violet-200" />
          <p role="status" className="min-w-0 flex-1 truncate">
            <span className="font-semibold text-white/90">{label}</span> <span className="text-white/60">{run.step}</span>
          </p>
          <button type="button" onClick={agent.onStop} className={BUTTON}>
            Stop
          </button>
        </div>
        {always}
      </section>
    );
  const good = run.state === "done" && run.files.length > 0 && !run.problem;
  const count = `${run.files.length} file${run.files.length === 1 ? "" : "s"}`;
  return (
    <section aria-label="Agent" className="border-b border-white/10 px-4 py-3 text-xs">
      <div className="flex items-start gap-2" role="status">
        {good ? <CheckCircle2 size={15} className="mt-px shrink-0 text-emerald-300" /> : <CircleAlert size={15} className="mt-px shrink-0 text-amber-300" />}
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-white/90">
            {run.files.length ? `${label} changed ${count}` : run.state === "done" ? `${label} changed nothing` : `${label} didn't finish`}
          </p>
          {run.error && <p className="break-words text-[11px] text-amber-200">{run.error}</p>}
          {run.summary && <p className="break-words text-[11px] text-white/60">“{run.summary}”</p>}
          {run.problem && <p className="break-words text-[11px] text-amber-200">{run.problem}</p>}
        </div>
      </div>
      <ul className="mt-2 space-y-1.5">
        {run.files.map((f, i) => {
          const expanded = open[f.file] ?? i < 2;
          return (
            <li key={f.file}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen((o) => ({ ...o, [f.file]: !expanded }))}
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
      <div className="mt-2 flex gap-2">
        {run.applyId && (
          <button type="button" onClick={() => agent.onUndo(run.applyId!)} className={BUTTON}>
            <Undo2 size={12} /> Undo its edits
          </button>
        )}
        <button type="button" onClick={agent.onClose} className={BUTTON}>
          {run.applyId ? "Keep" : "Close"}
        </button>
      </div>
      {always}
    </section>
  );
}
