/**
 * Thumbnails for the gallery: a copy of an element's DOM, styled by the
 * page's own CSS, scaled down to fit a card.
 *
 * Each thumbnail lives in its own closed shadow root, so the page's CSS
 * styles the copy without touching the overlay, and the copy never shows up
 * to tests, screen readers or the picker as a second "Save" button. Canvases
 * copy their current pixels. No screenshots and no extra libraries.
 */

import { isElement, isFramed, isKind, pageDocument, pageWindow, sheetsKey } from "./page";

const MAX_NODES = 2500;
/** Text styles a component gets from what's around it, pinned as the page computed them. */
const INHERITED = [
  "color",
  "font-family",
  "font-weight",
  "font-style",
  "font-variant",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-align",
  "text-transform",
  "text-indent",
  "white-space",
  "list-style-type",
  "direction",
  "color-scheme",
];

let cache: { key: string; page: Document; sheet: CSSStyleSheet } | null = null;

const THUMB_CSS = `:host { display: block; overflow: hidden; pointer-events: none; }
*, *::before, *::after { animation-play-state: paused !important; transition: none !important; pointer-events: none !important; }`;
let thumbSheet: CSSStyleSheet | null = null;

/** Marks the copy of <html>, which `:root` can't match inside a shadow root. As an attribute it weighs the same. */
const ROOT_ATTR = "data-pe-root";
const hostSelector = (selector: string) => selector.replace(/:root(?![\w-])/g, `[${ROOT_ATTR}]`);

/**
 * A computed value as children inherit it. Most read the same either way, but
 * `line-height: 1.5` computes to pixels, and those would be wrong on larger text.
 */
function inheritedValue(el: Element, property: string): string {
  const value = property === "line-height" ? el.computedStyleMap?.().get(property)?.toString() : undefined;
  return value || getComputedStyle(el).getPropertyValue(property);
}

/** Sets an element's text styles to what `from` has on the page. */
export function pinText(target: HTMLElement | SVGElement, from: Element) {
  for (const p of INHERITED) target.style.setProperty(p, inheritedValue(from, p), "important");
}

/**
 * Gives an element the text size `from` has on the page, only if the copied
 * styles didn't already. A size that was never set draws `code` smaller, and
 * one written out in pixels doesn't. Needs the element to be in place.
 */
export function matchTextSize(target: HTMLElement | SVGElement, from: Element) {
  target.style.removeProperty("font-size");
  const size = getComputedStyle(from).fontSize;
  if (getComputedStyle(target).fontSize !== size) target.style.setProperty("font-size", size, "important");
}

// Copies of these would load or run something, or draw nothing with `display: contents`.
const SPECIAL = /^(script|style|link|iframe|frame|object|embed|img|video|audio|source|picture|canvas|input|select|textarea)$|-/;

/** An element without its children: same tag and attributes, so selectors match it, but no box and no behaviour. */
function shell(el: Element, display: string): HTMLElement | SVGElement {
  const special = SPECIAL.test(el.localName);
  const copy = (special ? document.createElement("div") : el.cloneNode(false)) as HTMLElement | SVGElement;
  for (const { name, value } of [...el.attributes]) {
    if (/^on/i.test(name) || name.startsWith("data-pe-") || name === "src") copy.removeAttribute(name);
    else if (special) copy.setAttribute(name, value);
  }
  if (el === el.ownerDocument.documentElement) copy.setAttribute(ROOT_ATTR, "");
  const inline = copy.getAttribute("style");
  if (inline) copy.setAttribute("style", sized(inline));
  copy.style?.setProperty("display", display, "important");
  return copy;
}

/**
 * What's around an element, copied without its boxes: `html.dark`, a wrapper's
 * class and `#root > *` style the copy as they do the page.
 */
export function surroundings(parent: Element | null): { top: Element; inner: HTMLElement | SVGElement } | null {
  let top: Element | null = null;
  let inner: HTMLElement | SVGElement | null = null;
  let at = parent;
  while (at) {
    const copy = shell(at, "contents");
    if (top) copy.append(top);
    else {
      pinText(copy, at);
      inner = copy;
    }
    top = copy;
    at = at.parentElement;
  }
  return top && inner ? { top, inner } : null;
}

