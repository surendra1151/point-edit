/**
 * The page Dev Mode looks at: the app's own, or the same app in a frame as
 * wide as a phone. Everything that reads or measures the page asks here, so
 * selecting and editing work the same in both.
 */

/** Marks the frame, so the Dev Mode inside it stays off. */
export const FRAME_ATTR = "data-pe-frame";

/** The frame's page as it was picked: one that has loaded itself anew isn't it any more. */
let inFrame: Document | null = null;

export const pageDocument = (): Document => inFrame ?? document;
export const pageWindow = (): Window & typeof globalThis => (inFrame?.defaultView as (Window & typeof globalThis) | null) ?? window;
/** The page is another one than Dev Mode is drawn on. */
export const isFramed = () => inFrame !== null;

/** Called right before another page is looked at; what it gives back is called once it is. */
type Watcher = () => (() => void) | void;
const watchers = new Set<Watcher>();
const early = new Set<Watcher>();
const listeners = new Set<() => void>();

/** `first`: before the others, for what they count on. */
export function onPageChange(watcher: Watcher, first = false): () => void {
  const list = first ? early : watchers;
  list.add(watcher);
  return () => void list.delete(watcher);
}

/** Looks at the page in a frame, or back at the app's own. */
export function lookAtPage(frame: HTMLIFrameElement | null) {
  const next = frame?.contentDocument ?? null;
  if (next === inFrame) return;
  // What they remember of the old page comes before anything on it is cleaned up.
  const after = [...watchers].map((w) => w());
  const clean = [...early].map((w) => w());
  inFrame = next;
  for (const go of [...clean, ...after]) go?.();
  listeners.forEach((l) => l());
}

/** Called once another page is looked at. */
export const listenToPage = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Whether this is the app inside such a frame. */
export function inPreviewFrame(): boolean {
  try {
    return Boolean(window.frameElement?.hasAttribute(FRAME_ATTR));
  } catch {
    // Someone else's frame.
    return false;
  }
}

// Elements and rules of another page aren't `instanceof` this one's classes.
export const isElement = (n: unknown): n is Element => (n as Node | null)?.nodeType === 1;
export const isHtml = (n: unknown): n is HTMLElement => isElement(n) && "offsetWidth" in n;
export const isKind = (thing: unknown, name: string) => Object.prototype.toString.call(thing) === `[object ${name}]`;

const sheetIds = new WeakMap<CSSStyleSheet, number>();
let sheetCount = 0;
/**
 * Changes when the page's stylesheets do. A dev server replaces the whole
 * sheet, so each one is told apart: Tailwind keeps all its classes in one
 * layer, and counting the outer rules would miss a new one.
 */
export function sheetsKey(page: Document = pageDocument()): string {
  return [...page.styleSheets]
    .map((sheet) => {
      if (!sheetIds.has(sheet)) sheetIds.set(sheet, ++sheetCount);
      let rules = "x";
      try {
        rules = String(sheet.cssRules.length);
      } catch {
        // Another site's can't be read.
      }
      return `${sheetIds.get(sheet)}:${rules}`;
    })
    .join("|");
}
