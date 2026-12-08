import type { Patch, PatchOp } from "@point-edit/core";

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

const MORPH_MS = 300;

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The first non-empty text node directly inside the element (never a child element's text). */
function ownTextNode(el: Element): Text | null {
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return node as Text;
  }
  return null;
}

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
      const node = ownTextNode(el);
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

/** A short CSS transition so the change reads as a morph rather than a jump. */
function morph(targets: HTMLElement[]) {
  if (prefersReducedMotion()) return;
  const value = `all ${MORPH_MS}ms ease`;
  for (const el of targets) {
    const previous = el.style.transition;
    el.style.transition = value;
    window.setTimeout(() => {
      if (el.style.transition === value) el.style.transition = previous;
    }, MORPH_MS + 50);
  }
}

export function applyPatch(patch: Patch, targets: Element[]): AppliedPatch {
  const elements = targets.filter((t): t is HTMLElement => t instanceof HTMLElement && t.isConnected);
  let undos: Undo[] = [];

  const run = () => {
    morph(elements);
    undos = [];
    for (const el of elements) {
      for (const op of patch.ops) {
        const undo = applyOp(el, op);
        if (undo) undos.push(undo);
      }
    }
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
