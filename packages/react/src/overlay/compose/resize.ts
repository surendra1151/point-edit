import type { AppScreens } from "@point-edit/core";
import { freeHolder, snap, spaceClass } from "./free";
import { between, ownClasses, setFor, STANDARD, type Prop, type Size } from "./sizes";

/** Resizing a part: the Tailwind classes for a dragged size, and the ones they replace. */

export type Resize = { w?: number; h?: number; add: string[]; remove: string[]; label: string; /** Why this can't be written. */ why?: string };
/** The app's named widths, and the one size a change is for; none when it's for all. */
export type For = { screens: AppScreens; only?: Size; /** It was typed, so it's that and not the nearest step; Infinity is all the room there is. */ exact?: boolean };

/** What gets the size: a freely placed component's wrapper, else the part itself. */
export const sizedOf = (el: Element) => freeHolder(el);

/** Which edges can be dragged: the ones across from where it's pinned. */
export function edgesOf(el: Element): { x: "left" | "right"; y: "top" | "bottom" | null } {
  const target = sizedOf(el);
  const own = (target.getAttribute("class") ?? "").split(/\s+/);
  const pinned = (far: string, near: string) =>
    own.includes("absolute") && own.some((c) => c.startsWith(`${far}-`)) && !own.some((c) => c.startsWith(`${near}-`));
  return {
    x: pinned("right", "left") ? "left" : "right",
    // The wrapper only places the component, whose height is its own.
    y: target !== el ? null : pinned("bottom", "top") ? "top" : "bottom",
  };
}

/** The size nearest to `want` (in the page's own pixels) that Tailwind's scale has, or all of the container's width. */
export function resizeTo(el: Element, want: { w?: number; h?: number }, { screens, only, exact }: For = { screens: STANDARD }): Resize {
  const target = sizedOf(el);
  const style = getComputedStyle(target);
  const parent = target.parentElement;
  const around = parent && getComputedStyle(parent);
  const own = ownClasses(target);
  let now = own;
  const px = (v: string | undefined) => parseFloat(v ?? "") || 0;
  const out: Resize = { add: [], remove: [], label: "" };
  const labels: string[] = [];
  const set = (prop: Prop, value: string | null) => {
    const done = setFor(now, prop, value, only ?? null, screens);
    if ("why" in done) out.why ??= done.why;
    else now = done.classes;
  };

  for (const side of ["w", "h"] as const) {
    const wanted = want[side];
    if (wanted === undefined) continue;
    let size = exact ? Math.max(1, Math.round(wanted)) : Math.max(4, snap(wanted));
    let cls = exact && size !== snap(size) ? `${side}-[${size}px]` : spaceClass(side, size);
    if (side === "w" && parent && around) {
      const inset = style.position === "absolute" ? 0 : px(around.paddingLeft) + px(around.paddingRight);
      const room = parent.clientWidth - inset;
      if (exact ? wanted === Infinity : room > 0 && wanted >= room - 6) {
        size = Math.max(room, 0);
        cls = "w-full";
      }
    }
    const along = side === "w" ? /^row/ : /^column/;
    const flexed = around?.display.endsWith("flex") && along.test(around.flexDirection || "row");
    const max = px(style[side === "w" ? "maxWidth" : "maxHeight"]);
    const min = px(style[side === "w" ? "minWidth" : "minHeight"]);
    // What else would hold it at its size. For one size it's turned off there, and stays elsewhere.
    if (flexed && (now.some((c) => /(?:^|:)(?:flex-1|flex-auto|grow|basis-.+)$/.test(c)))) set("flex", only ? "flex-none" : null);
    if (max && size > max && !(side === "w" && own.includes("max-w-full"))) set(`max-${side}`, only ? `max-${side}-none` : null);
    if (size < min) set(`min-${side}`, only ? `min-${side}-0` : null);
    set(side, cls);
    out[side] = size;
    labels.push(`${cls} · ${Math.round(size)}px`);
  }
  // Inline text has no width or height to set.
  if (style.display === "inline" && !own.includes("inline-block")) set("display", "inline-block");
  if (out.why) return { ...out, label: out.why };
  return { ...out, ...between(own, now), label: `${labels.join("  ")}${only ? ` · ${only.name} only` : ""}` };
}
