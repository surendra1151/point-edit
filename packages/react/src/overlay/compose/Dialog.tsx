import { useEffect, useRef, type ReactNode } from "react";
import { POINT_EDIT } from "../../config";

type Props = {
  title: string;
  /** "alertdialog" for a warning. */
  role?: "dialog" | "alertdialog";
  border: string;
  /** What it shows now, when that changes: the focus goes to the new controls. */
  step?: string;
  onClose: () => void;
  children: ReactNode;
};

const FOCUSABLE = "button:not(:disabled), a[href], input, select, textarea";

export const dialogButton = "rounded-md px-2.5 py-1.5 font-semibold";

/** A popup over everything. The element marked `data-first` has the focus, else the first control; Tab stays inside and Escape closes. */
export function Dialog({ title, role = "dialog", border, step, onClose, children }: Props) {
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = box.current?.getRootNode() as Document | ShadowRoot | undefined;
    const before = root?.activeElement as HTMLElement | null | undefined;
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    // Without one, the first control that works: with the focus left outside, Escape wouldn't reach the dialog.
    const first = box.current?.querySelector<HTMLElement>("[data-first]:not(:disabled)") ?? box.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
  }, [step]);
  return (
    <div
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      // Above the bar at the bottom, which stays on top.
      className="fixed inset-0 grid place-items-center bg-black/60 px-4 pb-32 pt-4"
      style={{ zIndex: POINT_EDIT.zIndex + 3 }}
      onClick={onClose}
    >
      <div
        ref={box}
        role={role}
        aria-modal="true"
        aria-labelledby="pe-dialog-title"
        aria-describedby="pe-dialog-text"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // Keys stay here: Escape closes only this, and Delete doesn't start another.
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          if (e.key !== "Tab") return;
          const all = [...box.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
          const root = box.current!.getRootNode() as Document | ShadowRoot;
          const i = all.indexOf(root.activeElement as HTMLElement);
          e.preventDefault();
          all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
        }}
        className={`w-[420px] max-w-full rounded-xl border ${border} bg-neutral-950 p-4 text-xs text-white shadow-2xl`}
      >
        <h2 id="pe-dialog-title" className="text-sm font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
