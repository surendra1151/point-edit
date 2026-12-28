import { pageDocument } from "../inspect/page";
import type { EditFailure, EditRequest, EditResponse } from "@point-edit/core";
import { runtimeConfig } from "../config";
import { isGoing } from "./compose/pageMoves";
import { queryTagged, type SourceLocation } from "../inspect/componentInfo";

/** What the code editor is open on. */
export type EditTarget = Pick<SourceLocation, "file" | "line" | "column" | "component">;

/** Edits not saved yet. Kept for the tab, so a page reload (or a crash) doesn't lose them. */
export type Unsaved = EditTarget & { code: string; revision: string; whole: boolean; note?: string };

const KEY = "pe:edit";
const PAUSED = "pe:edit-paused";

export function unsavedEdit(): Unsaved | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Unsaved | null;
    return v && typeof v.code === "string" && typeof v.file === "string" && typeof v.revision === "string" ? v : null;
  } catch {
    return null;
  }
}

export function keepUnsaved(edit: Unsaved | null) {
  try {
    if (edit) sessionStorage.setItem(KEY, JSON.stringify(edit));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked or full; the edit then lives only as long as the page.
  }
}

/** Set while Dev Mode is open. The Vite plugin's loading note reads it too. */
const OPEN = "pe:open";
const reloaded = () => (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload";

/** Dev Mode opens again by itself after a reload (the dev server makes some) when it was open, on a page it went to itself, and wherever it has unsaved edits. */
export const reopensForEdit = () => {
  try {
    if ((reloaded() || isGoing()) && sessionStorage.getItem(OPEN) === "1") return true;
    return unsavedEdit() !== null && sessionStorage.getItem(PAUSED) === null;
  } catch {
    return false;
  }
};
export function rememberOpen(open: boolean) {
  try {
    if (open) {
      sessionStorage.removeItem(PAUSED);
      sessionStorage.setItem(OPEN, "1");
    } else {
      sessionStorage.setItem(PAUSED, "1");
      sessionStorage.removeItem(OPEN);
    }
  } catch {
    // As above.
  }
}

/** How much of the window the editor takes, from the right. */
// About a third of the window: the live page narrows to make room, and still has space for its own layout.
export const editorWidth = () => Math.round(Math.min(640, Math.max(360, window.innerWidth * 0.36)));

/** One request to the dev server's edit endpoint. */
export async function ask(request: EditRequest): Promise<EditResponse> {
  const failed = (error: string): EditFailure => ({ ok: false, reason: "error", error });
  const endpoint = runtimeConfig().editEndpoint;
  if (!endpoint) return failed("Editing needs the Vite dev server (@point-edit/vite-plugin).");
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    return ((await res.json().catch(() => null)) as EditResponse | null) ?? failed(`The dev server answered ${res.status}.`);
  } catch {
    return failed("Couldn't reach the dev server. Your edits are still here.");
  }
}

/** After a save the page hot-reloads. A component that throws takes the whole app down with it. */
export async function pageBroke(hadPage: boolean): Promise<string | null> {
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (pageDocument().querySelector("vite-error-overlay")) return "the page showed a build error";
  }
  return hadPage && !queryTagged().length ? "the page went blank" : null;
}
