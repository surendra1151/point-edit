import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Loader2, Sparkles, SquareDashed, X } from "lucide-react";
import type { Draft } from "@point-edit/core";
import { Checklist } from "../CodeChangeCard";
import { button, compose } from "./Compose";
import type { useChat } from "./chatStore";

/**
 * "New component": a conversation with the AI, right above the command bar
 * where you type. It asks what it still needs, then drafts and places.
 */

/** What's wrong with a component name, said before anything is asked. The dev server checks again. */
export function nameIssue(name: string, taken: string[] = []): string | null {
  if (!name) return null;
  if (!/^[A-Za-z0-9]+$/.test(name)) return "Use letters and numbers only, no spaces, like PricingCard.";
  if (!/^[A-Z]/.test(name)) return `Start with a capital letter: ${name[0].toUpperCase()}${name.slice(1)}.`;
  if (name.length < 2 || name.length > 41) return "Use 2 to 41 characters.";
  if (taken.includes(name)) return `${name} already exists. Pick another name.`;
  return null;
}

type Props = {
  chat: NonNullable<ReturnType<typeof useChat>>;
  /** Component and draft names already in use. */
  taken: string[];
  /** Folded to its title, so the cards behind it can be clicked. */
  folded: boolean;
  onFold: (folded: boolean) => void;
  /** Sends a message; null sends the last one again. */
  onSend: (text: string | null) => void;
  onBlank: (draft: Draft) => void;
  onClose: () => void;
};

export function ChatPanel({ chat, taken, folded, onFold, onSend, onBlank, onClose }: Props) {
  const { lines, replies, busy, failed, checks, near } = chat;
  const end = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // "nearest", so only the conversation scrolls, never the page. (It returns a promise in newer browsers.)
    void end.current?.scrollIntoView({ block: "nearest" });
  }, [lines.length, busy, failed, folded]);

  return (
    <section
      aria-label="New component"
      className="absolute bottom-36 left-1/2 flex max-h-[min(26rem,calc(100%-15rem))] w-[min(600px,calc(100vw-2rem))] -translate-x-1/2 flex-col rounded-xl border border-white/15 bg-neutral-950 text-xs text-white shadow-2xl"
    >
      <div className="flex shrink-0 items-center gap-2 px-3 py-2">
        <Sparkles size={14} className="text-amber-300" />
        <h2 className="flex-1 text-sm font-semibold">New component</h2>
        <button
          type="button"
          onClick={() => onFold(!folded)}
          aria-expanded={!folded}
          aria-label={folded ? "Show the conversation" : "Fold the conversation"}
          className="rounded p-1 text-white/50 hover:bg-white/10"
        >
          {folded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-white/50 hover:bg-white/10">
          <X size={13} />
        </button>
      </div>
      {!folded && (
        <div className="min-h-0 overflow-y-auto border-t border-white/10 px-3 py-2.5">
          <div role="log" aria-label="Conversation" className="grid gap-2 leading-relaxed">
            {!lines.length && (
              <p className="text-white/80">What should we add? Tell me below in your own words, and where it goes if you know.</p>
            )}
            {lines.map((l, i) => (
              <p
                key={i}
                className={
                  l.role === "user"
                    ? "max-w-[85%] justify-self-end whitespace-pre-wrap break-words rounded-lg bg-white/10 px-2.5 py-1.5"
                    : "max-w-[95%] break-words text-white/90"
                }
              >
                <span className="sr-only">{l.role === "user" ? "You: " : "AI: "}</span>
                {l.text}
              </p>
            ))}
            {busy && (
              <p className="flex items-center gap-2 text-white/50">
                <Loader2 size={13} className="shrink-0 animate-spin" /> {busy}
              </p>
            )}
            {failed && (
              <p className="text-red-300">
                {failed}{" "}
                <button type="button" onClick={() => onSend(null)} className={`${button} bg-white/10 text-white hover:bg-white/15`}>
                  Try again
                </button>
              </p>
            )}
          </div>
          {checks && <Checklist checks={checks} />}
          {replies.length > 0 && (
            <div role="group" aria-label="Suggested replies" className="mt-2 flex flex-wrap gap-1.5">
              {replies.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onSend(r)}
                  className="rounded-full border border-amber-300/40 px-2.5 py-1 text-amber-100 hover:bg-amber-400/15"
                >
                  {r}
                </button>
              ))}
            </div>
          )}
          {!lines.length && <Blank taken={taken} near={near} onBlank={onBlank} />}
          <div ref={end} />
        </div>
      )}
    </section>
  );
}

/** The way around the AI: an empty component to drag elements into. */
function Blank({ taken, near, onBlank }: { taken: string[]; near?: string; onBlank: (draft: Draft) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const issue = nameIssue(name.trim(), taken) ?? error;
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) return setError("Give the blank component a name, like PricingCard.");
    setBusy(true);
    const r = await compose({ action: "blank", name: name.trim(), near });
    setBusy(false);
    if (r.ok && r.action === "blank") onBlank(r.draft);
    else if (!r.ok) setError(r.error);
  };
  return (
    <form onSubmit={(e) => void start(e)} className="mt-3 border-t border-white/10 pt-2.5">
      <div className="flex items-center gap-2 text-white/60">
        <span>Or build it yourself, no AI:</span>
        <input
          aria-label="Name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          placeholder="PricingCard"
          aria-invalid={issue ? true : undefined}
          aria-describedby={issue ? "pe-name-issue" : undefined}
          className={`min-w-0 flex-1 rounded-md border bg-white/5 px-2 py-1 font-mono text-xs text-white outline-none placeholder:text-white/30 ${issue ? "border-red-400/70" : "border-white/15"}`}
        />
        <button
          type="submit"
          disabled={busy || Boolean(nameIssue(name.trim(), taken))}
          title="An empty component you fill by dragging elements in"
          className={`${button} text-white/70 hover:bg-white/10 disabled:opacity-50`}
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <SquareDashed size={12} />} Start blank
        </button>
      </div>
      {issue && (
        <p id="pe-name-issue" role="status" className="mt-1 text-red-300">
          {issue}
        </p>
      )}
    </form>
  );
}
