import { fileName, nearestSource } from "../inspect/componentInfo";

export const isCanvas = (el: Element) => el.tagName === "CANVAS";

/** One-line label shown on the outline, e.g. `ProjectCard · Projects.tsx:42 · 320×180`. */
export function describe(el: Element): string {
  const r = el.getBoundingClientRect();
  const size = `${Math.round(r.width)}×${Math.round(r.height)}`;
  if (isCanvas(el)) return `3D canvas · ${size} · mesh picking arrives in Phase 3`;

  const { source, own } = nearestSource(el);
  if (!source) return `<${el.tagName.toLowerCase()}> · ${size}`;
  const where = `${fileName(source.file)}:${source.line}`;
  return own
    ? `${source.component} · ${where} · ${size}`
    : `<${el.tagName.toLowerCase()}> inside ${source.component} · ${where} · ${size}`;
}
