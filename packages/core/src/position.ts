/**
 * Free positions: an element placed at a distance from its container's
 * borders, written as Tailwind classes (`absolute top-6 left-8`). Shared, so
 * the overlay measures exactly what the server writes.
 */

/** `classes` go on the element (or a wrapper around a component); `relative` when the container must become the reference. */
export type FreePosition = { classes: string; relative?: boolean };

/** Kept in the layout, at a distance from what's above it, and at a side of its container or a distance from it. */
const APART = /^(?:(?:[a-z][\w-]{0,30}:)?m[tlr]-(?:\d{1,3}(?:\.5)?|\[\d{1,4}px\])|m[xlr]-auto|self-(?:start|center|end)|w-fit|block|flex)$/;
const PLACE = /^(?:absolute|w-full|max-w-full|(?:top|right|bottom|left|w)-(?:\d{1,3}(?:\.5)?|px|\[\d{1,4}px\]))$/;
/** Only the position classes the overlay can produce; anything else in a request is dropped. */
export const cleanPosition = (value: unknown) =>
  (typeof value === "string" ? value : "")
    .split(/\s+/)
    .filter((c) => PLACE.test(c) || APART.test(c))
    .join(" ");
/** Out of the layout, over what's there. */
export const isAbsolute = (free?: FreePosition) => /(?:^|\s)absolute(?:\s|$)/.test(free?.classes ?? "");

const POSITION = /^(?:static|relative|absolute|fixed|sticky|-?(?:inset(?:-[xy])?|top|right|bottom|left|start|end)-.+)$/;
const MARGIN = /^-?m[trblxyse]?-/;
/** The distance for larger screens that a part dropped in empty space got. Next to something, it goes. */
const FAR = /^[a-z][\w-]*:m[tlr]-(\d+|\[\d+px\])$/;
const isFar = (c: string) => {
  const n = FAR.exec(c)?.[1];
  return n !== undefined && (n.startsWith("[") ? parseInt(n.slice(1)) : Number(n) * 4) > NEAR;
};
/** Up to this many pixels, a distance is the same on every screen. */
export const NEAR = 48;
const split = (classes: string) => classes.split(/\s+/).filter(Boolean);

/** An element's classes at a free position: its old position and margins go, and its width when a new one is given. */
export function atPosition(classes: string, position: string): string {
  const width = split(position).some((c) => c.startsWith("w-"));
  const block = split(position).some((c) => c === "block" || c === "flex");
  const own = split(classes).filter(
    (c) => !split(position).includes(c) && !isFar(c) && !/^self-/.test(c) && !(block && /^inline(?:-|$)/.test(c)) && !POSITION.test(c) && !MARGIN.test(c) && !(width && (/^w-/.test(c) || c === "max-w-full")),
  );
  return [...own, ...split(position)].join(" ");
}

const SIDE = /^(?:m[xlr]-auto|m[lr]-(?:[\d.]+|\[\d+px\])|self-(?:start|center|end))$/;
/** What stands for "no side of its own" among the margins for a new place. */
export const NO_SIDE = "no-side";
const UP_DOWN = /^-?m[tby]-/;
/** Swaps the margins for ones that fit the new neighbours. */
export function respace(classes: string, margins: string): string {
  const to = split(margins);
  const aside = to.includes(NO_SIDE);
  return [...split(classes).filter((c) => !UP_DOWN.test(c) && !isFar(c) && !(aside && SIDE.test(c))), ...to.filter((c) => /^-?m[tby]-[\w./[\]]+$/.test(c))].join(" ");
}
/**
 * The margins for a part that joins others, when it may have been dropped in
 * empty space before: without the distance and, `away` from where it was, the side it got there.
 */
export function joining(classes: string, margins: string | undefined, away: boolean): string | undefined {
  const own = split(classes);
  const side = away && own.some((c) => SIDE.test(c)) && own.some((c) => c === "w-fit" || c.startsWith("self-"));
  if (!side && !own.some(isFar)) return margins;
  return [margins ?? own.filter((c) => UP_DOWN.test(c)).join(" "), side && NO_SIDE].filter(Boolean).join(" ");
}

/** The same classes back in the layout's flow. */
export const inFlow = (classes: string) =>
  split(classes).includes("absolute")
    ? split(classes)
        .filter((c) => !POSITION.test(c))
        .join(" ")
    : classes;
