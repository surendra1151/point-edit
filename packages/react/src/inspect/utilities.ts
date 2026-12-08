/**
 * Recognises Tailwind utility classes and says which CSS property each one
 * sets, so two classes setting the same thing (p-2 and p-4) can be caught.
 * Not every Tailwind utility is listed, only the ones people commonly mix up;
 * an unknown class is simply never reported.
 */

export type Utility = {
  /** The class as written, e.g. `md:hover:p-4`. */
  className: string;
  /** `md:hover`, or "" for none. */
  variants: string;
  /** The class without variants, `!` or a leading `-`, e.g. `p-4`. */
  base: string;
  /** What it sets, e.g. "padding" or "border-color-t". Classes with the same variants and key conflict. */
  key: string;
  /** Readable name of what it sets, e.g. "padding". */
  label: string;
};

/** Splits on `:` outside brackets, so `bg-[url(a:b)]` stays whole. */
function splitVariants(cls: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < cls.length; i++) {
    const ch = cls[i];
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    else if (ch === ":" && depth === 0) {
      parts.push(cls.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(cls.slice(start));
  return parts;
}

const SIDES = "(?:-(t|r|b|l|x|y|s|e|tl|tr|br|bl|ss|se|es|ee))?";

/** [pattern, key, label]. The first match wins, so specific patterns come before broad ones. */
const RULES: [RegExp, string | ((m: RegExpExecArray) => string), string][] = [
  [/^(block|inline-block|inline|flex|inline-flex|grid|inline-grid|hidden|contents|table|flow-root|list-item)$/, "display", "display"],
  [/^(static|fixed|absolute|relative|sticky)$/, "position", "position"],
  [/^flex-(row|col)(-reverse)?$/, "flex-direction", "flex direction"],
  [/^flex-(wrap|nowrap|wrap-reverse)$/, "flex-wrap", "flex wrap"],
  [/^flex-(1|auto|initial|none|\d+|\[.+\])$/, "flex", "flex"],
  [/^(grow|shrink)(-\d+)?$/, (m) => m[1], "flex grow/shrink"],
  [/^basis-/, "flex-basis", "flex basis"],
  [/^justify-(start|end|center|between|around|evenly|stretch|normal|end-safe|center-safe)$/, "justify-content", "justify-content"],
  [/^justify-items-/, "justify-items", "justify-items"],
  [/^items-/, "align-items", "align-items"],
  [/^content-(start|end|center|between|around|evenly|stretch|normal|baseline)$/, "align-content", "align-content"],
  [/^self-/, "align-self", "align-self"],
  [/^gap-([xy])-/, (m) => `gap-${m[1]}`, "gap"],
  [/^gap-/, "gap", "gap"],
  [/^space-([xy])-/, (m) => `space-${m[1]}`, "spacing between children"],
  [/^grid-cols-/, "grid-template-columns", "grid columns"],
  [/^grid-rows-/, "grid-template-rows", "grid rows"],
  [/^col-span-/, "grid-column", "column span"],
  [/^(p|px|py|pt|pr|pb|pl|ps|pe)-/, (m) => m[1], "padding"],
  [/^(m|mx|my|mt|mr|mb|ml|ms|me)-/, (m) => m[1], "margin"],
  [/^(w|h|min-w|min-h|max-w|max-h|size)-/, (m) => m[1], "size"],
  [/^(inset|inset-x|inset-y|top|right|bottom|left|start|end)-/, (m) => m[1], "offset"],
  [/^z-/, "z-index", "z-index"],
  [/^opacity-/, "opacity", "opacity"],
  [/^text-(left|center|right|justify|start|end)$/, "text-align", "text alignment"],
  [/^text-(ellipsis|clip)$/, "text-overflow", "text overflow"],
  [/^text-(wrap|nowrap|balance|pretty)$/, "text-wrap", "text wrap"],
  [/^text-(xs|sm|base|lg|xl|\dxl)(\/.+)?$/, "font-size", "font size"],
  [/^text-\[(\d|\.)[^\]]*(px|rem|em)\]$/, "font-size", "font size"],
  [/^text-/, "color", "text colour"],
  [/^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/, "font-weight", "font weight"],
  [/^font-(sans|serif|mono)$/, "font-family", "font family"],
  [/^leading-/, "line-height", "line height"],
  [/^tracking-/, "letter-spacing", "letter spacing"],
  [/^(uppercase|lowercase|capitalize|normal-case)$/, "text-transform", "text case"],
  [/^(underline|overline|line-through|no-underline)$/, "text-decoration-line", "text decoration"],
  [/^whitespace-/, "white-space", "white-space"],
  [/^line-clamp-/, "line-clamp", "line clamp"],
  [/^bg-(cover|contain|auto)$/, "background-size", "background size"],
  [/^bg-(fixed|local|scroll)$/, "background-attachment", "background attachment"],
  [/^bg-(no-repeat|repeat(-[xy]|-round|-space)?)$/, "background-repeat", "background repeat"],
  [/^bg-(center|top|bottom|left|right|left-top|left-bottom|right-top|right-bottom)$/, "background-position", "background position"],
  [/^bg-(linear|radial|conic|gradient|none)/, "background-image", "background image"],
  [/^bg-(clip|origin|blend)-/, "", ""],
  [/^bg-/, "background-color", "background colour"],
  [new RegExp(`^border${SIDES}(-(\\d+|\\[\\d[^\\]]*\\]))?$`), (m) => `border-width${m[1] ? `-${m[1]}` : ""}`, "border width"],
  [/^border-(solid|dashed|dotted|double|none|hidden)$/, "border-style", "border style"],
  [/^border-(collapse|separate|spacing)/, "", ""],
  [new RegExp(`^border${SIDES}-`), (m) => `border-color${m[1] ? `-${m[1]}` : ""}`, "border colour"],
  [new RegExp(`^rounded${SIDES}(-.+)?$`), (m) => `radius${m[1] ? `-${m[1]}` : ""}`, "corner radius"],
  [/^shadow(-(2xs|xs|sm|md|lg|xl|2xl|none|inner|\[.+\]))?$/, "box-shadow", "shadow"],
  [/^shadow-/, "shadow-color", "shadow colour"],
  [/^ring(-\d+)?$/, "ring-width", "ring width"],
  [/^ring-offset-/, "", ""],
  [/^ring-/, "ring-color", "ring colour"],
  [/^overflow(-[xy])?-/, (m) => `overflow${m[1] ?? ""}`, "overflow"],
  [/^object-(contain|cover|fill|none|scale-down)$/, "object-fit", "object fit"],
  [/^aspect-/, "aspect-ratio", "aspect ratio"],
  [/^cursor-/, "cursor", "cursor"],
  [/^duration-/, "transition-duration", "transition duration"],
  [/^ease-/, "transition-timing-function", "easing"],
  [/^(translate-[xy]|scale|scale-[xy]|rotate)-/, (m) => m[1], "transform"],
];

export function parseUtility(className: string): Utility | null {
  const parts = splitVariants(className);
  let base = parts.pop() ?? "";
  const variants = parts.join(":");
  base = base.replace(/^!|!$/g, "").replace(/^-/, "");
  for (const [pattern, key, label] of RULES) {
    const m = pattern.exec(base);
    if (!m) continue;
    const k = typeof key === "function" ? key(m) : key;
    if (!k) return null;
    return { className, variants, base, key: k, label };
  }
  return null;
}
