import { useState } from "react";
import { Check, Code2, Loader2, RotateCcw, TriangleAlert, X } from "lucide-react";
import type { CodeChangeRequest, CodeChangeResponse } from "@point-edit/core";
import { POINT_EDIT, runtimeConfig } from "../config";
import { undoApply, writeApply } from "../patch/applyToCode";
import { DiffView } from "./ChangesPanel";

/**
 * A request styling can't do (a dropdown, a modal, a new field). First a
 * warning; if you agree, the AI rewrites the component's file, you review the
 * diff, and only then is it written. Undo restores the file. Loaded on demand.
 */

export type CodeOffer = CodeChangeRequest & { target: string };

type Stage =
  | { stage: "offer" }
  | { stage: "working" }
  | { stage: "review"; plan: Extract<CodeChangeResponse, { ok: true }> }
  | { stage: "writing"; plan: Extract<CodeChangeResponse, { ok: true }> }
  | { stage: "written"; applyId: string; summary: string }
  | { stage: "undone" }
  | { stage: "error"; error: string; retry: boolean };

type Props = { offer: CodeOffer; onClose: () => void; onWritten: (summary: string) => void };

async function requestCodeChange(offer: CodeOffer): Promise<CodeChangeResponse> {
  const endpoint = runtimeConfig().codeEndpoint;
  if (!endpoint) return { ok: false, error: "Code changes need the Vite dev server (@point-edit/vite-plugin) with AI on." };
  const { target: _target, ...request } = offer;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    return (
      ((await res.json().catch(() => null)) as CodeChangeResponse | null) ?? {
        ok: false,
        error: `The dev server answered ${res.status}.`,
      }
    );
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

const button = "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold";

export default function CodeChangeCard({ offer, onClose, onWritten }: Props) {
  const [state, setState] = useState<Stage>({ stage: "offer" });

  const start = async () => {
    setState({ stage: "working" });
    const result = await requestCodeChange(offer);
    setState(result.ok ? { stage: "review", plan: result } : { stage: "error", error: result.error, retry: true });
  };
  const write = async (plan: Extract<CodeChangeResponse, { ok: true }>) => {
    setState({ stage: "writing", plan });
    const result = await writeApply(plan.planId);
    if (!result.ok || result.action !== "write") {
      setState({ stage: "error", error: result.ok ? "Unexpected answer from the dev server." : result.error, retry: false });
      return;
    }
    setState({ stage: "written", applyId: result.applyId, summary: plan.summary });
    onWritten(plan.summary);
  };
  const undo = async (applyId: string) => {
    const result = await undoApply(applyId);
    setState(result.ok ? { stage: "undone" } : { stage: "error", error: result.error, retry: false });
  };

  const file = offer.file.split("/").pop();
  return (
    <section
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      aria-label="Code change"
      className="fixed bottom-[124px] left-1/2 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-amber-400/40 bg-neutral-950/95 p-3 text-white shadow-2xl backdrop-blur"
      style={{ zIndex: POINT_EDIT.zIndex + 2 }}
    >
      <div className="flex items-start gap-2">
        {state.stage === "offer" || state.stage === "error" ? (
          <TriangleAlert size={15} className="mt-0.5 shrink-0 text-amber-300" />
        ) : (
          <Code2 size={15} className="mt-0.5 shrink-0 text-amber-300" />
        )}
        <div className="min-w-0 flex-1 text-sm">
          {state.stage === "offer" && (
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
              <Loader2 size={14} className="animate-spin" /> Writing the change to <span className="font-mono">{file}</span>…
            </p>
          )}
          {(state.stage === "review" || state.stage === "writing") && (
            <>
              <p className="font-semibold">{state.plan.summary}</p>
              <p className="mt-0.5 text-[11px] text-white/50">
                Review before writing · {state.plan.files.map((f) => `${f.file} +${f.additions} −${f.deletions}`).join(", ")} ·{" "}
                {state.plan.model}
              </p>
              <div className="mt-2">
                {state.plan.files.map((f) => (
                  <DiffView key={f.file} diff={f.diff} />
                ))}
              </div>
            </>
          )}
          {state.stage === "written" && (
            <p>
              <span className="font-semibold">Written:</span> {state.summary}. The page reloads with it.
            </p>
          )}
          {state.stage === "undone" && <p>Undone: {file} is back as it was.</p>}
          {state.stage === "error" && <p className="text-amber-100">{state.error}</p>}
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

      <div className="mt-3 flex justify-end gap-2">
        {state.stage === "offer" && (
          <>
            <button type="button" onClick={onClose} className={`${button} text-white/70 hover:bg-white/10`}>
              Cancel
            </button>
            <button type="button" onClick={() => void start()} className={`${button} bg-amber-400 text-black hover:bg-amber-300`}>
              <Code2 size={13} /> Change the code
            </button>
          </>
        )}
        {(state.stage === "review" || state.stage === "writing") && (
          <>
            <button type="button" onClick={onClose} className={`${button} text-white/70 hover:bg-white/10`}>
              Discard
            </button>
            <button
              type="button"
              disabled={state.stage === "writing"}
              onClick={() => state.stage === "review" && void write(state.plan)}
              className={`${button} bg-amber-400 text-black hover:bg-amber-300 disabled:opacity-60`}
            >
              <Check size={13} /> Write to {file}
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
            <button type="button" onClick={onClose} className={`${button} bg-white/10 hover:bg-white/15`}>
              Done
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
