import { pageDocument } from "../inspect/page";
import { useEffect, useRef, useState } from "react";
import { Bot, Check, Code2, Copy, Loader2, RotateCcw, Sparkles, TriangleAlert, X } from "lucide-react";
import { MOVED_ON, type CodeChangeRequest, type CodeChangeResponse, type CodeCheck, type CodeEndpointRequest, type CodeWriteResponse } from "@point-edit/core";
import { asSent } from "../inspect/versions";
import { POINT_EDIT, runtimeConfig } from "../config";
import { agentAvailable, shareTasks } from "../patch/agent";
import { DiffView } from "./ChangesPanel";
import { awaitWrite, forgetWrite, isRemembered, rememberWrite, unlessLeaving, type UndoneDetail, UNDONE_EVENT } from "./undoStack";

/**
 * A request styling can't do (a dropdown, a modal, a new field). First a
 * warning; if you agree, the AI edits the component's file. The dev server
 * checks the edit (parse, types, lint, React rules, safety, accessibility, an
 * AI review) before you see the diff with its checklist; only then is it
 * written, compiled, and undone by itself if it fails. Loaded on demand.
 */

export type CodeOffer = CodeChangeRequest & { target: string };

type Stage =
  | { stage: "offer" }
  | { stage: "working" }
  | { stage: "review"; plan: Plan }
  | { stage: "writing"; plan: Plan }
  | { stage: "written"; applyId: string; summary: string; layout?: string[]; off?: string[]; diff?: string }
  | { stage: "undone" }
  | { stage: "error"; error: string; retry: boolean; checks?: CodeCheck[] };

type Plan = Extract<CodeChangeResponse, { ok: true }> & { file?: string };

/** A plan made elsewhere (placing or wiring a component): skips the warning and goes straight to review. */
export type CodeJob = {
  file: string;
  /** Who writes and undoes it, when it isn't the code endpoint (which needs AI on). */
  endpoint?: string;
  run: (text?: string) => Promise<Plan | { ok: false; error: string; checks?: CodeCheck[] }>;
  /** What a new element says: it can be changed before writing, and `run` gets it. */
  text?: string;
  /** Measured in the page before writing (a new element's fit). A failure blocks Write until you choose to place it anyway. */
  layout?: CodeCheck;
  /** Offered instead of writing: put it somewhere else. */
  elsewhere?: () => void;
  /** Checked after writing: what the change broke in the layout, if anything. */
  afterWrite?: () => Promise<string[]>;
  /** Called before the page changes: finds what was selected and open again once it's redrawn, when there's something to wait for. */
  keep?: () => (wait: boolean) => Promise<void>;
  /** Before the write, and when it didn't happen after all: a preview comes off the page and goes back on. */
  preview?: { off: () => void; on: () => void };
  /** Measured after writing: where the page doesn't show what was asked. */
  measure?: () => Promise<string[]>;
  /** Asks again with what was measured, once the write is undone. */
  again?: (diff: string, showed: string[]) => void;
};

type Props = {
  offer?: CodeOffer;
  job?: CodeJob;
  /** Drafts this wrote to the project: gone from the canvas once it closes. */
  spent?: string[];
  onClose: () => void;
  onWritten: (summary: string, applyId: string, shown: boolean) => void;
  onUndone?: () => void;
};

async function post<T extends { ok: boolean }>(body: CodeEndpointRequest, endpoint = runtimeConfig().codeEndpoint): Promise<T | { ok: false; error: string; again?: boolean; applyId?: string }> {
  if (!endpoint) return { ok: false, error: "Code changes need the Vite dev server (@point-edit/vite-plugin) with AI on." };
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: asSent(body),
    });
    return ((await res.json().catch(() => null)) as T | null) ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    await unlessLeaving();
    return { ok: false, error: "Couldn't reach the dev server.", again: true };
  }
}

/** Writes a reviewed plan, for what needs no card. */
export const postCode = (body: CodeEndpointRequest) => post<CodeWriteResponse>(body);

const requestCodeChange = ({ target: _target, ...request }: CodeOffer) => post<CodeChangeResponse>(request);

/**
 * After a write, the page hot-reloads. Watch it briefly: if the build shows
 * its error overlay, or nothing from the changed file renders any more, the
 * change broke the page.
 */
