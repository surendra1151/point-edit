/**
 * Freeze: stop the page moving so moving elements can be selected and compared.
 *
 * Covers CSS animations, CSS transitions and the Web Animations API (which
 * framer-motion uses for many transform and opacity animations). Animations
 * driven frame by frame from JavaScript (requestAnimationFrame loops, R3F
 * useFrame) keep running; handling those is planned for v0.2.
 */

const STYLE_ID = "point-edit-freeze";
const FREEZE_CSS = `*, *::before, *::after {
  animation-play-state: paused !important;
  transition: none !important;
  caret-color: transparent !important;
}`;

let paused: Animation[] = [];

export function isFrozen(): boolean {
  return document.getElementById(STYLE_ID) !== null;
}

export function setFrozen(frozen: boolean): void {
  if (frozen === isFrozen()) return;
  if (frozen) {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = FREEZE_CSS;
    document.head.appendChild(style);
    paused = document.getAnimations().filter((a) => a.playState === "running");
    paused.forEach((a) => a.pause());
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
  }
}
