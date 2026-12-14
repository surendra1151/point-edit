import { useEffect, useState } from "react";
import { ExternalLink, GitPullRequest, Loader2 } from "lucide-react";
import type { Draft, ShareInfo } from "@point-edit/core";
import { compose } from "./Compose";
import { Dialog, dialogButton } from "./Dialog";

type Props = { draft: Draft; onShared: (draft: Draft) => void; onClose: () => void };

/** Says exactly what goes where before anything leaves the machine, then links to the pull request. */
export function ShareDialog({ draft, onShared, onClose }: Props) {
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [state, setState] = useState<"looking" | "ready" | "sharing" | "done">("looking");
  const [error, setError] = useState<string | null>(null);
  const { id, name } = draft;

  useEffect(() => {
    let open = true;
    void compose({ action: "share", draftId: id, look: true }).then((r) => {
      if (!open) return;
      if (r.ok && r.action === "share") {
        setInfo(r.share);
        setState("ready");
      } else setError(r.ok ? "Unexpected answer from the dev server." : r.error);
    });
    return () => {
      open = false;
    };
  }, [id]);

  const share = async () => {
    setState("sharing");
    setError(null);
    const r = await compose({ action: "share", draftId: id });
    if (r.ok && r.action === "share") {
      setInfo(r.share);
      setState("done");
      onShared(r.draft);
    } else {
      setState("ready");
      setError(r.ok ? "Unexpected answer from the dev server." : r.error);
    }
  };

  const done = state === "done" && info;
  return (
    <Dialog title={done ? `Shared ${name}` : `Share ${name}?`} border="border-white/20" onClose={onClose}>
      <div id="pe-dialog-text" aria-live="polite" className="mt-2 space-y-2 text-white/75">
        {!info && !error && (
          <p className="flex items-center gap-1.5">
            <Loader2 size={12} className="animate-spin" /> Looking at your repository…
          </p>
        )}
        {info && !done && (
          <>
            <p>
              {info.update ? "This updates the draft's branch on " : "This pushes the draft to a new branch and opens a pull request on "}
              <code className="break-words font-mono text-amber-200">{info.repo}</code>. Everyone with access to that repository can
              see it.
            </p>
            <p>Only these files go. Your own branch and changes stay as they are.</p>
            <ul className="space-y-0.5 rounded-md border border-white/10 bg-white/5 px-2 py-1.5 font-mono text-[11px]">
              {info.files.map((f) => (
                <li key={f} className="break-words">
                  {f}
                </li>
              ))}
            </ul>
            <p className="text-white/50">
              Branch <code className="font-mono">{info.branch}</code>, into <code className="font-mono">{info.base}</code>
            </p>
          </>
        )}
        {done && (
          <>
            <p>
              {info.opened
                ? "The pull request is open."
                : info.url
                  ? "The branch is pushed. Open the pull request on the next page."
                  : `The branch ${info.branch} is pushed. Open a pull request for it where your repository lives.`}{" "}
              Teammates see the draft on their canvas once they have that branch, or once it's merged.
            </p>
            {info.untracked && (
              <p className="rounded-md border border-amber-300/30 bg-amber-400/10 px-2 py-1.5 text-amber-100">
                Your own copy isn't committed. After the pull request is merged, git pull will stop at these files: delete your copy
                or commit it first.
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="break-words rounded-md border border-red-400/30 bg-red-500/10 px-2 py-1.5 text-red-100">
            {error}
          </p>
        )}
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button data-first="" type="button" onClick={onClose} className={`${dialogButton} text-white/70 hover:bg-white/10`}>
          {done || !info ? "Close" : "Cancel"}
        </button>
        {info && !done && (
          <button
            type="button"
            disabled={state === "sharing"}
            onClick={() => void share()}
            className={`${dialogButton} inline-flex items-center gap-1.5 bg-amber-400 text-black hover:bg-amber-300 disabled:opacity-60`}
          >
            {state === "sharing" ? <Loader2 size={12} className="animate-spin" /> : <GitPullRequest size={12} />}
            {info.update ? "Push update" : "Open pull request"}
          </button>
        )}
        {done && info.url && (
          <a
            href={info.url}
            target="_blank"
            rel="noreferrer"
            className={`${dialogButton} inline-flex items-center gap-1.5 bg-amber-400 text-black hover:bg-amber-300`}
          >
            <ExternalLink size={12} /> {info.opened ? "View pull request" : "Continue"}
          </a>
        )}
      </div>
    </Dialog>
  );
}
