import type { ReactNode } from "react";
import { Files, Layers, Palette, Plus } from "lucide-react";
import { readSaved } from "../../inspect/storage";
import { Widen } from "./panels";

/**
 * The left side of the workspace: a strip of four icons that's always there,
 * and what the chosen one opens. A second click folds it away again.
 */

export type Side = "pages" | "layers" | "add" | "styles";

const SIDES = [
  ["pages", "Pages", "Pages", "The app's pages: open one, or add one", Files],
  ["layers", "Layers", "Layers", "Everything on the page as a list: pick, order, name and lock", Layers],
  ["add", "Add element", "Add", "Add elements and components (@)", Plus],
  ["styles", "Styles", "Styles", "Your app's colors, text sizes, spacing and components", Palette],
] as const;

export const SIDE_KEY = "pe:left";
/** What was open last. The first time it's Add, where there's room for it. */
export function savedSide(able: (side: Side) => boolean): Side | null {
  const saved = readSaved(SIDE_KEY);
  if (saved === null) return window.innerWidth >= 1600 && able("add") ? "add" : null;
  return SIDES.some(([side]) => side === saved) && able(saved as Side) ? (saved as Side) : null;
}

/** Widths in px: of the strip, and with a panel open. */
export const RAIL = 56;
export const OPEN = 312;

type Props = {
  side: Side | null;
  able: (side: Side) => boolean;
  onSide: (side: Side | null) => void;
  top: number;
  height: number;
  width: number;
  children: ReactNode;
};

export function LeftPanel({ side, able, onSide, top, height, width, children }: Props) {
  return (
    <div
      className="absolute left-4 flex overflow-hidden rounded-2xl pe-panel text-xs text-white"
      style={side ? { top, height, width } : { top, width: RAIL }}
    >
      <div role="toolbar" aria-label="Panels" aria-orientation="vertical" className={`flex shrink-0 flex-col gap-1 p-1.5 ${side ? "border-r border-white/10" : ""}`} style={{ width: RAIL }}>
        {SIDES.filter(([value]) => able(value)).map(([value, name, label, title, Icon]) => (
          <button
            key={value}
            type="button"
            aria-label={name}
            aria-pressed={side === value}
            title={title}
            onClick={() => onSide(side === value ? null : value)}
            className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-medium ${side === value ? "bg-white text-black" : "text-white/65 hover:bg-white/10 hover:text-white"}`}
          >
            <Icon size={17} strokeWidth={1.75} /> {label}
          </button>
        ))}
      </div>
      {side && <div className="flex min-w-0 flex-1 flex-col">{children}</div>}
    </div>
  );
}

/** The top of a panel: what it is, and a way to fold it. */
export function PanelTitle({ title, close, onClose, children }: { title: string; close: string; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <h2 className="flex-1 text-sm font-semibold">{title}</h2>
      {children}
      <Widen part="left" />
      <button type="button" onClick={onClose} aria-label={close} title="Fold" className="rounded-md p-1 text-white/50 hover:bg-white/10 hover:text-white">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M8 4 4 8l4 4M12.5 4l-4 4 4 4" />
        </svg>
      </button>
    </div>
  );
}