const MAX_SIBLINGS = 200;

/** Puts the copy between unseen copies of its siblings, for `:first-child`, `:nth-child()` and `+`. */
function placeAmongSiblings(inner: Element, el: Element, clone: Element) {
  const siblings = el.parentElement ? [...el.parentElement.children].filter((s) => !s.hasAttribute("data-pe-overlay")) : [];
  if (siblings.length < 2 || siblings.length > MAX_SIBLINGS) return inner.append(clone);
  inner.append(...siblings.map((s) => (s === el ? clone : shell(s, "none"))));
}

/** True when absolutely placed children are positioned by this element. */
function anchors(el: Element): boolean {
  const s = getComputedStyle(el);
  return (
    s.position !== "static" ||
    [s.transform, s.translate, s.scale, s.rotate, s.perspective, s.filter, s.backdropFilter].some((v) => v && v !== "none") ||
    /paint|layout|strict|content/.test(s.contain) ||
    /transform|translate|scale|rotate|perspective|filter/.test(s.willChange)
  );
}

type Box = { left: number; top: number; width: number; height: number };

/** The box that positions an element's absolutely placed children, when it isn't the element itself. */
function anchorBox(el: Element): Box {
  let at = el.parentElement;
  while (at && !anchors(at)) at = at.parentElement;
  if (at && at !== el.ownerDocument.documentElement) {
    const r = at.getBoundingClientRect();
    const h: Partial<HTMLElement> = at as HTMLElement;
    return { left: r.left + (h.clientLeft ?? 0), top: r.top + (h.clientTop ?? 0), width: h.clientWidth || r.width, height: h.clientHeight || r.height };
  }
  const { documentElement: html, defaultView } = el.ownerDocument;
  const r = html.getBoundingClientRect();
  return { left: r.left, top: r.top, width: html.clientWidth, height: (defaultView ?? window).innerHeight };
}

/** Its size before the page scales it; `rect` keeps the fraction that text needs to wrap the same. */
function layoutSize(el: Element, rect: DOMRect): { width: number; height: number } {
  const { offsetWidth: width, offsetHeight: height } = el as HTMLElement;
  const scaled = width && height && Math.abs(width - rect.width) > 1 && Math.abs(rect.width / width - rect.height / height) < 0.02;
  return scaled ? { width, height } : { width: rect.width, height: rect.height };
}

/**
 * Animations start over in a copy, and a paused fade-in would stay at its
 * first, invisible frame. So each one takes the time it has on the page, or its
 * end when it's one that ends; those the page has finished with are dropped.
 */
function matchAnimations(sources: Element[], copies: Element[]) {
  const name = (a: Animation) => (isKind(a, "CSSAnimation") ? (a as CSSAnimation).animationName : null);
  const pseudo = (a: Animation) => (a.effect as KeyframeEffect | null)?.pseudoElement ?? "";
  sources[0].getAnimations?.({ subtree: true }).forEach((a) => {
    // From a script (Motion, the Web Animations API): the copy has no animation, only what it shows.
    if (isKind(a, "CSSAnimation") || isKind(a, "CSSTransition") || pseudo(a)) return;
    const effect = a.effect as KeyframeEffect | null;
    const copy = copies[sources.indexOf(effect?.target as Element)] as HTMLElement | undefined;
    if (!copy?.style || !effect?.target) return;
    const { endTime, fill } = effect.getComputedTiming();
    const ending = a.playState === "running" && Number.isFinite(endTime);
    // Once it ends, one that doesn't hold its last frame leaves the element's own styles.
    if (ending && fill !== "forwards" && fill !== "both") return;
    const now = getComputedStyle(effect.target);
    const frames = effect.getKeyframes();
    for (const frame of ending ? frames.slice(-1) : frames)
      for (const [key, last] of Object.entries(frame)) {
        if (["offset", "easing", "composite", "computedOffset"].includes(key)) continue;
        const css = key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
        const value = ending ? String(last) : now.getPropertyValue(css);
        if (value) copy.style.setProperty(css, value);
      }
  });
  const played = new Map<string, Animation>();
  const key = (a: Animation, list: Element[]) => `${list.indexOf((a.effect as KeyframeEffect).target as Element)} ${pseudo(a)} ${name(a)}`;
  for (const a of sources[0].getAnimations?.({ subtree: true }) ?? []) if (name(a)) played.set(key(a, sources), a);
  for (const copy of copies[0].getAnimations?.({ subtree: true }) ?? []) {
    if (!name(copy)) continue;
    const source = played.get(key(copy, copies));
    const end = source?.effect?.getComputedTiming().endTime;
    try {
      if (!source) copy.cancel();
      else if (source.timeline && !isKind(source.timeline, "DocumentTimeline")) {
        // Driven by scrolling, which a copy doesn't do.
        const { target } = copy.effect as KeyframeEffect;
        const now = getComputedStyle((source.effect as KeyframeEffect).target as Element, pseudo(source) || null);
        copy.cancel();
        if (!pseudo(source))
          for (const p of ["opacity", "transform", "translate", "scale", "rotate", "filter", "clip-path"])
            (target as HTMLElement).style.setProperty(p, now.getPropertyValue(p));
      } else copy.currentTime = source.playState === "running" && typeof end === "number" && Number.isFinite(end) ? end : source.currentTime;
    } catch {
      // It keeps its first frame.
    }
  }
}

