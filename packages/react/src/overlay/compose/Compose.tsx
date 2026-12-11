import { useCallback, useEffect, useState } from "react";
import { ArrowRightToLine, FilePlus2, Link2, Loader2, Plus, Sparkles, Trash2, X } from "lucide-react";
import type { ComposeEnd, ComposeRequest, ComposeResponse, Draft, PlacePosition, WireBehaviour } from "@point-edit/core";
import { runtimeConfig } from "../../config";
import { Checklist } from "../CodeChangeCard";
import DraftPreview from "./DraftPreview";

/**
 * Compose on the canvas: describe a component and the AI drafts it (checked
 * like any code change), it shows up as a live card, you revise it in words,
 * and you link it: drag its handle onto a component or element card (or use
 * "Link to selected") to place it there or wire an element to it. Every link
 * becomes a reviewed plan; nothing is written before you confirm.
 */

export const DRAFT_W = 340;
export const DRAFT_GAP = 32;

export async function compose(body: ComposeRequest): Promise<ComposeResponse> {
  const endpoint = runtimeConfig().composeEndpoint;
  if (!endpoint) return { ok: false, error: "Composing needs the Vite dev server (@point-edit/vite-plugin) with AI on." };
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (
      ((await res.json().catch(() => null)) as ComposeResponse | null) ?? {
        ok: false,
        error: `The dev server answered ${res.status}.`,
      }
    );
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

/** A link's end with a name to show. */
export type End = ComposeEnd & { label: string; draft?: boolean; element?: boolean };

export type DraftEntry = Draft & { revision: number; intent?: End };

const INTENTS_KEY = "pe:draft-intents";
function storedIntents(): Record<string, End> {
  try {
    return JSON.parse(sessionStorage.getItem(INTENTS_KEY) ?? "{}") as Record<string, End>;
  } catch {
    return {};
  }
}
function storeIntent(id: string, intent: End) {
  try {
    sessionStorage.setItem(INTENTS_KEY, JSON.stringify({ ...storedIntents(), [id]: intent }));
  } catch {
    // Storage can be blocked; the intent just won't survive a reload.
  }
}

/** Drafts the dev server holds; survives the overlay closing and reopening (not a server restart). */
export function useDrafts(version = 0) {
  const [drafts, setDrafts] = useState<DraftEntry[]>([]);
  useEffect(() => {
    if (!runtimeConfig().composeEndpoint) return;
    void compose({ action: "list" }).then((r) => {
      if (!(r.ok && r.action === "list")) return;
      // Keep intents and revisions for drafts we already show.
      setDrafts((old) =>
        r.drafts.map((d) => {
          const had = old.find((o) => o.id === d.id);
          return { ...d, revision: had?.revision ?? Date.now(), intent: had?.intent ?? storedIntents()[d.id] };
        }),
      );
    });
  }, [version]);
  const upsert = useCallback((draft: Draft, intent?: End) => {
    if (intent) storeIntent(draft.id, intent);
    setDrafts((list) => {
      const old = list.find((d) => d.id === draft.id);
      const entry: DraftEntry = { ...draft, revision: Date.now(), intent: intent ?? old?.intent };
      return old ? list.map((d) => (d.id === draft.id ? entry : d)) : [...list, entry];
    });
  }, []);
  const remove = useCallback((ids: string[]) => {
    setDrafts((list) => list.filter((d) => !ids.includes(d.id)));
    ids.forEach((draftId) => void compose({ action: "discard", draftId }));
  }, []);
  return { drafts, upsert, remove };
}

const button = "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold";

type ComposerProps = {
  /** Set for "Add element": the draft is meant to go inside this component. */
  into: End | null;
  near?: string;
  onDrafted: (draft: Draft, intent?: End) => void;
  onClose: () => void;
};

/** Describe a new component. The draft lands on the canvas when it has passed the checks. */
export function ComposerPanel({ into, near, onDrafted, onClose }: ComposerProps) {
  const [description, setDescription] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Extract<ComposeResponse, { ok: false }> | null>(null);

  const submit = async () => {
    if (!description.trim() || busy) return;
    setBusy(true);
    setResult(null);
    const r = await compose({ action: "draft", description, name: name.trim() || undefined, near });
    setBusy(false);
    if (r.ok && r.action === "draft") {
      onDrafted(r.draft, into ?? undefined);
      onClose();
    } else if (!r.ok) setResult(r);
  };

  return (
    <section
      aria-label={into ? `Add to ${into.label}` : "New component"}
      className="absolute left-4 top-24 w-[340px] rounded-xl border border-white/15 bg-neutral-950/95 p-3 text-xs text-white shadow-2xl backdrop-blur"
    >
      <div className="flex items-center gap-2">
        <Sparkles size={14} className="text-amber-300" />
        <h2 className="flex-1 text-sm font-semibold">{into ? `Add to ${into.label}` : "New component"}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-white/50 hover:bg-white/10">
          <X size={13} />
        </button>
      </div>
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
          placeholder={
            into
              ? "A stats row with deploys, errors and uptime"
              : "A pricing card with plan name, price, features and a Choose button"
          }
          className="mt-1 w-full resize-none rounded-md border border-white/15 bg-white/5 p-2 text-xs text-white outline-none placeholder:text-white/30 focus:border-amber-300/60"
        />
      </label>
      <label className="mt-1 flex items-center gap-2 text-white/60">
        Name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Optional, e.g. PricingCard"
          className="flex-1 rounded-md border border-white/15 bg-white/5 px-2 py-1 font-mono text-xs text-white outline-none placeholder:text-white/30"
        />
      </label>
      {busy && (
        <p className="mt-2 flex items-center gap-2 text-white/60">
          <Loader2 size={13} className="animate-spin" /> Drafting and checking (types, React rules, safety, accessibility,
          review)…
        </p>
      )}
      {result && (
        <div className="mt-2 text-amber-100">
          <p>{result.error}</p>
          {result.checks && <Checklist checks={result.checks} />}
        </div>
      )}
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          disabled={busy || !description.trim()}
          onClick={() => void submit()}
          className={`${button} bg-amber-400 text-black hover:bg-amber-300 disabled:opacity-50`}
        >
          <Sparkles size={12} /> Draft it
        </button>
      </div>
    </section>
  );
}

type DraftCardProps = {
  draft: DraftEntry;
  x: number;
  y: number;
  background: string;
  /** A selected card that can be linked to (shown as "Link to …"). */
  linkTarget: End | null;
  onRevised: (draft: Draft) => void;
  onDiscard: () => void;
  onCreate: () => void;
  onLinkTo: (target: End) => void;
  onStartDrag: (e: React.PointerEvent) => void;
};

export function DraftCard({
  draft,
  x,
  y,
  background,
  linkTarget,
  onRevised,
  onDiscard,
  onCreate,
  onLinkTo,
  onStartDrag,
}: DraftCardProps) {
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const revise = async () => {
    if (!request.trim() || busy) return;
    setBusy(true);
    setError(null);
    const r = await compose({ action: "revise", draftId: draft.id, request });
    setBusy(false);
    if (r.ok && r.action === "revise") {
      onRevised(r.draft);
      setRequest("");
    } else if (!r.ok) setError(r.error);
  };

  const failed = draft.checks.filter((c) => c.status === "fail").length;
  return (
    <article
      aria-label={`Draft ${draft.name}`}
      data-card={`draft:${draft.id}`}
      data-draft={draft.id}
      className="absolute flex flex-col overflow-visible rounded-xl border-2 border-dashed border-amber-300/70 bg-neutral-900 shadow-xl"
      style={{ left: x, top: y, width: DRAFT_W }}
    >
      <header className="flex items-center gap-1.5 border-b border-white/10 px-2.5 py-1.5 text-xs">
        <span className="rounded bg-amber-400/20 px-1 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
          Draft
        </span>
        <span className="truncate font-mono font-medium">{draft.name}</span>
        <span className="ml-auto truncate text-[10px] text-white/40">{draft.file}</span>
      </header>
      <div className="overflow-hidden">
        <DraftPreview draft={draft} revision={draft.revision} width={DRAFT_W - 4} maxHeight={260} background={background} />
      </div>
      <div className="space-y-1.5 border-t border-white/10 p-2 text-[11px]">
        <p className="text-white/80">{draft.summary}</p>
        <Checklist checks={draft.checks} reviewed={draft.review.verdict} />
        {failed > 0 && <p className="text-red-200">{failed} check(s) failed.</p>}
        {draft.intent && <p className="text-white/50">Meant to go inside {draft.intent.label}.</p>}
        <label className="flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1">
          {busy ? <Loader2 size={12} className="animate-spin text-white/50" /> : <Sparkles size={12} className="text-white/40" />}
          <input
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void revise();
            }}
            disabled={busy}
            aria-label={`Change ${draft.name}`}
            placeholder="Change it… (e.g. make it denser)"
            className="flex-1 bg-transparent text-[11px] text-white outline-none placeholder:text-white/30"
          />
        </label>
        {error && <p className="text-amber-100">{error}</p>}
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {draft.intent && (
            <button
              type="button"
              onClick={() => onLinkTo(draft.intent!)}
              className={`${button} bg-amber-400 text-black hover:bg-amber-300`}
            >
              <ArrowRightToLine size={12} /> Add to {draft.intent.label}
            </button>
          )}
          {linkTarget && !("draftId" in linkTarget && linkTarget.draftId === draft.id) && (
            <button type="button" onClick={() => onLinkTo(linkTarget)} className={`${button} bg-white/10 hover:bg-white/15`}>
              <Link2 size={12} /> Link to {linkTarget.label}
            </button>
          )}
          <button
            type="button"
            onClick={onCreate}
            className={`${button} text-white/70 hover:bg-white/10`}
            title="Write it as a new file without using it yet"
          >
            <FilePlus2 size={12} /> Create file
          </button>
          <button
            type="button"
            onClick={onDiscard}
            className={`${button} ml-auto text-white/50 hover:bg-white/10`}
            aria-label={`Discard ${draft.name}`}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
      <button
        type="button"
        aria-label={`Drag to link ${draft.name}`}
        title="Drag onto a card to place or wire it"
        onPointerDown={onStartDrag}
        className="absolute -right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-crosshair items-center justify-center rounded-full border-2 border-amber-300 bg-neutral-900 text-amber-300 hover:bg-amber-400 hover:text-black"
      >
        <Plus size={12} />
      </button>
    </article>
  );
}

