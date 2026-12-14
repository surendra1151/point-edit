import { Trash2 } from "lucide-react";
import { Dialog, dialogButton } from "./Dialog";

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

export function DeleteDialog({ name, text, file, onDelete, onKeepFile, onClose }: Deletion & { onClose: () => void }) {
  const choose = (go: () => void) => () => {
    onClose();
    go();
  };
  return (
    <Dialog role="alertdialog" title={`Delete ${name}?`} border="border-red-400/40" onClose={onClose}>
      <div id="pe-dialog-text" className="mt-2 space-y-2 text-white/75">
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
        <button data-first="" type="button" onClick={onClose} className={`${dialogButton} text-white/70 hover:bg-white/10`}>
          Cancel
        </button>
        {onKeepFile && (
          <button type="button" onClick={choose(onKeepFile)} className={`${dialogButton} bg-white/10 hover:bg-white/20`}>
            Remove from page
          </button>
        )}
        <button
          type="button"
          onClick={choose(onDelete)}
          className={`${dialogButton} inline-flex items-center gap-1.5 bg-red-600 hover:bg-red-500`}
        >
          <Trash2 size={12} /> {file ? "Delete file too" : "Delete"}
        </button>
      </div>
    </Dialog>
  );
}
