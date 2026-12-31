import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Loader2, SquareDashed } from "lucide-react";
import type { Draft } from "@point-edit/core";
import { Checklist } from "../CodeChangeCard";
import { button, compose } from "./Compose";
import type { useChat } from "./chatStore";

/**
 * The conversation about a new component, shown inside the command bar, right
 * above where you type. The AI asks what it still needs, then drafts and places.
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
  /** Folded to the AI's last line. Without `onFold` it stays that way: a diff or a pick needs the room. */
  folded: boolean;
  onFold?: (folded: boolean) => void;
  /** Sends a message; null sends the last one again. */
  onSend: (text: string | null) => void;
  onBlank: (draft: Draft) => void;
  onClose: () => void;
};

export function Conversation({ chat, taken, folded, onFold, onSend, onBlank, onClose }: Props) {
  const { lines, replies, busy, failed, checks, near } = chat;
  const end = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // "nearest", so only the conversation scrolls, never the page. (It returns a promise in newer browsers.)
    void end.current?.scrollIntoView({ block: "nearest" });
  }, [lines.length, busy, failed, folded]);
  const last = busy ?? lines.filter((l) => l.role === "assistant").at(-1)?.text;

  return (
    <section aria-label="New component" className={`relative text-xs ${folded ? "" : "mb-1.5 mt-1 border-y border-white/10"}`}>
      <div className={`absolute right-0 z-10 flex ${folded ? "-top-0.5" : "top-1"} rounded-md bg-neutral-950`}>
        {onFold && (
          <button
            type="button"
            onClick={() => onFold(!folded)}
            aria-expanded={!folded}
            aria-label={folded ? "Show the conversation" : "Fold the conversation"}
            className="rounded p-1 text-white/50 hover:bg-white/10 hover:text-white"
          >
            {folded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        )}
        <button type="button" onClick={onClose} className="rounded px-1.5 py-0.5 text-[11px] text-white/50 hover:bg-white/10 hover:text-white">
          End chat
        </button>
      </div>
      {folded ? (
        <p className="truncate pr-24 leading-5 text-white/60">{last}</p>
      ) : (
        <div className="max-h-[min(16rem,40vh)] overflow-y-auto [scrollbar-color:#ffffff40_transparent] py-2">
          <div role="log" aria-label="Conversation" className="grid gap-1.5 pr-24 leading-relaxed">
            {!lines.length && (
              <p className="text-white/90">What should we add? Say it in your own words, and where it goes if you know.</p>
            )}
            {lines.map((l, i) => (
              <p key={i} className={`whitespace-pre-wrap break-words ${l.role === "user" ? "text-white/55" : "text-white/90"}`}>
                <span className={`mr-1.5 font-semibold ${l.role === "user" ? "" : "text-white"}`}>
                  {l.role === "user" ? "You" : "AI"}
                </span>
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
                  className="rounded-md border border-white/40 px-2 py-0.5 text-white hover:bg-white/15"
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
    <form onSubmit={(e) => void start(e)} className="mt-2">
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
          className={`min-w-0 flex-1 rounded-md border bg-white/5 px-2 py-1 font-mono text-xs text-white outline-none placeholder:text-white/55 ${issue ? "border-red-400/70" : "border-white/15"}`}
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
