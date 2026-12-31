import { useCallback, useEffect, useState } from "react";
import { ExternalLink, GitPullRequest, Loader2 } from "lucide-react";
import { teamLabel, type ReviewFile, type ReviewNote, type ReviewRequest, type ReviewResponse } from "@point-edit/core";
import { runtimeConfig } from "../../config";
import { DiffView } from "../ChangesPanel";
import { Dialog, dialogButton } from "../compose/Dialog";

async function ask(body: ReviewRequest): Promise<ReviewResponse> {
  try {
    const res = await fetch(runtimeConfig().reviewEndpoint!, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return ((await res.json().catch(() => null)) as ReviewResponse | null) ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

type Stage =
  | { is: "looking" }
  | { is: "ready"; base: string; team: string; files: ReviewFile[] }
  | { is: "sending" }
  | { is: "sent"; kind: "pr" | "issue"; url?: string; opened: boolean; branch?: string }
  | { is: "error"; error: string };

/**
 * Send for review: what Point-and-Edit changed, and kept changes for a
 * developer to make, as a pull request on a new branch. Shows every file and
 * its diff first; nothing leaves this computer until Send.
 */
export default function ReviewDialog({ requests, onClose }: { requests: ReviewNote[]; onClose: () => void }) {
  const [stage, setStage] = useState<Stage>({ is: "looking" });
  const [ready, setReady] = useState<Extract<Stage, { is: "ready" }> | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [withRequests, setWithRequests] = useState(true);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");

  /** Changed between looking and sending: shown again, and nothing was sent. */
  const [again, setAgain] = useState<{ error: string; files: string[] } | null>(null);

  const look = useCallback(async (then?: (files: ReviewFile[], team: string) => void) => {
    const r = await ask({ action: "look" });
    if (!r.ok) return setStage({ is: "error", error: r.error });
    if (r.action !== "look") return;
    const next = { is: "ready" as const, base: r.base, team: r.team, files: r.files };
    setReady(next);
    setStage(next);
    then?.(r.files, r.team);
  }, []);
  useEffect(() => {
    void look((files, team) => {
      setPicked(new Set(files.filter((f) => !f.mixed).map((f) => f.file)));
      const first = files[0]?.file.split("/").pop()?.replace(/\.\w+$/, "");
      setTitle(`${teamLabel(team)} team: ${first ? `changes to ${first}` : "requests"}`);
    });
  }, [look]);

  const notes = withRequests ? requests : [];
  const send = async () => {
    setStage({ is: "sending" });
    setAgain(null);
    const files = (ready?.files ?? []).filter((f) => picked.has(f.file)).map(({ file, seen }) => ({ file, seen }));
    const r = await ask({ action: "send", title, note, files, requests: notes });
    if (!r.ok && r.changed) {
      const { changed, error } = r;
      // Require a fresh choice for files that changed or contain outside edits.
      return look((now) => {
        setPicked(new Set(now.filter((f) => !f.mixed && !changed.includes(f.file) && picked.has(f.file)).map((f) => f.file)));
        setAgain({ error, files: changed });
      });
    }
    if (!r.ok) return setStage({ is: "error", error: r.error });
    if (r.action === "send") setStage({ is: "sent", kind: r.kind, url: r.url, opened: r.opened, branch: r.branch });
  };

  const none = picked.size === 0 && notes.length === 0;
  const what = picked.size ? "pull request" : "issue";
  return (
    <Dialog title={stage.is === "sent" ? "Sent for review" : "Send for review"} border="border-white/20" onClose={onClose}>
      <div id="pe-dialog-text" className="mt-2 space-y-2 text-white/75">
        {stage.is === "looking" && (
          <p className="flex items-center gap-2">
            <Loader2 size={13} className="animate-spin" /> Looking at what changed…
          </p>
        )}
        {stage.is === "sending" && (
          <p className="flex items-center gap-2">
            <Loader2 size={13} className="animate-spin" /> Putting it on a branch and opening the {what}…
          </p>
        )}
        {stage.is === "error" && <p role="alert" className="text-red-300">{stage.error}</p>}
        {stage.is === "sent" && (
          <>
            <p>
              {stage.kind === "pr"
                ? `Your changes are on the branch ${stage.branch}. A developer reviews them before they reach the app.`
                : "Your requests are written up for a developer."}{" "}
              Your own copy is as it was.
            </p>
            {stage.url && (
              <a href={stage.url} target="_blank" rel="noreferrer" data-first className="inline-flex items-center gap-1 text-white/80 underline">
                {stage.opened ? `Open the ${stage.kind === "pr" ? "pull request" : "issue"}` : `Finish opening the ${stage.kind === "pr" ? "pull request" : "issue"} on GitHub`}
                <ExternalLink size={11} />
              </a>
            )}
          </>
        )}
        {stage.is === "ready" && ready && (
          <>
            {again && <p role="alert" className="text-amber-300">{again.error}</p>}
            {ready.files.length === 0 && requests.length === 0 && <p>Nothing to send yet. Change something, or keep a change, first.</p>}
            {ready.files.length > 0 && (
              <fieldset>
                <legend className="mb-1 text-white/55">
                  Changed by Point-and-Edit, for {ready.base}:
                </legend>
                <ul className="max-h-48 space-y-1 overflow-auto [scrollbar-color:#ffffff40_transparent]">
                  {ready.files.map((f) => (
                    <li key={f.file}>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={picked.has(f.file)}
                          onChange={(e) => {
                            const next = new Set(picked);
                            if (e.target.checked) next.add(f.file);
                            else next.delete(f.file);
                            setPicked(next);
                          }}
                        />
                        <span className="font-mono">{f.file}</span>
                        <span className="text-white/55">{f.status}</span>
                      </label>
                      {f.mixed && (
                        <p className="ml-5 text-white">Also has edits made outside Point-and-Edit, or already sent. They go too, so check the diff.</p>
                      )}
                      <details className="ml-5" open={again?.files.includes(f.file) || undefined}>
                        <summary className="cursor-pointer text-white/55 hover:text-white/70">Diff</summary>
                        <DiffView diff={f.diff} />
                      </details>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}
            {requests.length > 0 && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={withRequests} onChange={(e) => setWithRequests(e.target.checked)} />
                Add {requests.length} kept change{requests.length === 1 ? "" : "s"} as requests for a developer
              </label>
            )}
            <label className="block text-white/55">
              Title
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                data-first
                className="mt-1 w-full rounded-md border border-white/15 bg-white/5 px-2 py-1 text-white outline-none"
              />
            </label>
            <label className="block text-white/55">
              Note for the reviewer (optional)
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                className="mt-1 w-full resize-none rounded-md border border-white/15 bg-white/5 px-2 py-1 text-white outline-none"
              />
            </label>
            <p className="text-white/55">This pushes a new branch and opens a {what}. Your own branch and files stay as they are.</p>
          </>
        )}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={`${dialogButton} text-white/70 hover:bg-white/10`}>
          {stage.is === "sent" ? "Close" : "Cancel"}
        </button>
        {stage.is === "ready" && (
          <button
            type="button"
            onClick={() => void send()}
            disabled={none || !title.trim()}
            className={`${dialogButton} inline-flex items-center gap-1.5 bg-white text-black hover:bg-neutral-200 disabled:opacity-40`}
          >
            <GitPullRequest size={12} /> Open {what}
          </button>
        )}
      </div>
    </Dialog>
  );
}
