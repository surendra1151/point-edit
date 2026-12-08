/**
 * What a <canvas> is. Its pixels are not page elements, so the overlay can't
 * pick or patch what is drawn inside it; it says what it found and points to
 * the component that renders it. Detection never calls getContext(), which
 * would create a context the page didn't ask for.
 */

export type CanvasKind = "r3f" | "three" | "chart" | "canvas";

const LABELS: Record<CanvasKind, string> = {
  r3f: "3D scene (React Three Fiber)",
  three: "3D scene (three.js)",
  chart: "Chart",
  canvas: "Canvas",
};

/** Names of the React components above a DOM node, nearest first. */
function ownerNames(el: Element, depth = 6): string[] {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  let fiber = key ? (el as unknown as Record<string, { return?: unknown; type?: unknown }>)[key] : undefined;
  const names: string[] = [];
  for (let i = 0; fiber && i < depth * 3 && names.length < depth; i++) {
    const type = fiber.type as { displayName?: string; name?: string; render?: { name?: string } } | string | undefined;
    if (type && typeof type !== "string") {
      const name = type.displayName ?? type.name ?? type.render?.name;
      if (name) names.push(name);
    }
    fiber = fiber.return as typeof fiber;
  }
  return names;
}

export function canvasKind(el: Element): CanvasKind {
  // three.js (r155+) marks the canvas its renderer draws to.
  if ((el.getAttribute("data-engine") ?? "").startsWith("three.js")) {
    return ownerNames(el).some((n) => n === "Canvas" || n === "CanvasImpl") ? "r3f" : "three";
  }
  // Chart libraries: ECharts marks its container; charts drawn for readers usually carry role="img".
  if (el.getAttribute("role") === "img" || el.closest("[_echarts_instance_], [class*='chart' i]")) return "chart";
  return "canvas";
}

export const canvasLabel = (el: Element): string => LABELS[canvasKind(el)];

/** The Inspect tab's explanation for a selected canvas. */
export function canvasDetail(el: Element): string {
  const kind = canvasKind(el);
  const what =
    kind === "r3f" || kind === "three"
      ? "Its meshes are drawn by three.js, not separate page elements, so they can't be selected or edited here yet (3D picking is planned for v0.2)."
      : "What it draws is pixels, not page elements, so it can't be selected or edited here.";
  return `${LABELS[kind]}. ${what} Freeze (F) stops its animation. Edit the component below, or use /agent.`;
}
