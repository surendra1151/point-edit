import { isOverlayNode } from "./componentInfo";
import { isTyping, keepKey } from "./events";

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
/**
 * Keyboard and clipboard events stop at the overlay's edge. Outside it their
 * target reads as a plain <div>, so an app with single-key shortcuts doesn't
 * know the user is typing: "n" in the command bar would leave the page.
 */
const PRIVATE = ["keydown", "keypress", "keyup", "copy", "cut", "paste"] as const;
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
  for (const type of PRIVATE) shadow.addEventListener(type, keepKey);
  return () => {
    for (const type of PRIVATE) shadow.removeEventListener(type, keepKey);
    for (const type of GUARDED) {
      window.removeEventListener(type, outside, true);
      shadow.removeEventListener(type, inside, true);
    }
  };
}

/**
 * While Dev Mode is open, keys pressed on the page are for Dev Mode, as clicks
 * are: the app's shortcuts wait. Typing in one of the app's fields still works.
 */
export function holdKeys(): () => void {
  const hold = (e: KeyboardEvent) => {
    if (!isOverlayNode(e.target) && !isTyping(e)) keepKey(e);
  };
  document.addEventListener("keydown", hold, true);
  return () => document.removeEventListener("keydown", hold, true);
}
