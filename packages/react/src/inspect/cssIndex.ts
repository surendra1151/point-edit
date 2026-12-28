import { POINT_EDIT } from "../config";
import { isElement, isKind, pageDocument, pageWindow } from "./page";
/**
 * A flat index of the page's CSS rules, so the CSS Detective can ask which
 * rules match an element, which layer each lives in, and whether a class has
 * any CSS at all. Rebuilt only when the page's stylesheets change.
 */

export type IndexedRule = {
  rule: CSSStyleRule;
  /** Position in the cascade's source order. */
  order: number;
  /** `@layer` name, or null for unlayered CSS (which beats every layer). */
  layer: string | null;
  /** Inside a nested rule (`&:hover`) or a @media/@supports that doesn't apply right now. */
  inactive: boolean;
  /** The class when the selector is just `.that-class`, the shape of a Tailwind utility. */
  onlyClass: string | null;
};

export type CssIndex = {
  rules: IndexedRule[];
  /** Every class name that appears in some selector. */
  known: Set<string>;
  /** Layer name → rank; later-declared layers win. */
  layerRank: Map<string, number>;
  /** The page looks like it uses Tailwind (so "no CSS for this utility" is meaningful). */
  tailwind: boolean;
};

/** Reads class names out of a selector, undoing CSS escapes (`.hover\:bg-x` → `hover:bg-x`). */
export function selectorClasses(selector: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < selector.length; i++) {
    // A "." before a bare digit is a decimal (`[x='1.5']`, `0.5s`), not a class. Escaped digits (`.\32 xl`) are classes.
    if (selector[i] !== "." || /\d/.test(selector[i + 1] ?? "")) continue;
    let name = "";
    let j = i + 1;
    while (j < selector.length) {
      const ch = selector[j];
      if (ch === "\\") {
        const hex = /^[0-9a-fA-F]{1,6} ?/.exec(selector.slice(j + 1));
        if (hex) {
          name += String.fromCodePoint(parseInt(hex[0], 16));
          j += 1 + hex[0].length;
        } else {
          name += selector[j + 1] ?? "";
          j += 2;
        }
        continue;
      }
      if (/[\s.#:[\]>+~,()*='"|^$&{}]/.test(ch)) break;
      name += ch;
      j++;
    }
    if (name) out.push(name);
    i = j - 1;
  }
  return out;
}

function onlyClassOf(selector: string): string | null {
  const s = selector.trim();
  if (!s.startsWith(".") || s.includes(",")) return null;
  const names = selectorClasses(s);
  if (names.length !== 1) return null;
  return `.${CSS.escape(names[0])}` === s ? names[0] : null;
}

function conditionHolds(rule: CSSRule): boolean {
  if ("media" in rule && isKind(rule.media, "MediaList")) {
    const text = (rule.media as MediaList).mediaText;
    return !text || pageWindow().matchMedia(text).matches;
  }
  if (isKind(rule, "CSSSupportsRule")) {
    try {
      return CSS.supports((rule as CSSSupportsRule).conditionText);
    } catch {
      return true;
    }
  }
  return true;
}

const isStyleRule = (r: CSSRule): r is CSSStyleRule => isKind(r, "CSSStyleRule");
const isLayerBlock = (r: CSSRule): r is CSSLayerBlockRule => isKind(r, "CSSLayerBlockRule");
const isLayerStatement = (r: CSSRule): r is CSSLayerStatementRule => isKind(r, "CSSLayerStatementRule");
const isImport = (r: CSSRule): r is CSSImportRule => isKind(r, "CSSImportRule");

let cache: { key: string; page: Document; index: CssIndex } | null = null;

function sheetsKey(): string {
  const page = pageDocument();
  // Which rules apply goes by the page's width.
  let key = `${pageWindow().innerWidth}:${page.styleSheets.length}`;
  for (const sheet of Array.from(page.styleSheets)) {
    try {
      key += `:${sheet.cssRules.length}`;
    } catch {
      key += ":x";
    }
  }
  // Our own utilities style grows as previews add classes.
  key += `:${page.getElementById("point-edit-utilities")?.textContent?.length ?? 0}`;
  return key;
}

export function cssIndex(): CssIndex {
  const key = sheetsKey();
  if (cache && cache.key === key && cache.page === pageDocument()) return cache.index;

  const index: CssIndex = { rules: [], known: new Set(), layerRank: new Map(), tailwind: false };
  let order = 0;

  const declareLayer = (name: string) => {
    if (!index.layerRank.has(name)) index.layerRank.set(name, index.layerRank.size);
  };

  const visit = (list: CSSRuleList, layer: string | null, inactive: boolean, nested: boolean) => {
    for (const rule of Array.from(list)) {
      if (isStyleRule(rule)) {
        const selector = rule.selectorText;
        for (const name of selectorClasses(selector)) index.known.add(name);
        if (!index.tailwind && (layer === "utilities" || rule.style.getPropertyValue("--tw-shadow") || selector.includes("--tw"))) {
          index.tailwind = true;
        }
        index.rules.push({
          rule,
          order: order++,
          layer,
          inactive: inactive || nested,
          onlyClass: nested ? null : onlyClassOf(selector),
        });
        // CSS nesting: Tailwind v4 writes variants as `.hover\:x { &:hover { … } }`.
        if (rule.cssRules?.length) visit(rule.cssRules, layer, inactive, true);
      } else if (isLayerBlock(rule)) {
        const name = layer ? `${layer}.${rule.name}` : rule.name;
        declareLayer(name);
        if (name === "utilities") index.tailwind = true;
        visit(rule.cssRules, name, inactive, nested);
      } else if (isLayerStatement(rule)) {
        rule.nameList.forEach((n) => declareLayer(layer ? `${layer}.${n}` : n));
      } else if (isImport(rule)) {
        const name = rule.layerName ?? null;
        if (name) declareLayer(name);
        try {
          if (rule.styleSheet) visit(rule.styleSheet.cssRules, name ?? layer, inactive, nested);
        } catch {
          /* cross-origin */
        }
      } else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) {
        visit((rule as CSSGroupingRule).cssRules, layer, inactive || !conditionHolds(rule), nested);
      }
    }
  };

  for (const sheet of Array.from(pageDocument().styleSheets)) {
    // Dev Mode's own styles on the page (its cursor, Freeze) aren't the app's.
    if (sheet.disabled || (isElement(sheet.ownerNode) && sheet.ownerNode.hasAttribute(POINT_EDIT.styleAttr))) continue;
    try {
      visit(sheet.cssRules, null, false, false);
    } catch {
      /* Cross-origin sheets can't be read; we just don't know their rules. */
    }
  }

  cache = { key, page: pageDocument(), index };
  return index;
}

