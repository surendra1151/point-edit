import { useEffect, useRef } from "react";
import { Trash2 } from "lucide-react";

/** Deleting a component's file takes it out of the project for good, so that is asked first. */
export type Deletion = { name: string; file: string; onPage: () => void; withFile: () => void };

const button = "rounded-md px-2.5 py-1.5 font-semibold";

export function DeleteDialog({ name, file, onPage, withFile, onClose }: Deletion & { onClose: () => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const root = box.current?.getRootNode() as Document | ShadowRoot | undefined;
    const before = root?.activeElement as HTMLElement | null | undefined;
    cancel.current?.focus();
    return () => before?.focus?.();
  }, []);
  const choose = (go: () => void) => () => {
    onClose();
    go();
  };
  return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-black/60 p-4" onClick={onClose}>
      <div
        ref={box}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="pe-delete-title"
        aria-describedby="pe-delete-text"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // Keys stay here: Escape closes only this, and Delete doesn't start another.
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          if (e.key !== "Tab") return;
          const all = [...box.current!.querySelectorAll("button")];
          const root = box.current!.getRootNode() as Document | ShadowRoot;
          const i = all.indexOf(root.activeElement as HTMLButtonElement);
          e.preventDefault();
          all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
        }}
        className="w-[420px] max-w-full rounded-xl border border-red-400/40 bg-neutral-950 p-4 text-xs text-white shadow-2xl"
      >
        <h2 id="pe-delete-title" className="text-sm font-semibold">
          Delete {name}?
        </h2>
        <div id="pe-delete-text" className="mt-2 space-y-2 text-white/75">
          <p>
            You can take it off the page and keep its code, or also delete{" "}
            <code className="break-words font-mono text-amber-200">{file}</code> from your codebase.
          </p>
          <p className="rounded-md border border-red-400/30 bg-red-500/10 px-2 py-1.5 text-red-100">
            If you delete the file, you lose the component entirely. Undo brings it back only until the dev server restarts. After
            that, only a copy in Git can.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button ref={cancel} type="button" onClick={onClose} className={`${button} text-white/70 hover:bg-white/10`}>
            Cancel
          </button>
          <button type="button" onClick={choose(onPage)} className={`${button} bg-white/10 hover:bg-white/20`}>
            Remove from page
          </button>
          <button
            type="button"
            onClick={choose(withFile)}
            className={`${button} inline-flex items-center gap-1.5 bg-red-600 hover:bg-red-500`}
          >
            <Trash2 size={12} /> Delete file too
          </button>
        </div>
      </div>
    </div>
  );
}
