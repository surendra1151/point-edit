import type { SourceLocation } from "../inspect/componentInfo";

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

/** After a reload, Dev Mode opens again by itself when it was open on unsaved edits. */
export const reopensForEdit = () => {
  try {
    return unsavedEdit() !== null && sessionStorage.getItem(PAUSED) === null;
  } catch {
    return false;
  }
};
export function rememberOpen(open: boolean) {
  try {
    if (open) sessionStorage.removeItem(PAUSED);
    else sessionStorage.setItem(PAUSED, "1");
  } catch {
    // As above.
  }
}

/** How much of the window the editor takes, from the right. */
export const editorWidth = () => Math.round(Math.min(640, Math.max(360, window.innerWidth * 0.46)));
