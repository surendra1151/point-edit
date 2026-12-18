import { useEffect, useRef, useState } from "react";
import { Trash2, TriangleAlert, X } from "lucide-react";
import type { PlacePosition } from "@point-edit/core";

/**
 * What you can do with a card without dragging: put another component beside
 * or inside it, replace it with another component, or copy or move an
 * element into a component you pick. Every choice ends in a reviewed plan.
 */

export type CardAction = "add" | "bring" | "replace" | "copy" | "move";
export type Pick = { key: string; label: string; draft: boolean; places: [PlacePosition, string][] };
export type CardChoice = { action: CardAction; key: string; position: PlacePosition; request?: string };

const TITLE: Record<CardAction, string> = {
  add: "Add beside…",
  bring: "Move here…",
  replace: "Replace with…",
  copy: "Copy to…",
  move: "Move to…",
};
const SUBMIT: Record<CardAction, string> = { add: "Add", bring: "Move", replace: "Replace", copy: "Copy", move: "Move" };

type Props = {
  label: string;
  at: { x: number; y: number };
  actions: CardAction[];
  /** Components that can go beside or in place of the card (drafts and the page's own). */
  components: Pick[];
  /** Components an element can go into; their `places` say where. */
  targets: Pick[];
  /** Where something can go around this card. */
  places: [PlacePosition, string][];
  onChoose: (choice: CardChoice) => void;
  onNew: () => void;
  /** Missing for the page's root, which can't go. */
  onDelete?: () => void;
  onClose: () => void;
};

const field = "mt-0.5 w-full rounded-md border border-white/15 bg-neutral-900 px-1.5 py-1 text-xs text-white";

export default function CardMenu({ label, at, actions, components, targets, places, onChoose, onNew, onDelete, onClose }: Props) {
  const [action, setAction] = useState(actions[0]);
  // "bring" moves a component that's already on the page to this card: its use moves, nothing is added.
  const around = action === "add" || action === "replace" || action === "bring";
  // An element is moved inside the page or copied into a draft; a draft isn't part of the page yet.
  const options =
    action === "bring"
      ? components.filter((c) => !c.draft && c.label !== label)
      : around
        ? components
        : action === "move"
          ? targets.filter((t) => !t.draft)
          : targets;
  const [key, setKey] = useState("");
  const picked = options.find((o) => o.key === key) ?? options[0];
  const spots = around ? places : (picked?.places ?? []);
  const [position, setPosition] = useState<PlacePosition>("after");
  const spot = spots.some(([p]) => p === position) ? position : spots[spots.length - 1]?.[0];
  const [request, setRequest] = useState("");
  const first = useRef<HTMLButtonElement | null>(null);
  useEffect(() => first.current?.focus(), []);

  const group = (draft: boolean, title: string) => {
    const list = options.filter((o) => o.draft === draft);
    return list.length ? (
      <optgroup label={title}>
        {list.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </optgroup>
    ) : null;
  };

  return (
    <div
      role="dialog"
      aria-label={`Actions for ${label}`}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
      className="absolute w-[270px] rounded-xl border border-white/15 bg-neutral-950/95 p-3 text-xs text-white shadow-2xl backdrop-blur"
      style={{
        left: Math.max(8, Math.min(at.x, window.innerWidth - 290)),
        top: Math.max(8, Math.min(at.y, window.innerHeight - 330)),
      }}
    >
      <div className="flex items-center gap-2">
        <p className="flex-1 truncate font-semibold">{label}</p>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-white/50 hover:bg-white/10">
          <X size={12} />
        </button>
      </div>
      <div role="group" aria-label="Action" className="mt-2 grid grid-cols-2 gap-1">
        {actions.map((a, i) => (
          <button
            key={a}
            ref={i === 0 ? first : undefined}
            type="button"
            aria-pressed={action === a}
            onClick={() => setAction(a)}
            className={`rounded-md px-2 py-1 font-semibold ${action === a ? "bg-amber-400 text-black" : "bg-white/10 hover:bg-white/15"}`}
          >
            {TITLE[a]}
          </button>
        ))}
      </div>
      {picked ? (
        <>
          <label className="mt-2 block text-white/60">
            Component
            <select value={picked.key} onChange={(e) => setKey(e.target.value)} className={field}>
              {group(true, "Drafts")}
              {group(false, "On this page")}
            </select>
          </label>
          {action !== "replace" && (
            <label className="mt-2 block text-white/60">
              Where
              <select value={spot} onChange={(e) => setPosition(e.target.value as PlacePosition)} className={field}>
                {spots.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
          )}
          {action === "copy" && (
            <label className="mt-2 block text-white/60">
              Adapt it with AI (optional)
              <input
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                placeholder="e.g. use the project's name"
                className={field}
              />
            </label>
          )}
        </>
      ) : (
        <p className="mt-2 text-white/60">There's no other component to pick yet.</p>
      )}
      {picked && action !== "copy" && (
        <p role="note" className="mt-2 flex gap-1.5 rounded-md bg-amber-400/10 px-2 py-1.5 leading-snug text-amber-200">
          <TriangleAlert size={12} className="mt-0.5 shrink-0" />
          <span>
            {action === "add" && !picked.draft
              ? `This adds a second ${picked.label}; the one already on the page stays. To move it instead, use Move here. `
              : ""}
            This changes the page's layout and can break it. You see the diff and a layout check before anything is written.
          </span>
        </p>
      )}
      <div className="mt-3 flex items-center justify-between gap-2">
        {around ? (
          <button type="button" onClick={onNew} className="rounded-md px-1.5 py-1 font-semibold text-white/70 hover:bg-white/10">
            New component…
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled={!picked || (action !== "replace" && !spot)}
          onClick={() => onChoose({ action, key: picked.key, position: spot ?? "after", request: request.trim() || undefined })}
          className="rounded-md bg-amber-400 px-2.5 py-1 font-semibold text-black hover:bg-amber-300 disabled:opacity-50"
        >
          {action === "add" && picked && !picked.draft ? "Add a copy" : SUBMIT[action]}
        </button>
      </div>
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          className="mt-2 flex w-full items-center gap-1.5 border-t border-white/10 px-1.5 pb-0.5 pt-2.5 font-semibold text-red-300 hover:text-red-200"
        >
          <Trash2 size={12} /> Delete {label}
        </button>
      )}
    </div>
  );
}