/**
 * Which layer's normal styles win: above 0 when it's `a`. Styles outside any
 * layer beat them all, and styles directly in a layer beat its sublayers.
 */
export function compareLayers(a: string | null, b: string | null, rank: Map<string, number>): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const [x, y] = [a.split("."), b.split(".")];
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  if (i === x.length) return 1;
  if (i === y.length) return -1;
  const at = (parts: string[]) => rank.get(parts.slice(0, i + 1).join(".")) ?? -1;
  return at(x) - at(y);
}

/** Rough selector specificity as [ids, classes, types], for the part of a selector list that matches. */
export function specificity(el: Element, selectorText: string): [number, number, number] {
  let best: [number, number, number] = [0, 0, 0];
  for (const part of selectorText.split(/,(?![^(]*\))/)) {
    let matches = false;
    try {
      matches = el.matches(part);
    } catch {
      continue;
    }
    if (!matches) continue;
    const s = part.replace(/:where\([^)]*\)/g, "").replace(/\\./g, "x");
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes =
      (s.match(/\.[\w-]+/g) ?? []).length +
      (s.match(/\[[^\]]*\]/g) ?? []).length +
      (s.match(/:(?!:)[\w-]+/g) ?? []).filter((p) => !/^:(is|not|has)$/.test(p)).length;
    const types = (s.replace(/\[[^\]]*\]|\([^)]*\)/g, "").match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length +
      (s.match(/::[\w-]+/g) ?? []).length;
    const spec: [number, number, number] = [ids, classes, types];
    if (compareSpec(spec, best) > 0) best = spec;
  }
  return best;
}

export function compareSpec(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** Where a rule came from, e.g. `index.css` (Vite dev tags its <style> elements with the file). */
export function ruleOrigin(rule: CSSRule): string {
  let sheet = rule.parentStyleSheet;
  while (sheet?.ownerRule?.parentStyleSheet) sheet = sheet.ownerRule.parentStyleSheet;
  const owner = sheet?.ownerNode;
  const devId = isElement(owner) ? owner.getAttribute("data-vite-dev-id") : null;
  const path = devId ?? sheet?.href ?? null;
  if (!path) return "a <style> tag";
  return path.split("?")[0].split("/").pop() || path;
}
