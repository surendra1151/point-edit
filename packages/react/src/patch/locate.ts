import { instancesOf, parsePeId, queryTagged } from "../inspect/componentInfo";
import { isMore } from "../inspect/notes";
import { POINT_EDIT } from "../config";
import type { ChangeRecord } from "./changes";

/**
 * Finds a change's elements on the page after the source changed. The exact
 * data-pe-id comes first; if an edit moved the element to another line (an
 * agent added lines above it), the closest element with the same file,
 * component and tag stands in.
 */
export function locate(change: ChangeRecord): Element[] {
  if (!change.peId) return [];
  const exact = instancesOf(change.peId);
  if (exact.length || !change.file || !change.line) return exact;

  const groups = new Map<string, Element[]>();
  for (const el of queryTagged()) {
    if (isMore(el)) continue;
    const id = el.getAttribute(POINT_EDIT.attr)!;
    const loc = parsePeId(id);
    if (!loc || loc.file !== change.file || loc.component !== change.component) continue;
    if (el.tagName.toLowerCase() !== change.tag) continue;
    groups.set(id, [...(groups.get(id) ?? []), el]);
  }
  let best: Element[] = [];
  let bestScore = Infinity;
  for (const [id, els] of groups) {
    const loc = parsePeId(id)!;
    // Prefer the nearest line; a group of the same size breaks ties.
    const score = Math.abs(loc.line - change.line) * 2 + (els.length === change.instances ? 0 : 1);
    if (score < bestScore) {
      bestScore = score;
      best = els;
    }
  }
  return best;
}
