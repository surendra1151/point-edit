import { isKind, pageDocument } from "../inspect/page";
import { runtimeConfig } from "../config";

/**
 * Makes sure classes added by a patch have CSS on the page. A host app's
 * stylesheet only holds the utilities its source uses, so new ones are
 * compiled by the dev server and injected into one <style> element.
 */

const STYLE_ID = "point-edit-utilities";
const requested = new Set<string>();

/** Every class selector the page's readable stylesheets define. */
function knownClasses(): Set<string> {
  const known = new Set<string>();
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (isKind(rule, "CSSStyleRule")) {
        for (const match of (rule as CSSStyleRule).selectorText.matchAll(/\.((?:\\.|[^\s.:#[\],>+~()])+)/g)) {
          // Selectors are escaped (`.hover\:shadow-md`); compare against the raw class name.
          known.add(match[1].replace(/\\(.)/g, "$1"));
        }
      }
      if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) visit((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of Array.from(pageDocument().styleSheets)) {
    try {
      visit(sheet.cssRules);
    } catch {
      // Cross-origin stylesheets can't be read; their classes count as unknown.
    }
  }
  return known;
}

/**
 * Returns the classes that still have no CSS after trying to compile them
 * (empty when everything will render).
 */
export async function ensureCss(classes: string[]): Promise<string[]> {
  if (!classes.length) return [];
  const known = knownClasses();
  const missing = classes.filter((c) => !known.has(c));
  if (!missing.length) return [];

  const endpoint = runtimeConfig().cssEndpoint;
  if (!endpoint) return missing;

  missing.forEach((c) => requested.add(c));
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classes: Array.from(requested) }),
    });
    const { css } = (await res.json()) as { css: string | null };
    if (!css) return missing;
    const page = pageDocument();
    let style = page.getElementById(STYLE_ID);
    if (!style) {
      style = page.createElement("style");
      style.id = STYLE_ID;
      page.head.appendChild(style);
    }
    // The compiler returns CSS for every class requested so far, so replace rather than append.
    style.textContent = css;
    // An open draft copies the page's CSS into its shadow root.
    window.dispatchEvent(new Event("pe:css"));
  } catch {
    return missing;
  }
  const nowKnown = knownClasses();
  return missing.filter((c) => !nowKnown.has(c));
}
