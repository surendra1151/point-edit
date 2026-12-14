import { useEffect, useRef } from "react";
import { Trash2 } from "lucide-react";
import { POINT_EDIT } from "../../config";

/** Every delete is asked first: what goes, and how long it can be brought back. */
export type Deletion = {
  /** As in "Delete …?" */
  name: string;
  /** What happens, in a sentence or two. */
  text: string;
  onDelete: () => void;
  /** The component's own file, when `onDelete` deletes that too; `onKeepFile` only takes it off the page. */
  file?: string;
  onKeepFile?: () => void;
};

const button = "rounded-md px-2.5 py-1.5 font-semibold";

export function DeleteDialog({ name, text, file, onDelete, onKeepFile, onClose }: Deletion & { onClose: () => void }) {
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
    <div
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      className="fixed inset-0 grid place-items-center bg-black/60 p-4"
      style={{ zIndex: POINT_EDIT.zIndex + 3 }}
      onClick={onClose}
    >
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
            {text}
            {file && (
              <>
                {" "}
                <code className="break-words font-mono text-amber-200">{file}</code>
              </>
            )}
          </p>
          <p className="rounded-md border border-red-400/30 bg-red-500/10 px-2 py-1.5 text-red-100">
            {file && "If you delete the file, you lose the component entirely. "}
            You can undo this only until the dev server restarts. After that, it can't be undone.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button ref={cancel} type="button" onClick={onClose} className={`${button} text-white/70 hover:bg-white/10`}>
            Cancel
          </button>
          {onKeepFile && (
            <button type="button" onClick={choose(onKeepFile)} className={`${button} bg-white/10 hover:bg-white/20`}>
              Remove from page
            </button>
          )}
          <button
            type="button"
            onClick={choose(onDelete)}
            className={`${button} inline-flex items-center gap-1.5 bg-red-600 hover:bg-red-500`}
          >
            <Trash2 size={12} /> {file ? "Delete file too" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}
