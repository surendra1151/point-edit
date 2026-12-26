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
/**
 * An open dialog keeps the keyboard inside itself: when focus goes elsewhere it
 * takes it back, so nothing could be typed in Dev Mode. The app doesn't hear
 * of focus in the overlay; the overlay itself gets a copy that stays inside.
 */
const FOCUS = ["focusin", "focusout", "focus", "blur"] as const;
const DIALOG = "dialog, [role='dialog'], [role='alertdialog'], [aria-modal='true']";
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

  const focus = (e: Event) => {
    const { type, relatedTarget } = e as FocusEvent;
    if (e.composedPath().includes(host)) {
      const target = e.composedPath()[0];
      // Our own copy never leaves the shadow root, so this is the browser's.
      e.stopImmediatePropagation();
      const other = relatedTarget instanceof Node && relatedTarget.getRootNode() === shadow ? relatedTarget : null;
      target.dispatchEvent(new FocusEvent(type, { bubbles: type.startsWith("focus") && type !== "focus", relatedTarget: other }));
    } else if (relatedTarget === host) {
      // Leaving one of the app's fields for Dev Mode: a dialog isn't told, anything else hears it lost focus to nothing.
      if (e.target instanceof Element && e.target.closest(DIALOG)) e.stopImmediatePropagation();
      else Object.defineProperty(e, "relatedTarget", { configurable: true, value: null });
    }
  };
  for (const type of FOCUS) window.addEventListener(type, focus, true);

  // Dialogs also switch off everything beside them. Dev Mode stays on.
  const revive = () => {
    for (const name of ["inert", "aria-hidden"]) if (host.hasAttribute(name)) host.removeAttribute(name);
  };
  const watch = new MutationObserver(revive);
  watch.observe(host, { attributes: true, attributeFilter: ["inert", "aria-hidden"] });
  revive();

  return () => {
    watch.disconnect();
    for (const type of FOCUS) window.removeEventListener(type, focus, true);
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
