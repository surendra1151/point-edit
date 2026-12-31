import { Children, type ReactNode } from "react";

/** Long enough to read, and longer when there's something to press. */
const readFor = (text: string, press: boolean) => Math.min(15_000, Math.max(press ? 9000 : 5000, text.length * 70));

type Props = {
  text: string;
  /** Waiting for the person, or for work that isn't done: it stays. */
  stays?: boolean;
  at: { x: number; top: number; width: number };
  onClose: () => void;
  /** Buttons that go with it. */
  children?: ReactNode;
};

/** What just happened, on top. The line under it runs out, and then it closes; it waits while the pointer is on it. */
export function Toast({ text, stays, at, onClose, children }: Props) {
  // Something being done says so with "…".
  const busy = !stays && text.endsWith("…");
  return (
    <div
      role="status"
      key={text}
      className="pe-toast absolute z-[4] flex w-max items-center gap-3 overflow-hidden rounded-xl pe-panel py-2.5 pl-3.5 pr-2 text-xs text-white/90"
      style={{ left: at.x, top: at.top, maxWidth: at.width }}
    >
      <span className="min-w-0 flex-1">{text}</span>
      {children}
      <button type="button" onClick={onClose} aria-label="Dismiss" className="shrink-0 rounded-md px-1.5 py-0.5 text-white/55 hover:bg-white/10 hover:text-white">
        ×
      </button>
      {!stays && (
        <span
          aria-hidden="true"
          data-toast-line={busy ? "busy" : "closing"}
          onAnimationEnd={busy ? undefined : onClose}
          className={`absolute bottom-0 left-0 h-0.5 bg-white/80 ${busy ? "pe-toast-busy w-1/3" : "pe-toast-line w-full origin-left"}`}
          style={busy ? undefined : { animationDuration: `${readFor(text, Children.toArray(children).length > 0)}ms` }}
        />
      )}
    </div>
  );
}
