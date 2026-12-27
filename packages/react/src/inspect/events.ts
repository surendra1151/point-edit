/**
 * The real event target, even when it sits inside the overlay's shadow root
 * (window listeners otherwise only see the shadow host).
 */
export function realTarget(e: Event): EventTarget | null {
  return e.composedPath()[0] ?? e.target;
}

const keyListeners = new Set<(e: KeyboardEvent) => void>();

/**
 * Our shortcuts. Keys pressed in the overlay stop at its edge so the app's own
 * shortcuts don't see them (see shieldKeys); these listeners hear them anyway.
 */
export function onKeyDown(listener: (e: KeyboardEvent) => void): () => void {
  keyListeners.add(listener);
  window.addEventListener("keydown", listener);
  return () => {
    keyListeners.delete(listener);
    window.removeEventListener("keydown", listener);
  };
}

const drags: (() => void)[] = [];
// Added while this file loads, so it hears Escape before anything that would close what's open.
if (typeof window !== "undefined")
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !drags.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      drags.at(-1)!();
    },
    true,
  );

/** While something is dragged, Escape gives that up and does nothing else. */
export function onEscape(cancel: () => void): () => void {
  drags.push(cancel);
  return () => void drags.splice(drags.indexOf(cancel), 1);
}

/** Cmd/Ctrl+Shift+Z, or Ctrl+Y as on Windows. */
export const isRedo = (e: KeyboardEvent) => {
  const key = e.key.toLowerCase();
  return !e.altKey && (((e.metaKey || e.ctrlKey) && e.shiftKey && key === "z") || (e.ctrlKey && !e.shiftKey && key === "y"));
};

/** Ends a key's trip here: our shortcuts hear it, the app doesn't. */
export function keepKey(e: Event) {
  if (e.type === "keydown") for (const listener of [...keyListeners]) listener(e as KeyboardEvent);
  e.stopPropagation();
}

/** True when the user is typing in a field or answering a popup, so shortcuts must not fire. */
export function isTyping(e: Event): boolean {
  const target = realTarget(e);
  // A box to tick or a list to pick from has no undo of its own, so Cmd/Ctrl+Z there is ours.
  if (e instanceof KeyboardEvent && (e.metaKey || e.ctrlKey) && target instanceof HTMLElement && target.matches("select, [type='checkbox'], [type='radio']")) return target.closest("[aria-modal='true']") !== null;
  return (
    target instanceof HTMLElement &&
    target.closest("input, textarea, select, [contenteditable='true'], [aria-modal='true']") !== null
  );
}
