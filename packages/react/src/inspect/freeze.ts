import { POINT_EDIT } from "../config";
import { onPageChange, pageDocument, pageWindow } from "./page";
/**
 * Freeze: stop the page moving so moving elements can be selected and compared.
 *
 * Covers CSS animations and transitions, the Web Animations API (which
 * framer-motion uses for many transform and opacity animations), videos, and
 * loops driven by requestAnimationFrame (React Three Fiber's useFrame, canvas
 * charts, JavaScript tweens): while frozen, the page's frame callbacks are
 * held and run on the first frame after unfreezing. The overlay keeps drawing
 * through `frame`, which always reaches the browser's own scheduler.
 *
 * A loop that saved its own reference to requestAnimationFrame before the
 * freeze keeps running, and clocks keep counting, so time-based animations
 * jump ahead when they resume.
 */

const STYLE_ID = "point-edit-freeze";
const FREEZE_CSS = `*, *::before, *::after {
  animation-play-state: paused !important;
  transition: none !important;
  caret-color: transparent !important;
}`;

type Native = { win: Window; raf: typeof requestAnimationFrame; cancel: typeof cancelAnimationFrame };

let paused: Animation[] = [];
let media: HTMLMediaElement[] = [];
let native: Native | null = null;
let held = new Map<number, FrameRequestCallback>();
// Far from the browser's own ids, so a held id is never mistaken for a real one.
let nextId = 1_000_000_000;

/** requestAnimationFrame that keeps working while the page is frozen. For the overlay's own drawing. */
export const frame = (cb: FrameRequestCallback): number =>
  native?.win === window ? native.raf.call(window, cb) : requestAnimationFrame(cb);

export const cancelFrame = (id: number): void => (native?.win === window ? native.cancel.call(window, id) : cancelAnimationFrame(id));

export function isFrozen(): boolean {
  return pageDocument().getElementById(STYLE_ID) !== null;
}

function holdFrames() {
  const win = pageWindow();
  native = { win, raf: win.requestAnimationFrame, cancel: win.cancelAnimationFrame };
  win.requestAnimationFrame = (cb) => {
    const id = nextId++;
    held.set(id, cb);
    return id;
  };
  win.cancelAnimationFrame = (id) => {
    if (!held.delete(id)) native?.cancel.call(win, id);
  };
}

function releaseFrames() {
  if (!native) return;
  const { win, raf, cancel } = native;
  win.requestAnimationFrame = raf;
  win.cancelAnimationFrame = cancel;
  native = null;
  const callbacks = [...held.values()];
  held = new Map();
  callbacks.forEach((cb) => raf.call(win, cb));
}

export function setFrozen(frozen: boolean): void {
  if (frozen === isFrozen()) return;
  const page = pageDocument();
  if (frozen) {
    const style = page.createElement("style");
    style.setAttribute(POINT_EDIT.styleAttr, "");
    style.id = STYLE_ID;
    style.textContent = FREEZE_CSS;
    page.head.appendChild(style);
    paused = (page.getAnimations?.() ?? []).filter((a) => a.playState === "running");
    paused.forEach((a) => a.pause());
    media = [...page.querySelectorAll<HTMLMediaElement>("video, audio")].filter((m) => !m.paused);
    media.forEach((m) => m.pause());
    holdFrames();
  } else {
    page.getElementById(STYLE_ID)?.remove();
    paused.forEach((a) => {
      // An animation removed while frozen throws on play(); it no longer matters.
      try {
        a.play();
      } catch {
        /* ignore */
      }
    });
    paused = [];
    media.forEach((m) => void m.play()?.catch(() => {}));
    media = [];
    releaseFrames();
  }
}

// The page looked at next is as still as the one before it.
onPageChange(() => {
  if (!isFrozen()) return;
  setFrozen(false);
  return () => setFrozen(true);
});