export async function pageBrokeAfterWrite(file: string, waitMs = 2500): Promise<string | null> {
  const rendered = () => pageDocument().querySelector(`[${POINT_EDIT.attr}^="${CSS.escape(file)}:"]`) !== null;
  const hadIt = rendered();
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 250));
    if (pageDocument().querySelector("vite-error-overlay")) return "the page showed a build error";
  }
  return hadIt && !rendered() ? `nothing from ${file} renders any more` : null;
}

const MARK = { pass: "✓", fail: "✕", skipped: "–" } as const;

/** Parses ✓ Types ✓ Lint – …, with what each check found or why it was skipped on hover. */
export function Checklist({ checks, reviewed }: { checks: CodeCheck[]; reviewed?: "approve" | "revise" | "unavailable" }) {
  const untested = checks.flatMap((c) => c.untested ?? []);
  const advice = checks.flatMap((c) => c.advice ?? []);
  return (
    <>
      <ul aria-label="Checks" className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
        {checks.map((c) => (
          <li
            key={c.id}
            title={[...c.problems, ...(c.advice ?? []), c.note].filter(Boolean).join("\n") || undefined}
            className={`rounded px-1.5 py-0.5 ${
              c.status === "pass"
                ? "bg-white/15 text-white"
                : c.status === "fail"
                  ? "bg-red-400/20 text-red-200"
                  : "bg-white/5 text-white/55"
            }`}
          >
            {c.label} {MARK[c.status]}
          </li>
        ))}
        {reviewed && (
          <li
            className={`rounded px-1.5 py-0.5 ${reviewed === "approve" ? "bg-white/15 text-white" : "bg-white/5 text-white/55"}`}
          >
            AI review {reviewed === "approve" ? MARK.pass : MARK.skipped}
          </li>
        )}
      </ul>
      {advice.length > 0 && (
        <ul aria-label="Fits your project" className="mt-1.5 list-disc pl-4 text-[11px] text-amber-100">
          {advice.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      {untested.length > 0 && (
        <p className="mt-1.5 text-[11px] text-amber-100">
          Not tested: {untested.join("; ")}. Try this yourself.
        </p>
      )}
    </>
  );
}

/** A reviewed plan as a prompt: every file and the exact diff, so any coding agent makes the same edit. */
export const planPrompt = (plan: Pick<Plan, "summary" | "files">) =>
  [
    `Apply this change exactly as shown: ${plan.summary}`,
    "It was planned from the running page by Point-and-Edit and passed its type, lint and React checks. Paths are relative to the app's root. Files whose diff only adds lines from line 1 are new. Change nothing else.",
    ...plan.files.map((f) => `\n${f.file}\n\`\`\`diff\n${f.diff.trimEnd()}\n\`\`\``),
  ].join("\n") + "\n";

const button = "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold";

export default function CodeChangeCard({ offer, job, spent, onClose: close, onWritten, onUndone }: Props) {
  const onClose = () => {
    // Written drafts are real components now: drop them from the canvas.
    const endpoint = runtimeConfig().composeEndpoint;
    for (const draftId of (endpoint && spent) || []) {
      void fetch(endpoint!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "discard", draftId }),
      }).catch(() => {});
    }
    close();
  };
  // A code change starts at once: the diff review before anything is written is the check.
  const [state, setState] = useState<Stage>({ stage: job || offer ? "working" : "offer" });
  const [anyway, setAnyway] = useState(false);
  const layout = job?.layout;
  const blocked = layout?.status === "fail" && !anyway;
  // The plan knows best: beside a component, the change is in the file that uses it.
  const [writtenFile, setWrittenFile] = useState<string | null>(null);
  const targetFile = ("plan" in state && state.plan.file) || writtenFile || job?.file || offer?.file || "";
  const [handed, setHanded] = useState<string | null>(null);

  const [text, setText] = useState(job?.text ?? "");
  /** The text the plan on show has. */
  const planned = useRef(text);
  const latest = useRef(0);
  const run = async () => {
    const mine = ++latest.current;
    const result = await job!.run(job!.text === undefined ? undefined : text);
    if (mine === latest.current && result.ok) planned.current = text;
    return { result, stale: mine !== latest.current };
  };
  // The code on show follows what's typed.
  useEffect(() => {
    if (state.stage !== "review" || text === planned.current) return;
    const timer = window.setTimeout(async () => {
      const { result, stale } = await run();
      if (!stale) setState(result.ok ? { stage: "review", plan: result } : { stage: "error", error: result.error, retry: true });
    }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, state.stage]);

  const start = async () => {
    setState({ stage: "working" });
    const result = job
      ? (await run()).result
      : offer
        ? await requestCodeChange(offer)
        : { ok: false as const, error: "Nothing to change." };
    setState(
      result.ok
        ? { stage: "review", plan: result }
        : {
            stage: "error",
            error: result.error,
            // Its places in the file are from before: it has to be asked for anew.
            retry: result.error !== MOVED_ON,
            checks: "checks" in result ? (result.checks as CodeCheck[] | undefined) : undefined,
          },
    );
  };
  const started = useRef(false);
  useEffect(() => {
    if ((job || offer) && !started.current) {
      started.current = true;
      void start();
    }
    // Once, when the card opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const write = async (shown: Plan) => {
    let plan = shown;
    // Typed just now: the code on show doesn't have it yet.
    if (text !== planned.current) {
      setState({ stage: "writing", plan });
      const { result } = await run();
      if (!result.ok) return setState({ stage: "error", error: result.error, retry: true });
      plan = result;
    }
    const file = plan.file ?? targetFile;
    setWrittenFile(file);
    setState({ stage: "writing", plan });
    job?.preview?.off();
    const back = job?.keep?.();
    const what = { what: plan.summary, endpoint: job?.endpoint ?? runtimeConfig().codeEndpoint ?? "" };
    awaitWrite({ applyId: plan.planId, ...what });
    const result = await post<CodeWriteResponse>({ action: "write", planId: plan.planId }, job?.endpoint);
    awaitWrite(null);
    if (!result.ok || result.action !== "write") {
      void back?.(false);
      // Still in the code: Cmd/Ctrl+Z can take it back.
      if (!result.ok && result.applyId) rememberWrite({ applyId: result.applyId, ...what });
      else job?.preview?.on();
      setState({ stage: "error", error: result.ok ? "Unexpected answer from the dev server." : result.error, retry: false });
      return;
    }
    window.dispatchEvent(new Event("pe:written"));
    // Checking the page takes a while: what was open is back before that, and it can be undone.
    rememberWrite({ applyId: result.applyId, ...what });
    await back?.(true);
    const broke = await pageBrokeAfterWrite(file);
    if (!isRemembered(result.applyId)) return setState({ stage: "undone" });
    if (broke) {
      forgetWrite(result.applyId);
      const undone = await post<CodeWriteResponse>({ action: "undo", applyId: result.applyId }, job?.endpoint);
      if (!undone.ok && undone.again) rememberWrite({ applyId: result.applyId, ...what });
      if (undone.ok) job?.preview?.on();
      setState({
        stage: "error",
        error: undone.ok
          ? `After writing, ${broke}, so the change was undone.`
          : `After writing, ${broke}, and undo failed: ${undone.error}`,
        retry: true,
      });
      return;
    }
    const moved = job?.afterWrite ? await job.afterWrite().catch(() => []) : [];
    const off = job?.measure ? await job.measure().catch(() => []) : [];
    setState({
      stage: "written",
      applyId: result.applyId,
      summary: plan.summary,
      layout: moved.length ? moved : undefined,
      ...(off.length && { off, diff: plan.files.map((f) => f.diff).join("\n") }),
    });
    onWritten(plan.summary, result.applyId, !off.length);
  };
  /** For a coding agent instead of Write: the same reviewed diff, exactly. */
  const handOff = async (plan: Plan, to: "agent" | "copy") => {
    const prompt = planPrompt(plan);
    if (to === "copy") {
      const ok = await navigator.clipboard?.writeText(prompt).then(
        () => true,
        () => false,
      );
      return setHanded(ok ? "Copied. Paste it into Cursor, Claude Code or Codex." : "Couldn't copy to the clipboard.");
    }
    const main = plan.file ?? plan.files[0]?.file;
    const result = await shareTasks([
      {
        id: `plan-${plan.planId}`,
        kind: "request",
        summary: plan.summary,
        request: prompt,
        target: plan.files.map((f) => f.file).join(", "),
        file: main,
        ops: [],
        scope: "component",
        instances: 1,
        instanceIndex: 0,
      },
    ]);
    setHanded(result.ok ? 'Sent. Ask your agent to "apply the Point-and-Edit changes".' : result.error);
  };
  // Undone with Cmd/Ctrl+Z instead of the button here.
  useEffect(() => {
    if (state.stage !== "written") return;
    const { applyId } = state;
    const onUndone = (e: Event) => {
      if ((e as CustomEvent<UndoneDetail>).detail.applyId !== applyId) return;
      setState({ stage: "undone" });
      onUndoneRef.current?.();
    };
    window.addEventListener(UNDONE_EVENT, onUndone);
    return () => window.removeEventListener(UNDONE_EVENT, onUndone);
  }, [state]);
  const onUndoneRef = useRef(onUndone);
  onUndoneRef.current = onUndone;

  const undo = async (applyId: string) => {
    const back = job?.keep?.();
    const result = await post<CodeWriteResponse>({ action: "undo", applyId }, job?.endpoint);
    void back?.(result.ok);
    if (result.ok || !result.again) forgetWrite(applyId);
    setState(result.ok ? { stage: "undone" } : { stage: "error", error: result.error, retry: false });
    if (!result.ok) return;
    window.dispatchEvent(new Event("pe:written"));
    onUndone?.();
  };

  const correct = async ({ applyId, diff = "", off = [] }: Extract<Stage, { stage: "written" }>) => {
    const result = await post<CodeWriteResponse>({ action: "undo", applyId }, job?.endpoint);
    if (result.ok || !result.again) forgetWrite(applyId);
    if (!result.ok) return setState({ stage: "error", error: result.error, retry: false });
    window.dispatchEvent(new Event("pe:written"));
    job?.again?.(diff, off);
  };

  const file = targetFile.split("/").pop();
  return (
    <section
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      aria-label="Code change"
      className="fixed bottom-[124px] left-1/2 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl pe-panel p-3 text-white"
      style={{ zIndex: POINT_EDIT.zIndex + 2 }}
    >
      <div className="flex items-start gap-2">
        {state.stage === "offer" || state.stage === "error" ? (
          <TriangleAlert size={15} className="mt-0.5 shrink-0 text-white" />
        ) : (
          <Code2 size={15} className="mt-0.5 shrink-0 text-white" />
        )}
        <div className="min-w-0 flex-1 text-sm">
          {state.stage === "offer" && offer && (
            <>
              <p className="font-semibold">This needs a code change, not just styling</p>
              <p className="mt-1 text-xs text-white/70">{offer.note || "It adds elements, state or behaviour."}</p>
              <p className="mt-1 text-xs text-white/50">
                The AI will rewrite <span className="font-mono">{file}</span> for “{offer.request}” on {offer.target}. You see the
                diff first; nothing is written until you confirm, and you can undo it.
              </p>
            </>
          )}
          {state.stage === "working" && (
            <p className="flex items-center gap-2">
              <Loader2 size={14} className="animate-spin" /> Writing and checking the change to{" "}
              <span className="font-mono">{file}</span>…
            </p>
          )}
          {(state.stage === "review" || state.stage === "writing") && (
            <>
              <p className="font-semibold">{state.plan.summary}</p>
              <p className="mt-0.5 text-[11px] text-white/50">
                Review before writing · {state.plan.files.map((f) => `${f.file} +${f.additions} −${f.deletions}`).join(", ")} ·{" "}
                {state.plan.model}
                {state.plan.attempts > 1 ? ` · passed on try ${state.plan.attempts}` : ""}
              </p>
              {job?.text !== undefined && (
                <label className="mt-2 flex items-center gap-2 text-xs text-white/70">
                  Text
                  <input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onFocus={(e) => e.currentTarget.select()}
                    disabled={state.stage === "writing"}
                    autoFocus
                    className="min-w-0 flex-1 rounded-md border border-white/15 bg-black/30 px-2.5 py-1.5 text-sm text-white outline-none focus:border-white/50"
                  />
                </label>
              )}
              <Checklist
                checks={layout ? [...state.plan.checks, layout] : state.plan.checks}
                reviewed={state.plan.review.verdict}
              />
              {layout?.status === "fail" && (
                <div
                  role="alert"
                  className="mt-1.5 rounded-md border border-red-400/30 bg-red-500/10 px-2 py-1.5 text-[11px] text-red-100"
                >
                  <ul className="list-disc pl-4">
                    {layout.problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                  <label className="mt-1 flex items-center gap-1.5 text-red-100/80">
                    <input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} /> Place it anyway
                  </label>
                </div>
              )}
              {state.plan.review.issues.length > 0 && (
                <ul aria-label="Review notes" className="mt-1.5 list-disc pl-4 text-[11px] text-amber-100/80">
                  {state.plan.review.issues.map((i) => (
                    <li key={i.message}>{i.message}</li>
                  ))}
                </ul>
              )}
              {state.plan.context.length > 0 && (
                <p className="mt-1 text-[11px] text-white/55">Following: {state.plan.context.join(" · ")}</p>
              )}
              <div className="mt-2 max-h-[38vh] overflow-auto [scrollbar-color:#ffffff40_transparent]">
                {state.plan.files.map((f) => (
                  <DiffView key={f.file} diff={f.diff} />
                ))}
              </div>
            </>
          )}
          {state.stage === "written" && (
            <p>
              <span className="font-semibold">Written:</span> {state.summary.replace(/\.$/, "")}. It compiled and the page rendered it.
              {state.off && (
                <span role="alert" className="mt-1 block text-xs text-amber-100">
                  But the page doesn&apos;t show all of it: {state.off.join("; ")}.
                </span>
              )}
              {job?.measure && !state.off && " It looks the way you kept it."}
              {state.layout && (
                <span role="alert" className="mt-1 block text-xs text-amber-100">
                  But the layout changed: {state.layout.join("; ")}. Undo if that's not what you want.
                </span>
              )}
            </p>
          )}
          {state.stage === "undone" && <p>Undone: {file} is back as it was.</p>}
          {state.stage === "error" && (
            <>
              <p className="text-amber-100">{state.error}</p>
              {state.checks && <Checklist checks={state.checks} />}
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded p-1 text-white/50 hover:bg-white/10 hover:text-white"
        >
          <X size={14} />
        </button>
      </div>

      {handed && (
        <p role="status" className="mt-2 text-[11px] text-white">
          {handed}
        </p>
      )}
      <div className="mt-3 flex justify-end gap-2">
        {state.stage === "offer" && (
          <>
            <button type="button" onClick={onClose} className={`${button} text-white/70 hover:bg-white/10`}>
              Cancel
            </button>
            <button type="button" onClick={() => void start()} className={`${button} bg-white text-black hover:bg-neutral-200`}>
              <Code2 size={13} /> Change the code
            </button>
          </>
        )}
        {(state.stage === "review" || state.stage === "writing") && (
          <>
            {state.stage === "review" && (
              <span className="mr-auto flex items-center gap-1">
                {agentAvailable() && (
                  <button
                    type="button"
                    onClick={() => void handOff(state.plan, "agent")}
                    title="Let your coding agent make this exact change (over MCP)"
                    className={`${button} text-white/70 hover:bg-white/10`}
                  >
                    <Bot size={13} /> Send to agent
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handOff(state.plan, "copy")}
                  title="Copy the exact change as a prompt for Cursor, Claude Code or Codex"
                  className={`${button} text-white/70 hover:bg-white/10`}
                >
                  <Copy size={13} /> Copy for editor
                </button>
              </span>
            )}
            {job?.elsewhere && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  job.elsewhere?.();
                }}
                className={`${button} text-white/70 hover:bg-white/10`}
              >
                Somewhere else
              </button>
            )}
            <button type="button" onClick={onClose} className={`${button} text-white/70 hover:bg-white/10`}>
              {job?.elsewhere ? "Keep as draft" : "Discard"}
            </button>
            <button
              type="button"
              disabled={state.stage === "writing" || blocked}
              title={blocked ? "It doesn't fit; tick “Place it anyway” to write it regardless" : undefined}
              onClick={() => state.stage === "review" && void write(state.plan)}
              className={`${button} ${layout?.status === "fail" ? "bg-red-500 text-white hover:bg-red-400" : "bg-white text-black hover:bg-neutral-200"} disabled:opacity-60`}
            >
              <Check size={13} /> {job?.endpoint && state.plan.files.length > 1 ? `Write ${state.plan.files.length} files` : `Write to ${file}`}
            </button>
          </>
        )}
        {state.stage === "written" && (
          <>
            <button
              type="button"
              onClick={() => void undo(state.applyId)}
              className={`${button} text-white/70 hover:bg-white/10`}
            >
              <RotateCcw size={13} /> Undo
            </button>
            {state.off && job?.again && (
              <button type="button" onClick={() => void correct(state)} title="Undoes this and asks the AI again, with what the page showed" className={`${button} bg-white text-black hover:bg-neutral-200`}>
                <Sparkles size={13} /> Try another way
              </button>
            )}
            <button type="button" onClick={onClose} className={`${button} bg-white/10 hover:bg-white/15`}>
              {state.off ? "Keep it" : "Done"}
            </button>
          </>
        )}
        {state.stage === "error" && state.retry && (
          <button type="button" onClick={() => void start()} className={`${button} bg-white/10 hover:bg-white/15`}>
            <RotateCcw size={13} /> Try again
          </button>
        )}
      </div>
    </section>
  );
}
