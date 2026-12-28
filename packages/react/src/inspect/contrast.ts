/**
 * WCAG contrast for an element's text against what is actually behind it.
 * Computed colours can come back in any format (Tailwind v4 uses oklch), so a
 * 1×1 canvas does the conversion to sRGB for us.
 */

type Rgba = [number, number, number, number];

let ctx: CanvasRenderingContext2D | null = null;

function toRgba(color: string): Rgba | null {
  ctx ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}

/** `top` drawn over an opaque `bottom`. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [
    top[0] * a + bottom[0] * (1 - a),
    top[1] * a + bottom[1] * (1 - a),
    top[2] * a + bottom[2] * (1 - a),
    1,
  ];
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export type ContrastResult = {
  ratio: number;
  fg: string;
  bg: string;
  largeText: boolean;
  /** WCAG AA: 4.5:1, or 3:1 for large text. */
  passesAA: boolean;
  /** True when a gradient/image sits behind the text, so the real background varies. */
  approximate: boolean;
};

const css = ([r, g, b]: Rgba) => `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`;

export function contrastOf(el: Element): ContrastResult | null {
  const style = getComputedStyle(el);
  const fgRaw = toRgba(style.color);
  if (!fgRaw) return null;

  // Collect background layers from the element up to the first opaque one.
  const layers: Rgba[] = [];
  let approximate = false;
  let node: Element | null = el;
  while (node) {
    const s = getComputedStyle(node);
    if (s.backgroundImage && s.backgroundImage !== "none") approximate = true;
    const bg = toRgba(s.backgroundColor);
    if (bg && bg[3] > 0) {
      layers.push(bg);
      if (bg[3] >= 1) break;
    }
    node = node.parentElement;
  }

  // An <img>, <video> or <canvas> painted behind the text also makes the background vary.
  const r = el.getBoundingClientRect();
  if (!approximate && r.width > 0 && r.height > 0) {
    const behind = el.ownerDocument.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    approximate = behind.some(
      (b) =>
        b !== el &&
        !el.contains(b) &&
        !b.closest("[data-pe-overlay]") &&
        ["IMG", "VIDEO", "CANVAS"].includes(b.tagName),
    );
  }

  // Composite from the bottom up; assume white page if nothing is opaque.
  let bg: Rgba = [255, 255, 255, 1];
  for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
  const fg = over(fgRaw, bg);

  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

  const size = parseFloat(style.fontSize);
  const bold = Number(style.fontWeight) >= 700;
  const largeText = size >= 24 || (bold && size >= 18.66);

  return {
    ratio,
    fg: css(fg),
    bg: css(bg),
    largeText,
    passesAA: ratio >= (largeText ? 3 : 4.5),
    approximate,
  };
}