export type LinkChoice =
  { mode: "place"; position: PlacePosition } | { mode: "wire"; behaviour: WireBehaviour; request?: string };

type LinkMenuProps = {
  source: End;
  target: End;
  at: { x: number; y: number };
  onChoose: (choice: LinkChoice) => void;
  onClose: () => void;
};

/** Where a link goes: placed around the target, or wired to it (an element that shows or opens the component). */
export function LinkMenu({ source, target, at, onChoose, onClose }: LinkMenuProps) {
  const [extra, setExtra] = useState("");
  const intoDraft = "draftId" in target;
  const places: [PlacePosition, string][] = intoDraft
    ? [
        ["inside-start", "At the top"],
        ["inside-end", "At the bottom"],
      ]
    : [
        ["before", "Before it"],
        ["after", "After it"],
        ["inside-start", "Inside, first"],
        ["inside-end", "Inside, last"],
      ];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const left = Math.min(at.x, window.innerWidth - 300);
  const top = Math.min(at.y, window.innerHeight - 300);
  return (
    <div
      role="dialog"
      aria-label={`Link ${source.label} to ${target.label}`}
      className="fixed w-[280px] rounded-xl border border-white/15 bg-neutral-950/95 p-3 text-xs text-white shadow-2xl backdrop-blur"
      style={{ left, top }}
    >
      <div className="flex items-center gap-2">
        <Link2 size={13} className="text-amber-300" />
        <p className="flex-1 font-semibold">
          {source.label} → {target.label}
        </p>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-white/50 hover:bg-white/10">
          <X size={12} />
        </button>
      </div>
      <p className="mt-2 text-[10px] font-semibold uppercase tracking-wide text-white/40">Place it</p>
      <div className="mt-1 grid grid-cols-2 gap-1">
        {places.map(([position, label]) => (
          <button
            key={position}
            type="button"
            onClick={() => onChoose({ mode: "place", position })}
            className="rounded-md bg-white/5 px-2 py-1.5 text-left hover:bg-white/15"
          >
            {label}
          </button>
        ))}
      </div>
      {!intoDraft && (
        <>
          <p className="mt-3 text-[10px] font-semibold uppercase tracking-wide text-white/40">Wire it (AI)</p>
          <input
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            placeholder="Optional detail, e.g. pass the plan name"
            aria-label="Detail for wiring"
            className="mt-1 w-full rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] outline-none placeholder:text-white/30"
          />
          <div className="mt-1 grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => onChoose({ mode: "wire", behaviour: "toggle", request: extra || undefined })}
              className="rounded-md bg-white/5 px-2 py-1.5 text-left hover:bg-white/15"
            >
              Show it on click
            </button>
            <button
              type="button"
              onClick={() => onChoose({ mode: "wire", behaviour: "dialog", request: extra || undefined })}
              className="rounded-md bg-white/5 px-2 py-1.5 text-left hover:bg-white/15"
            >
              Open in a dialog
            </button>
          </div>
        </>
      )}
    </div>
  );
}
