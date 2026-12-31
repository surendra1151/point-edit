import { MousePointerClick, X } from "lucide-react";
import { POINT_EDIT } from "../config";

/**
 * Edit is where everything is changed. Preview is only the app, as people get
 * it; "Select" makes its parts clickable for asking about them there.
 */
export type Showing = "edit" | "preview" | "select";

export function ViewSwitch({ showing, onShow }: { showing: Showing; onShow: (showing: Showing) => void }) {
  return (
    <span role="group" aria-label="View" className="inline-flex shrink-0 rounded-lg bg-white/10 p-0.5 text-xs font-semibold">
      {(
        [
          ["edit", "Edit", "Change the page (C)"],
          ["preview", "Preview", "Use the app as it is (C)"],
        ] as const
      ).map(([value, label, title]) => {
        const on = (showing === "edit") === (value === "edit");
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            title={title}
            onClick={() => onShow(value)}
            className={`rounded-md px-2.5 py-1 ${on ? "bg-white text-black" : "text-white/65 hover:text-white"}`}
          >
            {label}
          </button>
        );
      })}
    </span>
  );
}

/** All there is of Dev Mode over a preview. */
export function PreviewBar({ showing, onShow, onExit }: { showing: Showing; onShow: (showing: Showing) => void; onExit: () => void }) {
  const selecting = showing === "select";
  return (
    <div role="toolbar" aria-label="Preview" className="fixed left-1/2 top-2 flex -translate-x-1/2 items-center gap-1 rounded-xl pe-panel p-1 text-xs text-white" {...{ [POINT_EDIT.overlayAttr]: "" }} style={{ zIndex: POINT_EDIT.zIndex }}>
      <ViewSwitch showing={showing} onShow={onShow} />
      <button
        type="button"
        aria-pressed={selecting}
        onClick={() => onShow(selecting ? "preview" : "select")}
        title="Click parts of the app to look into them or ask for a change"
        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${selecting ? "bg-white/20 text-white" : "text-white/65 hover:bg-white/10 hover:text-white"}`}
      >
        <MousePointerClick size={13} /> Select
      </button>
      {!selecting && (
        <button type="button" onClick={onExit} aria-label="Exit Dev Mode (Shift+D)" title="Exit Dev Mode (Shift+D)" className="rounded-md p-1 text-white/55 hover:bg-white/10 hover:text-white">
          <X size={13} />
        </button>
      )}
    </div>
  );
}
