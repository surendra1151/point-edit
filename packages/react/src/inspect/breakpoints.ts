import { isKind, pageDocument } from "./page";
import { POINT_EDIT } from "../config";

/** The widths where the app's own styles change, smallest first, in pixels. */
export function breakpointsOf(page: Document = pageDocument()): number[] {
  const found = new Set<number>();
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (isKind(rule, "CSSMediaRule")) widthsIn((rule as CSSMediaRule).media.mediaText).forEach((w) => found.add(w));
      if (isKind(rule, "CSSImportRule")) read((rule as CSSImportRule).styleSheet);
      else if ((rule as CSSGroupingRule).cssRules) visit((rule as CSSGroupingRule).cssRules);
    }
  };
  const read = (sheet: CSSStyleSheet | null) => {
    try {
      if (sheet) visit(sheet.cssRules);
    } catch {
      // Another site's stylesheet can't be read, such as a web font's. The rest can.
    }
  };
  for (const sheet of page.styleSheets) if (!(sheet.ownerNode as Element | null)?.hasAttribute(POINT_EDIT.styleAttr)) read(sheet);
  return [...found].sort((a, b) => a - b);
}

/** The first width each condition starts to count or stops counting at: 768 for `(min-width: 768px)`, and for `(max-width: 767px)`. */
export function widthsIn(media: string): number[] {
  const out: number[] = [];
  const px = (n: string, unit: string) => Number(n) * (unit === "px" ? 1 : 16);
  const add = (n: number, from: boolean) => {
    const at = from ? Math.ceil(n) : Math.floor(n) + 1;
    if (at > 200 && at < 4000) out.push(at);
  };
  const size = "([\\d.]+)(px|rem|em)";
  // `from`: the width itself is on the upper side.
  for (const [, side, n, unit] of media.matchAll(new RegExp(`\\b(min|max)-width:\\s*${size}`, "g"))) add(px(n, unit), side === "min");
  for (const [, op, n, unit] of media.matchAll(new RegExp(`\\bwidth\\s*([<>]=?)\\s*${size}`, "g"))) add(px(n, unit), op === ">=" || op === "<");
  for (const [, n, unit, op] of media.matchAll(new RegExp(`${size}\\s*([<>]=?)\\s*width\\b`, "g"))) add(px(n, unit), op === "<=" || op === ">");
  return out;
}