const VIEW_UNIT = /(?<![\w.#-])([-+]?(?:\d+\.?\d*|\.\d+))(?:[sdl]?v(w|h|i|b|min|max)|(rem))\b/g;

/** Sizes that go by the page's own width, height or text size, in pixels: the copy is drawn on another page. */
export function sized(css: string): string {
  if (!isFramed()) return css;
  const { innerWidth: w, innerHeight: h } = pageWindow();
  const of: Record<string, number> = { w, i: w, h, b: h, min: Math.min(w, h), max: Math.max(w, h) };
  const rem = Number.parseFloat(getComputedStyle(pageDocument().documentElement).fontSize);
  const same = rem === Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return css.replace(VIEW_UNIT, (all, n: string, view?: string) => (view ? `${(Number(n) * of[view]) / 100}px` : same ? all : `${Number(n) * rem}px`));
}

function ruleText(rule: CSSRule, properties: string[]): string {
  if (isKind(rule, "CSSStyleRule")) {
    const { cssRules, selectorText, style } = rule as CSSStyleRule;
    const nested = cssRules?.length ? [...cssRules].map((r) => ruleText(r, properties)).join("") : "";
    return `${hostSelector(selectorText)}{${sized(style.cssText)}${nested}}`;
  }
  if (isKind(rule, "CSSImportRule")) {
    try {
      return [...((rule as CSSImportRule).styleSheet?.cssRules ?? [])].map((r) => ruleText(r, properties)).join("");
    } catch {
      return "";
    }
  }
  // @property doesn't apply inside shadow roots; keep its initial value as a plain declaration instead.
  if (isKind(rule, "CSSPropertyRule")) {
    const { name, initialValue } = rule as CSSPropertyRule;
    if (initialValue != null) properties.push(`${name}:${sized(initialValue)}`);
    return "";
  }
  const { cssRules, media } = rule as CSSMediaRule;
  // Keyframes are read as they are: their steps aren't rules of their own.
  if (cssRules && !isKind(rule, "CSSKeyframesRule")) {
    const inside = () => [...cssRules].map((r) => ruleText(r, properties)).join("");
    // The copy is drawn on a page of another width, so its answer isn't the one that counts.
    if (isFramed() && isKind(rule, "CSSMediaRule")) return pageWindow().matchMedia(media.mediaText).matches ? inside() : "";
    return `${rule.cssText.slice(0, rule.cssText.indexOf("{"))}{${inside()}}`;
  }
  // Styles after a nested rule are a rule of their own, without a selector.
  return sized(rule.cssText);
}

/** The page's CSS as one sheet that works inside a shadow root. Rebuilt when the page's styles change. */
export function pageSheet(): CSSStyleSheet {
  const page = pageDocument();
  const sheets = [...page.styleSheets];
  const { innerWidth, innerHeight } = pageWindow();
  const key = (isFramed() ? `${innerWidth}x${innerHeight}|` : "") + sheetsKey(page);
  if (cache?.key === key && cache.page === page) return cache.sheet;

  const properties: string[] = [];
  const parts: string[] = [];
  for (const sheet of sheets) {
    if (isElement(sheet.ownerNode) && sheet.ownerNode.id === "point-edit-freeze") continue;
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
  cache = { key, page, sheet };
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
  const { width, height } = layoutSize(el, rect);

  const clone = el.cloneNode(true) as HTMLElement;
  const computed = getComputedStyle(el);
  const fixed: [string, string][] = [
    // Static when it is on the page: then something around it positions its absolutely placed children.
    ["position", anchors(el) ? "relative" : "static"],
    ["inset", "auto"],
    ["margin", "0"],
    ["transform", "none"],
    ["translate", "none"],
    ["scale", "none"],
    ["rotate", "none"],
    ["visibility", "visible"],
    ["box-sizing", "border-box"],
    ["width", `${width}px`],
    ["height", `${height}px`],
    // Percentages of the page's container: here the container is another size. The measured size already keeps to the limits.
    ...["padding-top", "padding-right", "padding-bottom", "padding-left"].map((side): [string, string] => [side, computed.getPropertyValue(side)]),
    ["min-width", "0"],
    ["max-width", "none"],
    ["min-height", "0"],
    ["max-height", "none"],
    ["display", computed.display.startsWith("inline") ? "inline-block" : computed.display],
  ];
  if (el === el.ownerDocument.documentElement) clone.setAttribute(ROOT_ATTR, "");
  if (clone.style) fixed.forEach(([p, v]) => clone.style.setProperty(p, v, "important"));

  // Canvases copy what they show right now; form fields keep their typed values.
  const sources = [el, ...el.querySelectorAll("*")];
  const copies = [clone, ...clone.querySelectorAll("*")];
  sources.forEach((source, i) => {
    const copy = copies[i];
    if (source.localName === "canvas") {
      try {
        (copy as HTMLCanvasElement).getContext("2d")?.drawImage(source as HTMLCanvasElement, 0, 0);
      } catch {
        /* a tainted or lost context leaves it blank */
      }
    } else if (source.localName === "input" || source.localName === "textarea") {
      copy.setAttribute("value", (source as HTMLInputElement).value);
    }
    if (!isFramed()) return;
    // Where it's drawn, the width would pick another picture.
    if (source.localName === "img" && (source as HTMLImageElement).currentSrc) {
      copy.removeAttribute("srcset");
      copy.removeAttribute("loading");
      copy.setAttribute("src", (source as HTMLImageElement).currentSrc);
    } else if (source.localName === "source" && source.parentElement?.localName === "picture") copy.removeAttribute("srcset");
    const inline = copy.getAttribute("style");
    if (inline && inline !== sized(inline)) copy.setAttribute("style", sized(inline));
  });

  // To the size it has on screen: it may be scaled there already.
  const scale = Math.min(maxWidth / rect.width, maxHeight / rect.height, 1) * (rect.width / width);
  const div = (styles: Record<string, string>, child: Node) => {
    const made = document.createElement("div");
    Object.assign(made.style, styles);
    made.append(child);
    return made;
  };

  const around = surroundings(el.parentElement);
  if (around) placeAmongSiblings(around.inner, el, clone);
  const own: Box = { left: rect.left, top: rect.top, width, height };
  const anchor = anchors(el) ? own : anchorBox(el);
  const x = rect.left - anchor.left;
  const y = rect.top - anchor.top;
  const place = div(
    { fontSize: "medium", display: "flow-root", position: "relative", width: `${anchor.width}px`, height: `${anchor.height}px`, marginLeft: `${-x}px`, marginTop: `${-y}px` },
    around?.top ?? clone,
  );
  const frame = div(
    { display: "flow-root", width: `${width}px`, height: `${height}px`, transform: `scale(${scale})`, transformOrigin: "top left" },
    place,
  );
  const box = div({ width: `${Math.ceil(width * scale)}px`, height: `${Math.ceil(height * scale)}px`, overflow: "hidden" }, frame);
  root.replaceChildren(box);

  if (around && el.parentElement) matchTextSize(around.inner, el.parentElement);
  matchAnimations(sources, copies);
  settle(clone, box, scale, sources, copies, rect.height / height, [x, y]);
  // After its layout is final, or there may be nothing to scroll yet.
  sources.forEach((source, i) => {
    const { scrollLeft: left, scrollTop: top } = source;
    if (left || top) copies[i].scrollTo?.({ left, top, behavior: "instant" });
  });
  matchPinned(box, scale, sources, copies, rect.height / height);
  return "ok";
}

/**
 * What stays put while the page scrolls goes by the window there, and here by
 * the copy, which is as long as the whole page. It's drawn where the page has
 * it, so what's measured there is where it shows.
 */
function matchPinned(box: HTMLElement, scale: number, sources: Element[], copies: Element[], stretch: number) {
  const shown = (box.getBoundingClientRect().width / box.offsetWidth) * scale;
  if (!Number.isFinite(shown) || shown <= 0) return;
  const [from, to] = [sources[0].getBoundingClientRect(), copies[0].getBoundingClientRect()];
  sources.forEach((source, i) => {
    const copy = copies[i] as HTMLElement;
    if (!i || !copy.style) return;
    const { position, translate } = getComputedStyle(source);
    if (position !== "fixed" && position !== "sticky") return;
    const there = source.getBoundingClientRect();
    if (!there.width || !there.height) return;
    const put = (name: string, px: number) => copy.style.setProperty(name, `${px}px`, "important");
    if (position === "fixed") {
      const { offsetWidth: w, offsetHeight: h } = source as HTMLElement;
      if (w && h && (Math.abs(copy.offsetWidth - w) > 1 || Math.abs(copy.offsetHeight - h) > 1)) {
        copy.style.setProperty("box-sizing", "border-box", "important");
        for (const [name, px] of [["width", w], ["height", h]] as const) put(name, px);
      }
    }
    const here = copy.getBoundingClientRect();
    const dx = (there.left - from.left) / stretch - (here.left - to.left) / shown;
    const dy = (there.top - from.top) / stretch - (here.top - to.top) / shown;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    const [x = 0, y = 0] = translate && /^-?[\d.]+px/.test(translate) ? translate.split(" ").map(parseFloat) : [];
    // A share of its own size isn't known in pixels: leave it as drawn.
    if (/%/.test(translate)) return;
    copy.style.setProperty("translate", `${x + dx}px ${y + dy}px`, "important");
  });
}

/**
 * Checks the copy against the page and corrects what can't be known up front:
 * a child's margin that moves the whole copy, and whether children sized in
 * percent had a height to go by.
 */
function settle(clone: HTMLElement, box: HTMLElement, scale: number, sources: Element[], copies: Element[], stretch: number, start: [number, number]) {
  if (!clone.style) return;
  // How large the canvas shows it right now.
  const shown = (box.getBoundingClientRect().width / box.offsetWidth) * scale;
  if (!Number.isFinite(shown) || shown <= 0) return;

  const heights = sources.slice(1).map((s) => s.getBoundingClientRect().height / stretch);
  const wrong = () => heights.filter((h, i) => Math.abs(h - copies[i + 1].getBoundingClientRect().height / shown) > 1).length;
  const fixedHeight = clone.style.getPropertyValue("height");
  const before = wrong();
  if (before) {
    clone.style.setProperty("height", "auto", "important");
    clone.style.setProperty("min-height", fixedHeight, "important");
    if (wrong() >= before) {
      clone.style.setProperty("height", fixedHeight, "important");
      clone.style.setProperty("min-height", "0", "important");
    }
  }

  let [left, top] = start;
  const move = () => {
    clone.style.setProperty("margin-left", `${left}px`, "important");
    clone.style.setProperty("margin-top", `${top}px`, "important");
  };
  move();
  for (let i = 0; i < 4; i++) {
    const at = clone.getBoundingClientRect();
    const to = box.getBoundingClientRect();
    const dx = (at.left - to.left) / shown;
    const dy = (at.top - to.top) / shown;
    if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) break;
    left -= dx;
    // A child's larger margin swallows a positive one; only a negative one adds to it.
    top = i === 0 && top > 0 && dy > 0 ? -dy : top - dy;
    move();
  }
}
