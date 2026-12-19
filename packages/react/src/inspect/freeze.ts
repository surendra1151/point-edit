import { POINT_EDIT } from "../config";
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

type Native = { raf: typeof requestAnimationFrame; cancel: typeof cancelAnimationFrame };

let paused: Animation[] = [];
let media: HTMLMediaElement[] = [];
let native: Native | null = null;
let held = new Map<number, FrameRequestCallback>();
// Far from the browser's own ids, so a held id is never mistaken for a real one.
let nextId = 1_000_000_000;

/** requestAnimationFrame that keeps working while the page is frozen. For the overlay's own drawing. */
export const frame = (cb: FrameRequestCallback): number =>
  native ? native.raf.call(window, cb) : requestAnimationFrame(cb);

export const cancelFrame = (id: number): void => (native ? native.cancel.call(window, id) : cancelAnimationFrame(id));

export function isFrozen(): boolean {
  return document.getElementById(STYLE_ID) !== null;
}

function holdFrames() {
  native = { raf: window.requestAnimationFrame, cancel: window.cancelAnimationFrame };
  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    held.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (!held.delete(id)) native?.cancel.call(window, id);
  };
}

function releaseFrames() {
  if (!native) return;
  const { raf, cancel } = native;
  window.requestAnimationFrame = raf;
  window.cancelAnimationFrame = cancel;
  native = null;
  const callbacks = [...held.values()];
  held = new Map();
  callbacks.forEach((cb) => raf.call(window, cb));
}

export function setFrozen(frozen: boolean): void {
  if (frozen === isFrozen()) return;
  if (frozen) {
    const style = document.createElement("style");
    style.setAttribute(POINT_EDIT.styleAttr, "");
    style.id = STYLE_ID;
    style.textContent = FREEZE_CSS;
    document.head.appendChild(style);
    paused = (document.getAnimations?.() ?? []).filter((a) => a.playState === "running");
    paused.forEach((a) => a.pause());
    media = [...document.querySelectorAll<HTMLMediaElement>("video, audio")].filter((m) => !m.paused);
    media.forEach((m) => m.pause());
    holdFrames();
  } else {
    document.getElementById(STYLE_ID)?.remove();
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
