import { useState } from "react";
import { Component } from "lucide-react";
import { Dialog, dialogButton } from "./Dialog";

/** Asks what to call a component made from what's selected. */
export function MakeComponent({ parts, suggested, onMake, onClose }: { parts: number; suggested: string; onMake: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(suggested);
  // "pricing card" is as good as PricingCard.
  const clean = name.replace(/[^\w ]/g, "").replace(/(?:^|[ _]+)(\w)/g, (_, c: string) => c.toUpperCase());
  const fits = /^[A-Z][A-Za-z0-9]{1,40}$/.test(clean);
  return (
    <Dialog title="Make component" border="border-white/20" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!fits) return;
          onClose();
          onMake(clean);
        }}
      >
        <p id="pe-dialog-text" className="mt-2 text-white/75">
          {parts > 1
            ? `The ${parts} parts become one component in a file of its own, used ${parts} times. What differs between them becomes its settings.`
            : "Its code moves to a file of its own, so you can use it again. You see the change before anything is written."}
        </p>
        <label className="mt-3 block font-semibold">
          Name
          <input
            data-first=""
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="PricingCard"
            className="mt-1 w-full rounded border border-white/20 bg-neutral-900 px-2 py-1.5 font-mono text-xs font-normal text-white placeholder:text-white/40"
          />
        </label>
        <p className="mt-1 h-4 text-white/55">{name.trim() && !fits ? "Start with a letter, then letters and numbers." : fits && clean !== name ? `It will be called ${clean}.` : ""}</p>
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`${dialogButton} text-white/70 hover:bg-white/10`}>
            Cancel
          </button>
          <button type="submit" disabled={!fits} className={`${dialogButton} inline-flex items-center gap-1.5 bg-amber-400 text-black hover:bg-amber-300 disabled:opacity-50`}>
            <Component size={12} /> Make component
          </button>
        </div>
      </form>
    </Dialog>
  );
}
