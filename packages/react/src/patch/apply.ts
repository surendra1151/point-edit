import { isHtml } from "../inspect/page";
import type { Patch, PatchOp } from "@point-edit/core";
import { ownText } from "../inspect/notes";

/**
 * Applies a validated patch to live elements and records how to undo it.
 * Every op stores its inverse (addClass ↔ removeClass, the previous inline
 * value, the previous text), so undo restores the DOM exactly.
 *
 * React stays in charge: these are DOM edits for previewing. If React
 * re-renders the element with new props, the preview may be overwritten;
 * re-applying after renders is planned for v0.2.
 */

type Undo = () => void;

export type AppliedPatch = {
  /** Put the page back as it was before the patch. */
  revert(): void;
  /** Apply the patch again after a revert (the before/after toggle). */
  reapply(): void;
  readonly applied: boolean;
};

/** Inline properties a preview put on an element. The app's code has none of them. */
const ours = new WeakMap<Element, Set<string>>();
const NONE: ReadonlySet<string> = new Set();
export const previewed = (el: Element): ReadonlySet<string> => ours.get(el) ?? NONE;

const inlineOf = (el: HTMLElement) => Array.from({ length: el.style.length }, (_, i) => el.style.item(i));

export const MORPH_MS = 300;

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Undo for a class op: put the exact class string back (same order), unless
 * something else (a React render) changed it since; then just reverse the op.
 */
function restoreClasses(el: HTMLElement, before: string | null, reverse: () => void): Undo {
  const after = el.getAttribute("class");
  return () => {
    if (el.getAttribute("class") !== after) return reverse();
    if (before === null) el.removeAttribute("class");
    else el.setAttribute("class", before);
  };
}

function applyOp(el: HTMLElement, op: PatchOp): Undo | null {
  switch (op.op) {
    case "addClass": {
      const before = el.getAttribute("class");
      const added = op.classes.filter((c) => !el.classList.contains(c));
      el.classList.add(...added);
      return restoreClasses(el, before, () => el.classList.remove(...added));
    }
    case "removeClass": {
      const before = el.getAttribute("class");
      const removed = op.classes.filter((c) => el.classList.contains(c));
      el.classList.remove(...removed);
      return restoreClasses(el, before, () => el.classList.add(...removed));
    }
    case "setStyle": {
      const previous = el.style.getPropertyValue(op.property);
      const priority = el.style.getPropertyPriority(op.property);
      el.style.setProperty(op.property, op.value);
      return () => {
        if (previous) el.style.setProperty(op.property, previous, priority);
        else el.style.removeProperty(op.property);
      };
    }
    case "setText": {
      const node = ownText(el);
      if (node) {
        const previous = node.data;
        node.data = op.text;
        return () => {
          node.data = previous;
        };
      }
      // Only replace the whole content when there are no child elements to lose.
      if (el.children.length === 0) {
        const previous = el.textContent;
        el.textContent = op.text;
        return () => {
          el.textContent = previous;
        };
      }
      return null;
    }
  }
}

/** Elements moving now: the transition they had, and when to give it back. */
const moving = new WeakMap<HTMLElement, { previous: string; ours: string; timer: number }>();

/** A short CSS transition so the change reads as a morph rather than a jump. */
function morph(targets: HTMLElement[]) {
  if (prefersReducedMotion()) return;
  for (const el of targets) {
    const already = moving.get(el);
    if (already) window.clearTimeout(already.timer);
    // Moving already: what's there now is ours, not the app's.
    const previous = already && el.style.transition === already.ours ? already.previous : el.style.transition;
    el.style.transition = `all ${MORPH_MS}ms ease`;
    // Browsers write it back shorter ("300ms").
    const ours = el.style.transition;
    const timer = window.setTimeout(() => {
      moving.delete(el);
      if (el.style.transition !== ours) return;
      el.style.transition = previous;
      if (!el.getAttribute("style")) el.removeAttribute("style");
    }, MORPH_MS + 50);
    moving.set(el, { previous, ours, timer });
  }
}

/** Reads an element as it will come to rest: straight after a preview or Discard it's still moving there. */
export function atRest<T>(el: Element, read: () => T): T {
  if (!isHtml(el)) return read();
  const value = el.style.getPropertyValue("transition");
  const priority = el.style.getPropertyPriority("transition");
  el.style.setProperty("transition", "none", "important");
  try {
    return read();
  } finally {
    if (value) el.style.setProperty("transition", value, priority);
    else el.style.removeProperty("transition");
    if (!el.getAttribute("style")) el.removeAttribute("style");
  }
}

export function applyPatch(patch: Patch, targets: Element[]): AppliedPatch {
  const elements = targets.filter((t): t is HTMLElement => isHtml(t) && t.isConnected);
  let undos: Undo[] = [];

  const run = () => {
    const before = elements.map((el) => new Set(inlineOf(el)));
    morph(elements);
    undos = [];
    for (const el of elements) {
      for (const op of patch.ops) {
        const undo = applyOp(el, op);
        if (undo) undos.push(undo);
      }
    }
    elements.forEach((el, i) => {
      const added = inlineOf(el).filter((p) => !before[i].has(p) || previewed(el).has(p));
      ours.set(el, new Set(added));
    });
  };

  run();
  return {
    revert() {
      if (!undos.length) return;
      morph(elements);
      for (const undo of undos.reverse()) undo();
      undos = [];
    },
    reapply() {
      if (undos.length) return;
      run();
    },
    get applied() {
      return undos.length > 0;
    },
  };
}

/** Classes a patch adds, for checking that the page has CSS for them. */
export const addedClasses = (patch: Patch) =>
  patch.ops.flatMap((op) => (op.op === "addClass" ? op.classes : []));
