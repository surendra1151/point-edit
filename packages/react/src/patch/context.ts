import type { ElementContext } from "@point-edit/core";
import { componentChain, nearestSource } from "../inspect/componentInfo";
import { contrastOf } from "../inspect/contrast";
import { runtimeConfig } from "../config";
import { atRest } from "./apply";

const STYLE_KEYS = [
  "color",
  "background-color",
  "background-image",
  "font-size",
  "font-weight",
  "line-height",
  "padding",
  "margin",
  "gap",
  "border",
  "border-radius",
  "box-shadow",
  "display",
  "flex-direction",
  "align-items",
  "justify-content",
  "width",
  "height",
  "opacity",
] as const;

// Values that carry no information for the model.
const BORING = new Set(["", "none", "normal", "0px", "auto", "rgba(0, 0, 0, 0)", "1"]);

const TAILWIND_HINT =
  /^(?:[a-z]+:)*-?(?:p[xytrbl]?|m[xytrbl]?|text|bg|rounded|flex|grid|gap|shadow|border|font|w|h|min-w|max-w|items|justify|space-[xy]|ring|leading|tracking)-/;

function ownText(el: Element): string | undefined {
  const text = Array.from(el.childNodes)
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, 200) : undefined;
}

const classList = (el: Element | null) =>
  (el?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 40);

/** The facts the AI needs about an element, gathered from the live page. */
export function buildContext(
  el: Element,
  request: string,
  scope: ElementContext["scope"],
  instanceCount: number,
): ElementContext {
  const { source } = nearestSource(el);
  const styles: Record<string, string> = {};
  const rect = atRest(el, () => {
    const computed = getComputedStyle(el);
    for (const key of STYLE_KEYS) {
      const value = computed.getPropertyValue(key).trim();
      if (!BORING.has(value)) styles[key] = value;
    }
    return el.getBoundingClientRect();
  });
  const classes = classList(el);
  const parentClasses = classList(el.parentElement);
  const text = ownText(el);
  const contrast = text ? contrastOf(el) : null;

  return {
    request,
    scope,
    instanceCount,
    tag: el.tagName.toLowerCase(),
    component: source?.component,
    file: source?.file,
    line: source?.line,
    chain: componentChain(el).map((entry) => entry.component),
    classes,
    text,
    styles,
    size: { width: Math.round(rect.width), height: Math.round(rect.height) },
    contrast: contrast
      ? { ratio: Number(contrast.ratio.toFixed(2)), passesAA: contrast.passesAA, foreground: contrast.fg, background: contrast.bg }
      : undefined,
    parentClasses,
    tailwind: runtimeConfig().tailwind !== false && [...classes, ...parentClasses].some((c) => TAILWIND_HINT.test(c)),
  };
}
