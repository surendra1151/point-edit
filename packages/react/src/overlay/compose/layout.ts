import { isHtml, pageDocument, pageWindow } from "../../inspect/page";
import type { ComposeLayout, PlacePosition } from "@point-edit/core";

const seen = (color: string) => color && color !== "transparent" && !/^rgba\(.*,\s*0\)$|\/ 0\)$/.test(color);

const KINDS: [string, string][] = [
  ["button", "button, [role=button], a[class*=btn], a[class*=button]"],
  ["field", "input:not([type=checkbox], [type=radio], [type=range], [type=hidden], [type=file]), textarea, select"],
  ["heading", "h1, h2"],
  ["small heading", "h3, h4"],
];

/** The look most of the page's buttons, fields and headings share. Works for any library: the browser knows the result. */
function looksNow(): { of: string; css: Record<string, string> }[] {
  return KINDS.flatMap(([of, selector]) => {
    const seenLooks = new Map<string, { css: Record<string, string>; n: number }>();
    for (const el of [...pageDocument().querySelectorAll<HTMLElement>(selector)].slice(0, 60)) {
      if (!el.offsetWidth || !el.offsetHeight) continue;
      const s = getComputedStyle(el);
      const edge = Number.parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none" && seen(s.borderTopColor);
      const css: Record<string, string> = {
        ...(seen(s.backgroundColor) && { background: s.backgroundColor }),
        color: s.color,
        ...(edge && { border: `${s.borderTopWidth} ${s.borderTopColor}` }),
        ...(Number.parseFloat(s.borderTopLeftRadius) > 0 && { radius: s.borderTopLeftRadius }),
        font: `${s.fontWeight} ${s.fontSize} ${s.fontFamily.split(",")[0]}`,
        ...(of === "button" || of === "field" ? { height: `${Math.round(el.offsetHeight)}px` } : {}),
      };
      const key = JSON.stringify(css);
      // A filled button says more about the look than a quiet one.
      const n = (seenLooks.get(key)?.n ?? 0) + (of === "button" && css.background ? 2 : 1);
      seenLooks.set(key, { css, n });
    }
    const most = [...seenLooks.values()].sort((a, b) => b.n - a.n)[0];
    return most ? [{ of, css: most.css }] : [];
  });
}

/** What the place around an element is like. Sizes are the layout's own: zooming the canvas doesn't change them. */
export function layoutAt(el: Element, position: PlacePosition, labelOf: (el: Element) => string | undefined): ComposeLayout | undefined {
  const inside = position === "inside-start" || position === "inside-end";
  let box = inside ? el : el.parentElement;
  // Has no box of its own: what's around it lays out its children.
  while (box && getComputedStyle(box).display === "contents") box = box.parentElement;
  if (!isHtml(box) || !box.clientWidth) return undefined;
  const css = getComputedStyle(box);
  const px = (v: string) => Number.parseFloat(v) || 0;
  const flow = /grid/.test(css.display) ? "grid" : /flex/.test(css.display) && !css.flexDirection.startsWith("column") ? "row" : "column";
  const room = box.clientWidth - px(css.paddingLeft) - px(css.paddingRight);
  const own = isHtml(el) ? el.offsetWidth : 0;
  let from: Element | null = box;
  while (from && !seen(getComputedStyle(from).backgroundColor)) from = from.parentElement;
  const around = inside ? [...el.children] : [el, el.previousElementSibling, el.nextElementSibling];
  const looks = looksNow();
  return {
    // Side by side it gets a share, about what its neighbour has.
    width: Math.round(flow === "column" || inside || !own ? room : own),
    screen: pageWindow().innerWidth,
    flow,
    gap: Math.round(px(flow === "column" ? css.rowGap : css.columnGap)),
    ...(from && { background: getComputedStyle(from).backgroundColor }),
    color: css.color,
    ...(looks.length && { looks }),
    beside: around
      .filter((e): e is HTMLElement => isHtml(e) && e.offsetWidth > 0)
      .slice(0, 4)
      .map((e) => ({ label: labelOf(e) ?? e.tagName.toLowerCase(), width: e.offsetWidth, height: e.offsetHeight })),
  };
}
