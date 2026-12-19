/**
 * Keeps the host app from cancelling the overlay's own clicks.
 *
 * Menus and dialogs often listen on the document, in the capture phase, for a
 * click outside themselves, and stop the event when they see one. Events for
 * the overlay pass through there first, so with such a menu open the overlay's
 * buttons did nothing. While one of our events is still outside the shadow
 * root, its stopping methods do nothing; inside, they work as usual. The app
 * still hears about the click, and may close its menu as it would for any other.
 */
const GUARDED = ["pointerdown", "mousedown", "touchstart", "pointerup", "mouseup", "touchend", "click"] as const;
const METHODS = ["stopPropagation", "stopImmediatePropagation", "preventDefault"] as const;

export function shieldEvents(host: Element, shadow: ShadowRoot): () => void {
  const outside = (e: Event) => {
    if (!e.composedPath().includes(host)) return;
    for (const method of METHODS) Object.defineProperty(e, method, { configurable: true, value: () => {} });
  };
  const inside = (e: Event) => {
    for (const method of METHODS) delete (e as unknown as Record<string, unknown>)[method];
  };
  for (const type of GUARDED) {
    window.addEventListener(type, outside, true);
    shadow.addEventListener(type, inside, true);
  }
  return () => {
    for (const type of GUARDED) {
      window.removeEventListener(type, outside, true);
      shadow.removeEventListener(type, inside, true);
    }
  };
}
