import { MousePointerClick, X } from "lucide-react";
import { POINT_EDIT } from "../config";

type Props = { hasSelection: boolean; onExit: () => void };

const Key = ({ children }: { children: React.ReactNode }) => (
  <kbd className="rounded border border-white/20 bg-white/5 px-1 font-mono text-[10px] text-white/80">{children}</kbd>
);

/** Bottom bar: mode status, shortcuts and exit. */
export default function Toolbar({ hasSelection, onExit }: Props) {
  return (
    <div
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      className="fixed bottom-4 left-1/2 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-amber-400/40 bg-neutral-950/95 py-1.5 pl-3 pr-1.5 text-xs text-white shadow-2xl backdrop-blur"
      style={{ zIndex: POINT_EDIT.zIndex + 1 }}
      role="toolbar"
      aria-label="Dev Mode"
    >
      <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
        <MousePointerClick size={14} /> Dev Mode
      </span>
      <span className="hidden items-center gap-2 text-white/60 md:inline-flex">
        {hasSelection ? (
          <>
            <Key>↑</Key> parent <Key>↓</Key> child <Key>Esc</Key> deselect
          </>
        ) : (
          <>Click any element to inspect it</>
        )}
        <span className="text-white/30">·</span>
        <Key>Shift</Key>+<Key>D</Key> exit
      </span>
      <button
        type="button"
        onClick={onExit}
        aria-label="Exit Dev Mode"
        className="rounded-full p-1 text-white/60 hover:bg-white/10 hover:text-white"
      >
        <X size={14} />
      </button>
    </div>
  );
}
