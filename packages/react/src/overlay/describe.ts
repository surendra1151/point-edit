import { fileName, nearestSource } from "../inspect/componentInfo";
import { drawnBy } from "../inspect/notes";
import { canvasLabel } from "../inspect/canvas";

export const isCanvas = (el: Element) => el.tagName === "CANVAS";

/** One-line label shown on the outline, e.g. `ProjectCard · Projects.tsx:42 · 320×180`. */
export function describe(el: Element): string {
  const r = el.getBoundingClientRect();
  const size = `${Math.round(r.width)}×${Math.round(r.height)}`;
  const { source, own } = nearestSource(el);
  if (isCanvas(el)) return `${canvasLabel(el)}${source ? ` in ${source.component}` : ""} · ${size} · not editable here`;
  if (!source) return `<${el.tagName.toLowerCase()}> · ${size}`;
  const where = `${fileName(source.file)}:${source.line}`;
  const library = drawnBy(el);
  if (library) return `<${library}> in ${source.component} · ${where} · ${size}`;
  return own
    ? `${source.component} · ${where} · ${size}`
    : `<${el.tagName.toLowerCase()}> inside ${source.component} · ${where} · ${size}`;
}
