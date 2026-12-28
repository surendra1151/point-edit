import { pageDocument, pageWindow } from "../../inspect/page";
import { SHOWN_KEY, type ReachablePart } from "@point-edit/core";
import { POINT_EDIT } from "../../config";
import { ask } from "../editing";

/**
 * Shows a part that's hidden right now, such as what's said while a list
 * loads, without touching the code: the page's own condition is overruled in
 * this tab, and the file runs again.
 */

type Place = { file: string; line: number; column: number };
const keyOf = ({ file, line, column }: Place) => `${file}:${line}:${column}`;
/** The view that's looked at: its component, and the condition it waits for. */
export const looked: { current: { in: string; when: string } | null; leaving?: ReturnType<typeof setTimeout> } = { current: null };

let file: string | null = null;
let style: HTMLStyleElement | null = null;
/** What the page last ran with: asking for the same again would only redraw it. */
let last = "";

export async function showOnly(what: { part: ReachablePart; others: ReachablePart[] } | null) {
  const before = file;
  if (!what && !before) return;
  style?.remove();
  style = null;
  const world = pageWindow() as unknown as Record<string, unknown>;
  if (!what) {
    file = null;
    delete world[SHOWN_KEY];
  } else {
    const { part, others } = what;
    file = part.at.file;
    // Loading, failed and empty never show together, nor beside the items.
    const hides = part.preview?.hides ?? [];
    world[SHOWN_KEY] = { ...(hides.length && Object.fromEntries(others.map((o) => [keyOf(o.at), false]))), [keyOf(part.at)]: true };
    if (hides.length) {
      style = pageDocument().createElement("style");
      style.textContent = hides.map((h) => `[${POINT_EDIT.attr}^="${CSS.escape(keyOf(h))}:"]{display:none!important}`).join("");
      pageDocument().head.append(style);
    }
  }
  const now = JSON.stringify([world[SHOWN_KEY], file]);
  if (now === last) return;
  last = now;
  for (const f of new Set([before, file])) if (f) await ask({ action: "redraw", file: f });
}
