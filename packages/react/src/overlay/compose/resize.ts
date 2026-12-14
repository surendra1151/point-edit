import { freeHolder, snap, spaceClass } from "./free";

/** Resizing a part: the Tailwind classes for a dragged size, and the ones they replace. */

export type Resize = { w?: number; h?: number; add: string[]; remove: string[]; label: string };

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
export function resizeTo(el: Element, want: { w?: number; h?: number }): Resize {
  const target = sizedOf(el);
  const style = getComputedStyle(target);
  const parent = target.parentElement;
  const around = parent && getComputedStyle(parent);
  const own = (target.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
  const add: string[] = [];
  const remove = new Set<string>();
  const px = (v: string | undefined) => parseFloat(v ?? "") || 0;
  const out: Resize = { add, remove: [], label: "" };
  const labels: string[] = [];

  for (const side of ["w", "h"] as const) {
    const wanted = want[side];
    if (wanted === undefined) continue;
    let size = Math.max(4, snap(wanted));
    let cls = spaceClass(side, size);
    if (side === "w" && parent && around) {
      const inset = style.position === "absolute" ? 0 : px(around.paddingLeft) + px(around.paddingRight);
      const room = parent.clientWidth - inset;
      if (room > 0 && wanted >= room - 6) {
        size = room;
        cls = "w-full";
      }
    }
    const along = side === "w" ? /^row/ : /^column/;
    const flexed = around?.display.endsWith("flex") && along.test(around.flexDirection || "row");
    const limit = (which: "max" | "min") =>
      px(which === "max" ? style[side === "w" ? "maxWidth" : "maxHeight"] : style[side === "w" ? "minWidth" : "minHeight"]);
    for (const c of own) {
      if (c.startsWith(`${side}-`)) remove.add(c);
      else if (c.startsWith("size-")) {
        remove.add(c);
        const other = side === "w" ? "h" : "w";
        if (want[other] === undefined) add.push(c.replace("size", other));
      } else if (flexed && /^(?:flex-1|flex-auto|grow|basis-.+)$/.test(c)) remove.add(c);
      else if (c.startsWith(`max-${side}-`) && c !== "max-w-full" && limit("max") && size > limit("max")) remove.add(c);
      else if (c.startsWith(`min-${side}-`) && size < limit("min")) remove.add(c);
    }
    add.push(cls);
    out[side] = size;
    labels.push(`${cls} · ${Math.round(size)}px`);
  }
  // Inline text has no width or height to set.
  if (style.display === "inline" && !own.includes("inline-block")) {
    add.push("inline-block");
    if (own.includes("inline")) remove.add("inline");
  }
  out.add = [...new Set(add)].filter((c) => !own.includes(c));
  out.remove = [...remove].filter((c) => !add.includes(c));
  out.label = labels.join("  ");
  return out;
}
