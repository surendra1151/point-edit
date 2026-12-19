import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Loader2, Sparkles, SquareDashed, X } from "lucide-react";
import type { ComposePlace, ComposeQuestion, ComposeResponse, ComposeSpot, Draft } from "@point-edit/core";
import { Checklist } from "../CodeChangeCard";
import { button, compose } from "./Compose";

/**
 * "New component": describe it, and the AI first asks what the description
 * leaves open (what it shows, where it goes, or whether it stays a draft).
 * Then it's drafted and checked, and placed through a reviewed change.
 */

/** Where the finished draft goes: around a spot, where you click next, or nowhere yet. */
export type Destination = ComposePlace | "pick" | "draft";

type ComposerProps = {
  /** Described already (in the command bar): what's unclear is asked right away. */
  start?: string;
  /** Set for "Add element": the draft is meant to go inside this component. */
  near?: string;
  /** Component and draft names already in use. */
  taken?: string[];
  /** The components on the page now. Read once, when asking: the answer refers to them by index. */
  spots: () => ComposeSpot[];
  /** The file of the component at a place, for the new one to be kept beside and match. */
  neighbourAt: (place: ComposePlace) => string | undefined;
  onDrafted: (draft: Draft, to: Destination) => void;
  onClose: () => void;
};

/** What's wrong with a component name, said before anything is asked. The dev server checks again. */
export function nameIssue(name: string, taken: string[] = []): string | null {
  if (!name) return null;
  if (!/^[A-Za-z0-9]+$/.test(name)) return "Use letters and numbers only, no spaces, like PricingCard.";
  if (!/^[A-Z]/.test(name)) return `Start with a capital letter: ${name[0].toUpperCase()}${name.slice(1)}.`;
  if (name.length < 2 || name.length > 41) return "Use 2 to 41 characters.";
  if (taken.includes(name)) return `${name} already exists. Pick another name.`;
  return null;
}

type Answer = { choice?: number; words?: string };
type Asked = { questions: ComposeQuestion[]; answers: Answer[] };

/** What the answers add to the description. Questions left open are the AI's to decide. */
export function detailsOf({ questions, answers }: Asked): string {
  return questions
    .flatMap((q, i) => {
      const { choice, words } = answers[i] ?? {};
      const said = words?.trim() || (choice !== undefined ? q.options[choice]?.label : "");
      return q.about !== "place" && said ? [`${q.question} ${said}`] : [];
    })
    .join("\n");
}

