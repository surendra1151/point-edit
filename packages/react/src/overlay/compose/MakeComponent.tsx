import { useState } from "react";
import { Component } from "lucide-react";
import { Dialog, dialogButton } from "./Dialog";

type Props = {
  parts: number;
  suggested: string;
  /** Saves an element's draft as reusable: where it was added before. */
  added?: { file: string; count: number }[];
  /** It was added there on purpose, not only something that looks the same. */
  everywhere?: boolean;
  onMake: (name: string, everywhere: boolean) => void;
  onClose: () => void;
};

/** Asks what to call a component made from what's selected, or from an element's draft. */
export function MakeComponent({ parts, suggested, added, everywhere: all = false, onMake, onClose }: Props) {
  const [name, setName] = useState(suggested);
  const [everywhere, setEverywhere] = useState(all);
  const title = added ? "Save as reusable" : "Make component";
  const count = added?.reduce((n, f) => n + f.count, 0) ?? 0;
  // "pricing card" is as good as PricingCard.
  const clean = name.replace(/[^\w ]/g, "").replace(/(?:^|[ _]+)(\w)/g, (_, c: string) => c.toUpperCase());
  const fits = /^[A-Z][A-Za-z0-9]{1,40}$/.test(clean);
  return (
    <Dialog title={title} border="border-white/20" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!fits) return;
          onClose();
          onMake(clean, everywhere && count > 0);
        }}
      >
        <p id="pe-dialog-text" className="mt-2 text-white/75">
          {added
            ? "It gets a file of its own. Change its look once, and it changes everywhere it's used. Each use keeps its own words."
            : parts > 1
            ? `The ${parts} parts become one component in a file of its own, used ${parts} times. What differs between them becomes its settings.`
            : "Its code moves to a file of its own, so you can use it again. You see the change before anything is written."}
        </p>
        <label className="mt-3 block font-semibold">
          Name
          <input
            data-first=""
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={added ? "SaveButton" : "PricingCard"}
            className="mt-1 w-full rounded-lg pe-field px-2 py-1.5 font-mono text-xs font-normal text-white placeholder:text-white/40"
          />
        </label>
        <p className="mt-1 h-4 text-white/55">{name.trim() && !fits ? "Start with a letter, then letters and numbers." : fits && clean !== name ? `It will be called ${clean}.` : ""}</p>
        {count > 0 && (
          <label className="mt-1 flex cursor-pointer items-start gap-2 rounded-lg bg-white/5 p-2">
            <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} className="mt-0.5 accent-white" />
            <span>
              <span className="font-semibold">{count > 1 ? `Also use it in the ${count} places that look the same now` : "Also use it in the place that looks the same now"}</span>
              <span className="mt-0.5 block break-words text-white/55">
                {added!.slice(0, 4).map((f) => `${f.file.split("/").pop()}${f.count > 1 ? ` (${f.count})` : ""}`).join(", ")}
                {added!.length > 4 && ` and ${added!.length - 4} more`}. You see the change first. Words and actions stay.
              </span>
            </span>
          </label>
        )}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${dialogButton} text-white/70 hover:bg-white/10`}>
            Cancel
          </button>
          <button type="submit" disabled={!fits} className={`${dialogButton} inline-flex items-center gap-1.5 bg-white text-black hover:bg-neutral-200 disabled:opacity-50`}>
            <Component size={12} /> {title}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
