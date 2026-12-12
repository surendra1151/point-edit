/**
 * Free positions: an element placed at a distance from its container's
 * borders, written as Tailwind classes (`absolute top-6 left-8`). Shared, so
 * the overlay measures exactly what the server writes.
 */

/** `classes` go on the element (or a wrapper around a component); `relative` when the container must become the reference. */
export type FreePosition = { classes: string; relative?: boolean };

const PLACE = /^(?:absolute|w-full|max-w-full|(?:top|right|bottom|left|w)-(?:\d{1,3}(?:\.5)?|px|\[\d{1,4}px\]))$/;
/** Only the position classes the overlay can produce; anything else in a request is dropped. */
export const cleanPosition = (value: unknown) =>
  (typeof value === "string" ? value : "")
    .split(/\s+/)
    .filter((c) => PLACE.test(c))
    .join(" ");

const POSITION = /^(?:static|relative|absolute|fixed|sticky|-?(?:inset(?:-[xy])?|top|right|bottom|left|start|end)-.+)$/;
const MARGIN = /^-?m[trblxyse]?-/;
const split = (classes: string) => classes.split(/\s+/).filter(Boolean);

/** An element's classes at a free position: its old position and margins go, and its width when a new one is given. */
export function atPosition(classes: string, position: string): string {
  const width = split(position).some((c) => c.startsWith("w-"));
  const own = split(classes).filter(
    (c) => !POSITION.test(c) && !MARGIN.test(c) && !(width && (/^w-/.test(c) || c === "max-w-full")),
  );
  return [...own, ...split(position)].join(" ");
}

/** The same classes back in the layout's flow. */
export const inFlow = (classes: string) =>
  split(classes).includes("absolute")
    ? split(classes)
        .filter((c) => !POSITION.test(c))
        .join(" ")
    : classes;
