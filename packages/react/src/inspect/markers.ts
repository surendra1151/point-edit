import { POINT_EDIT } from "../config";
import { nearestSource, sourceOf } from "./componentInfo";
import { buildUiTree, type MapNode } from "./pageMap";

/**
 * The parts inside one screen, for the canvas's full-size view: components
 * (where a new React component starts) and UI elements (buttons, headings,
 * fields…), each with its box relative to the screen.
 */

export type MarkerKind = "component" | "element";
export type Box = { x: number; y: number; w: number; h: number };
export type Marker = { el: Element; kind: MarkerKind; label: string; box: Box };

/** UI kinds that count as elements; regions (header, main, sections) are layout, not elements. */
const ELEMENT_KINDS = new Set(["button", "link", "heading", "input", "search", "control", "media", "table", "block"]);

const relative = (el: Element, origin: DOMRect): Box | null => {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
};

export function flattenUi(nodes: MapNode[]): MapNode[] {
  return nodes.flatMap((n) => [n, ...flattenUi(n.children)]);
}

export function markersIn(root: Element): Marker[] {
  const origin = root.getBoundingClientRect();
  const out: Marker[] = [];

  // Components: a tagged element whose component differs from the one around it.
  const walk = (el: Element, current: string | undefined) => {
    for (const child of Array.from(el.children)) {
      if (child.hasAttribute(POINT_EDIT.overlayAttr)) continue;
      const source = sourceOf(child);
      let here = current;
      if (source && source.component !== current) {
        here = source.component;
        const box = relative(child, origin);
        if (box) out.push({ el: child, kind: "component", label: source.component, box });
      }
      walk(child, here);
    }
  };
  walk(root, nearestSource(root).source?.component);

  // An element that is also where a component starts is shown once, as the component.
  const components = new Set(out.map((m) => m.el));
  for (const node of flattenUi(buildUiTree(root))) {
    if (!ELEMENT_KINDS.has(node.kind)) continue;
    for (const el of node.elements) {
      if (components.has(el)) continue;
      const box = relative(el, origin);
      if (box) out.push({ el, kind: "element", label: node.label, box });
    }
  }
  return out;
}

/** Every element in the screen with its box, for hit-testing the pointer. */
export function boxesIn(root: Element): { el: Element; box: Box }[] {
  const origin = root.getBoundingClientRect();
  const out: { el: Element; box: Box }[] = [];
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (el.hasAttribute(POINT_EDIT.overlayAttr)) continue;
    const box = relative(el, origin);
    if (box) out.push({ el, box });
  }
  return out;
}

/** The smallest box under a point: the most specific element there. */
export function hitTest(boxes: { el: Element; box: Box }[], x: number, y: number): Element | null {
  let best: Element | null = null;
  let area = Infinity;
  for (const { el, box } of boxes) {
    if (x < box.x || y < box.y || x > box.x + box.w || y > box.y + box.h) continue;
    const a = box.w * box.h;
    if (a <= area) {
      area = a;
      best = el;
    }
  }
  return best;
}