export function ComposerPanel({ start = "", near, taken, spots, neighbourAt, onDrafted, onClose }: ComposerProps) {
  const [description, setDescription] = useState(start);
  const [name, setName] = useState("");
  const issue = nameIssue(name.trim(), taken);
  const [busy, setBusy] = useState<string | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [result, setResult] = useState<Extract<ComposeResponse, { ok: false }> | null>(null);

  const draft = async (to: Destination, details = "") => {
    setBusy("Drafting and checking (types, React rules, safety, accessibility, review)…");
    setResult(null);
    const r = await compose({
      action: "draft",
      description,
      name: name.trim() || undefined,
      near: (typeof to === "object" && neighbourAt(to)) || near,
      details: details || undefined,
    });
    setBusy(null);
    if (r.ok && r.action === "draft") {
      onDrafted(r.draft, to);
      onClose();
    } else if (!r.ok) setResult(r);
  };
  /** Asks what's open; when nothing is, drafts straight away. */
  const submit = async () => {
    if (!description.trim() || busy || issue) return;
    setBusy("Reading your description and the page…");
    setResult(null);
    const r = await compose({ action: "ask", description, spots: spots() });
    if (r.ok && r.action === "ask") {
      if (r.place && !r.questions.length) return draft(r.place);
      // A place it already knows isn't asked again, but goes along with the answers.
      setKnown(r.place);
      setAsked({ questions: r.questions, answers: r.questions.map(() => ({})) });
    } else if (!r.ok) setResult(r);
    setBusy(null);
  };
  const started = useRef(false);
  useEffect(() => {
    if (!start || started.current) return;
    started.current = true;
    void submit();
    // Once, when the panel opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [known, setKnown] = useState<Destination | null>(null);
  const placeAt = asked?.questions.findIndex((q) => q.about === "place") ?? -1;
  const chosen = asked?.answers[placeAt]?.choice;
  const to = known ?? (chosen !== undefined ? (asked?.questions[placeAt]?.options[chosen]?.place ?? null) : null);
  const answer = (i: number, a: Answer) =>
    setAsked((q) => q && { ...q, answers: q.answers.map((old, j) => (j === i ? a : old)) });

  const startBlank = async () => {
    if (busy) return;
    if (!name.trim()) return setResult({ ok: false, error: "Give the blank component a name, like PricingCard." });
    setBusy("Starting a blank component…");
    setResult(null);
    const r = await compose({ action: "blank", name: name.trim(), near });
    setBusy(null);
    if (r.ok && r.action === "blank") {
      onDrafted(r.draft, "draft");
      onClose();
    } else if (!r.ok) setResult(r);
  };

  const status: ReactNode = (
    <div role="status">
      {busy && (
        <p className="mt-2 flex items-center gap-2 text-white/60">
          <Loader2 size={13} className="shrink-0 animate-spin" /> {busy}
        </p>
      )}
      {result && (
        <div className="mt-2 text-amber-100">
          <p>{result.error}</p>
          {result.checks && <Checklist checks={result.checks} />}
        </div>
      )}
    </div>
  );

  return (
    <section
      aria-label="New component"
      className="absolute left-4 top-24 max-h-[calc(100%-15rem)] w-[340px] overflow-auto rounded-xl border border-white/15 bg-neutral-950 p-3 text-xs text-white shadow-2xl"
    >
      <div className="flex items-center gap-2">
        <Sparkles size={14} className="text-amber-300" />
        <h2 className="flex-1 text-sm font-semibold">New component</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-white/50 hover:bg-white/10">
          <X size={13} />
        </button>
      </div>
      {asked ? (
        <>
          <p className="mt-2 line-clamp-2 text-white/50">“{description.trim()}”</p>
          {asked.questions.map((q, i) => (
            <fieldset key={i} disabled={Boolean(busy)} className="mt-3">
              <legend className="font-semibold leading-snug">{q.question}</legend>
              <div className="mt-1.5 grid gap-1">
                {q.options.map((o, j) => {
                  const on = asked.answers[i].choice === j;
                  return (
                    <label
                      key={o.label}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 ${on ? "border-amber-300/70 bg-amber-400/15" : "border-white/10 bg-white/5 hover:bg-white/10"}`}
                    >
                      <input
                        type="radio"
                        name={`pe-ask-${i}`}
                        checked={on}
                        onChange={() => answer(i, { choice: j })}
                        className="accent-amber-400"
                      />
                      {o.label}
                    </label>
                  );
                })}
                {q.about !== "place" && (
                  <input
                    aria-label={`Your own answer: ${q.question}`}
                    value={asked.answers[i].words ?? ""}
                    onChange={(e) => answer(i, { words: e.target.value })}
                    placeholder="Something else…"
                    className="rounded-md border border-white/10 bg-white/5 px-2 py-1.5 text-white outline-none placeholder:text-white/30 focus:border-amber-300/60"
                  />
                )}
              </div>
            </fieldset>
          ))}
          {/* Always in view, however many questions there are. */}
          <div className="sticky -bottom-3 -mx-3 -mb-3 mt-3 border-t border-white/10 bg-neutral-950 px-3 pb-3 pt-1">
            {status}
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => {
                  setAsked(null);
                  setResult(null);
                }}
                className={`${button} text-white/70 hover:bg-white/10 disabled:opacity-50`}
              >
                <ArrowLeft size={12} /> Back
              </button>
              <button
                type="button"
                disabled={Boolean(busy) || !to}
                title={to ? undefined : "Choose where it goes, or keep it as a draft"}
                onClick={() => to && void draft(to, detailsOf(asked))}
                className={`${button} bg-amber-400 text-black hover:bg-amber-300 disabled:opacity-50`}
              >
                <Sparkles size={12} /> {to && to !== "draft" ? "Draft and place it" : "Draft it"}
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <label className="mt-2 block text-white/60">
            Describe it
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
              }}
              rows={4}
              autoFocus
              placeholder="A pricing card with plan name, price and a Choose button, below the stats"
              className="mt-1 w-full resize-none rounded-md border border-white/15 bg-white/5 p-2 text-xs text-white outline-none placeholder:text-white/30 focus:border-amber-300/60"
            />
          </label>
          <p className="text-[11px] text-white/40">Say where it goes too, if you know. Anything unclear is asked first.</p>
          <label className="mt-2 flex items-center gap-2 text-white/60">
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. PricingCard (needed to start blank)"
              aria-invalid={issue ? true : undefined}
              aria-describedby={issue ? "pe-name-issue" : undefined}
              className={`flex-1 rounded-md border bg-white/5 px-2 py-1 font-mono text-xs text-white outline-none placeholder:text-white/30 ${issue ? "border-red-400/70" : "border-white/15"}`}
            />
          </label>
          {issue && (
            <p id="pe-name-issue" className="mt-1 text-red-300">
              {issue}
            </p>
          )}
          {status}
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={Boolean(busy || issue)}
              onClick={() => void startBlank()}
              title="An empty component you fill by dragging elements in. No AI."
              className={`${button} mr-auto text-white/70 hover:bg-white/10 disabled:opacity-50`}
            >
              <SquareDashed size={12} /> Start blank
            </button>
            <button
              type="button"
              disabled={Boolean(busy || issue) || !description.trim()}
              onClick={() => void submit()}
              className={`${button} bg-amber-400 text-black hover:bg-amber-300 disabled:opacity-50`}
            >
              <Sparkles size={12} /> Draft it
            </button>
          </div>
        </>
      )}
    </section>
  );
}
