/**
 * The real event target, even when it sits inside the overlay's shadow root
 * (window listeners otherwise only see the shadow host).
 */
export function realTarget(e: Event): EventTarget | null {
  return e.composedPath()[0] ?? e.target;
}

/** True when the user is typing in a field or answering a popup, so shortcuts must not fire. */
export function isTyping(e: Event): boolean {
  const target = realTarget(e);
  return (
    target instanceof HTMLElement &&
    target.closest("input, textarea, select, [contenteditable='true'], [aria-modal='true']") !== null
  );
}
