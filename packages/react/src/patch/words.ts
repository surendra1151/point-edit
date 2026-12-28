import { pageDocument } from "../inspect/page";
import type { WordsFound, WordsRequest, WordsResponse } from "@point-edit/core";
import { valuesIn } from "@point-edit/core";
import { runtimeConfig } from "../config";
import { componentChain, isOverlayNode, nearestSource, scopes } from "../inspect/componentInfo";

/** Text the code only names, kept in language files: asking the dev server for it. */
export async function askWords<A extends WordsRequest["action"]>(
  request: Extract<WordsRequest, { action: A }>,
): Promise<Extract<WordsResponse, { ok: true; action: A }> | { ok: false; error: string }> {
  try {
    const res = await fetch(runtimeConfig().wordsEndpoint ?? "", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    return (await res.json().catch(() => null)) ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

/** The page's texts, without Dev Mode's own. */
function* texts(): Generator<string> {
  for (const scope of scopes()) {
    const walker = document.createTreeWalker("body" in scope ? scope.body : scope, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      const text = n.data.replace(/\s+/g, " ").trim();
      if (text && n.parentElement && !/^(?:SCRIPT|STYLE)$/.test(n.parentElement.tagName) && !isOverlayNode(n.parentElement)) yield text;
    }
  }
}

/** The language-file entry behind words on the page. `why` when there is one that can't be changed here. */
export async function findWords(el: Element, shown: string): Promise<{ found?: WordsFound; why?: string }> {
  const { source } = nearestSource(el);
  if (!source || !runtimeConfig().wordsEndpoint) return {};
  const page = new Set<string>();
  for (const text of texts()) {
    if (text.length < 200 && /\p{L}{2}/u.test(text)) page.add(text);
    if (page.size >= 150) break;
  }
  const around = componentChain(el).reverse().map((c) => c.source.file);
  const { file, line, column } = source;
  const r = await askWords<"find">({ action: "find", file, line, column, shown, around: [...new Set(around)].filter((f) => f !== file), page: [...page], lang: pageDocument().documentElement.lang });
  return r.ok ? { found: r.found, why: r.why } : { why: r.error };
}

/** Whether the page comes to show a language file's text, given a moment to reload it. */
export async function comesToShow(template: string, timeoutMs = 3000): Promise<boolean> {
  for (const until = Date.now() + timeoutMs; ; ) {
    for (const text of texts()) if (valuesIn(template, text)) return true;
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 150));
  }
}
