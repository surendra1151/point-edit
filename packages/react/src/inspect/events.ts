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

/** Ends a key's trip here: our shortcuts hear it, the app doesn't. */
export function keepKey(e: Event) {
  if (e.type === "keydown") for (const listener of [...keyListeners]) listener(e as KeyboardEvent);
  e.stopPropagation();
}

/** True when the user is typing in a field or answering a popup, so shortcuts must not fire. */
export function isTyping(e: Event): boolean {
  const target = realTarget(e);
  return (
    target instanceof HTMLElement &&
    target.closest("input, textarea, select, [contenteditable='true'], [aria-modal='true']") !== null
  );
}
