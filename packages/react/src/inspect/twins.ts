import { POINT_EDIT } from "../config";

/**
 * Apps swap elements for others that look the same: a table draws a copy of a
 * cell over it while the pointer is there, and lists rebuild their rows. The
 * selection should stay on what the user picked.
 */

const tagged = (el: Element) => el.closest(`[${POINT_EDIT.attr}]`);
const textOf = (el: Element) => el.textContent?.trim() ?? "";

/** The element at the same place inside `to` as `el` has inside `from`. */
function counterpart(el: Element, from: Element, to: Element): Element {
  const path: number[] = [];
  for (let node = el; node !== from && node.parentElement; node = node.parentElement)
    path.unshift(Array.from(node.parentElement.children).indexOf(node));
  return path.reduce<Element | undefined>((node, i) => node?.children[i], to) ?? to;
}

const isCopy = (a: Element, b: Element) =>
  a !== b &&
  a.getAttribute(POINT_EDIT.attr) === b.getAttribute(POINT_EDIT.attr) &&
  textOf(a) === textOf(b) &&
  !a.contains(b) &&
  !b.contains(a);

/** What `el` is a copy of, when the app drew it right on top of its original at this point. */
export function originalOf(el: Element, stack: Element[]): Element {
  const own = tagged(el);
  const under = own && stack.slice(stack.indexOf(own) + 1).filter((other) => isCopy(own, other)).pop();
  return under ? counterpart(el, own, under) : el;
}

/** Whether what's painted over `el` is only another copy of it. */
export function coveredByCopy(el: Element, stack: Element[]): boolean {
  const own = tagged(el);
  return Boolean(own && stack.slice(0, stack.indexOf(own)).some((other) => isCopy(other, own)));
}

/** A rebuilt element with other text counts as the same one only this close to where it was. */
const NEAR = 40;

/** What took the place of a selected element that left the page: the same part with the same text, else at the same spot. */
export function replacementFor(el: Element, last: DOMRect | null, candidates: Element[]): Element | null {
  const own = tagged(el);
  if (!own) return null;
  const distance = (other: Element) => {
    const r = counterpart(el, own, other).getBoundingClientRect();
    return last ? Math.hypot(r.x - last.x, r.y - last.y) : 0;
  };
  const nearest = (list: Element[]) => list.sort((a, b) => distance(a) - distance(b))[0];
  const same = nearest(candidates.filter((other) => textOf(other) === textOf(own)));
  const there = same ?? nearest(candidates.filter((other) => distance(other) <= NEAR));
  return there ? counterpart(el, own, there) : null;
}
