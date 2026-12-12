/**
 * Thumbnails for the gallery: a copy of an element's DOM, styled by the
 * page's own CSS, scaled down to fit a card.
 *
 * Each thumbnail lives in its own closed shadow root, so the page's CSS
 * styles the copy without touching the overlay, and the copy never shows up
 * to tests, screen readers or the picker as a second "Save" button. Canvases
 * copy their current pixels. No screenshots and no extra libraries.
 */

const MAX_NODES = 2500;
const INHERITED = [
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "direction",
];

let cache: { key: string; sheet: CSSStyleSheet } | null = null;

const THUMB_CSS = `:host { display: block; overflow: hidden; pointer-events: none; }
*, *::before, *::after { animation-play-state: paused !important; transition: none !important; pointer-events: none !important; }`;
let thumbSheet: CSSStyleSheet | null = null;

/** `:root`, `html` and `body` mean the shadow host inside a thumbnail. */
function hostSelector(selector: string): string {
  return selector
    .split(",")
    .map((part) => part.replace(/:root\b/g, ":host").replace(/(^|[\s>+~(])(html|body)(?=$|[\s.:[>+~,)])/g, "$1:host"))
    .join(",");
}

function ruleText(rule: CSSRule, properties: string[]): string {
  if (rule instanceof CSSStyleRule) {
    const nested = rule.cssRules?.length ? [...rule.cssRules].map((r) => ruleText(r, properties)).join("") : "";
    return `${hostSelector(rule.selectorText)}{${rule.style.cssText}${nested}}`;
  }
  if (rule instanceof CSSImportRule) {
    try {
      return [...(rule.styleSheet?.cssRules ?? [])].map((r) => ruleText(r, properties)).join("");
    } catch {
      return "";
    }
  }
  // @property doesn't apply inside shadow roots; keep its initial value as a plain declaration instead.
  if (typeof CSSPropertyRule !== "undefined" && rule instanceof CSSPropertyRule) {
    if (rule.initialValue != null) properties.push(`${rule.name}:${rule.initialValue}`);
    return "";
  }
  if (rule instanceof CSSGroupingRule) {
    const prelude = rule.cssText.slice(0, rule.cssText.indexOf("{"));
    return `${prelude}{${[...rule.cssRules].map((r) => ruleText(r, properties)).join("")}}`;
  }
  return rule.cssText;
}

/** The page's CSS as one sheet that works inside a shadow root. Rebuilt when the page's styles change. */
export function pageSheet(): CSSStyleSheet {
  const sheets = [...document.styleSheets];
  const key = sheets
    .map((s) => {
      try {
        return `${s.href ?? "inline"}:${s.cssRules.length}`;
      } catch {
        return "x";
      }
    })
    .join("|");
  if (cache?.key === key) return cache.sheet;

  const properties: string[] = [];
  const parts: string[] = [];
  for (const sheet of sheets) {
    if (sheet.ownerNode instanceof Element && sheet.ownerNode.id === "point-edit-freeze") continue;
    try {
      for (const rule of sheet.cssRules) parts.push(ruleText(rule, properties));
    } catch {
      // A cross-origin stylesheet can't be read; thumbnails just miss its styles.
    }
  }
  // In a layer declared first, so they lose to every page rule, layered (Tailwind's utilities) or not.
  const defaults = properties.length ? `@layer point-edit-defaults{*,::before,::after,::backdrop{${properties.join(";")}}}` : "";
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(defaults + parts.join("\n"));
  cache = { key, sheet };
  return sheet;
}

/** Where a thumbnail's closed shadow root is kept. */
const roots = new WeakMap<HTMLElement, ShadowRoot>();

export type SnapshotResult = "ok" | "hidden" | "too-large";

/** Draws a scaled copy of `el` into `host`, at most `maxWidth` × `maxHeight`. */
export function drawSnapshot(host: HTMLElement, el: Element, maxWidth: number, maxHeight: number): SnapshotResult {
  let root = roots.get(host);
  if (!root) {
    root = host.attachShadow({ mode: "closed" });
    roots.set(host, root);
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) {
    root.replaceChildren();
    return "hidden";
  }
  if (el.getElementsByTagName("*").length > MAX_NODES) {
    root.replaceChildren();
    return "too-large";
  }
  thumbSheet ??= (() => {
    const s = new CSSStyleSheet();
    s.replaceSync(THUMB_CSS);
    return s;
  })();
  root.adoptedStyleSheets = [pageSheet(), thumbSheet];

  const clone = el.cloneNode(true) as HTMLElement;
  const computed = getComputedStyle(el);
  const fixed: [string, string][] = [
    ["position", "relative"],
    ["inset", "auto"],
    ["margin", "0"],
    ["transform", "none"],
    ["translate", "none"],
    ["scale", "none"],
    ["rotate", "none"],
    ["visibility", "visible"],
    ["box-sizing", "border-box"],
    ["width", `${rect.width}px`],
    ["height", `${rect.height}px`],
    ["display", computed.display.startsWith("inline") ? "inline-block" : computed.display],
  ];
  if (clone.style) fixed.forEach(([p, v]) => clone.style.setProperty(p, v, "important"));

  // Canvases copy what they show right now; form fields keep their typed values.
  const sources = [el, ...el.querySelectorAll("canvas, input, textarea, select")];
  const copies = [clone, ...clone.querySelectorAll("canvas, input, textarea, select")];
  sources.forEach((source, i) => {
    const copy = copies[i];
    if (source instanceof HTMLCanvasElement && copy instanceof HTMLCanvasElement) {
      try {
        copy.getContext("2d")?.drawImage(source, 0, 0);
      } catch {
        /* a tainted or lost context leaves it blank */
      }
    } else if ((source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement) && copy instanceof HTMLElement) {
      copy.setAttribute("value", source.value);
    }
  });

  const scale = Math.min(maxWidth / rect.width, maxHeight / rect.height, 1);
  const frame = document.createElement("div");
  const inherited = getComputedStyle(el.parentElement ?? el);
  INHERITED.forEach((p) => frame.style.setProperty(p, inherited.getPropertyValue(p)));
  frame.style.width = `${rect.width}px`;
  frame.style.height = `${rect.height}px`;
  frame.style.transform = `scale(${scale})`;
  frame.style.transformOrigin = "top left";
  frame.append(clone);

  const box = document.createElement("div");
  box.style.width = `${Math.ceil(rect.width * scale)}px`;
  box.style.height = `${Math.ceil(rect.height * scale)}px`;
  box.style.overflow = "hidden";
  box.append(frame);
  root.replaceChildren(box);
  return "ok";
}
