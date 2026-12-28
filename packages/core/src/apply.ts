/**
 * Apply to code: kept changes become edits to the JSX that rendered the
 * element. Only edits that can be made exactly are written (class names in
 * string literals, template strings and cn()/clsx() calls, plain text, and
 * declarations of a styled component in the same file); the rest go to an
 * editor or coding agent as a prompt.
 */

/** Ops that can be written to source. setStyle only where the element's styles are CSS text in the same file. */
export type SourceOp =
  | { op: "addClass"; classes: string[] }
  | { op: "removeClass"; classes: string[] }
  | { op: "setStyle"; property: string; value: string }
  | { op: "setText"; text: string };

/** One kept change, aimed at the JSX element that `data-pe-id` points to. */
export type SourceEdit = {
  /** The change's id, so results map back to the Changes list. */
  id: string;
  /** Project-relative path, as in data-pe-id. */
  file: string;
  line: number;
  column: number;
  ops: SourceOp[];
  /**
   * The element's opening tag as it was when the change was kept (see
   * ElementLook). When set, the edit is written only to an element that still
   * looks like this; if lines were added above it, it's found at its new line.
   */
  expect?: string;
};

/** Where a kept change's element is, and how it looked then. */
export type LookAt = { id: string; file: string; line: number; column: number; expect?: string; /** Also say whether style changes can be written. */ styles?: boolean; /** Also say whether these words, as shown on the page, are written right there. */ text?: string };

/**
 * How that element looks in the code now. `look` is its opening tag with
 * whitespace collapsed, such as `<button type="button" className="p-2">`.
 * same: as expected, where expected. moved: as expected, at another line.
 * changed: its opening tag was edited. gone: no such element any more.
 * unreadable: the file can't be read or parsed right now (say, half-typed).
 */
export type ElementLook = {
  id: string;
  status: "same" | "moved" | "changed" | "gone" | "unreadable";
  line?: number;
  column?: number;
  look?: string;
  /** Why a style change (setStyle) can't be written for it. Left out when it can. */
  noStyles?: string;
  /** Where its words come from, when they aren't written in the element itself. */
  textFrom?: "expression" | "component" | "elsewhere";
};

/** `note`: what else the edit changes, for the review. */
export type EditOutcome = { id: string; ok: true; note?: string } | { id: string; ok: false; reason: string };

export type PlannedFile = {
  file: string;
  /** Unified diff of the whole file. */
  diff: string;
  additions: number;
  deletions: number;
};

export type ApplyPlan = { planId: string; files: PlannedFile[]; outcomes: EditOutcome[] };

export type ApplyRequest =
  /** `dry` only says what could be written; the plan isn't kept. */
  | { action: "plan"; edits: SourceEdit[]; dry?: boolean }
  | { action: "write"; planId: string }
  | { action: "undo" | "redo"; applyId: string }
  /** What became of a write, undo or redo whose answer never came: the app loaded itself anew in between. */
  | { action: "state"; applyId: string }
  | { action: "look"; at: LookAt[] };

export type ApplyResponse =
  | ({ ok: true; action: "plan" } & ApplyPlan)
  | { ok: true; action: "write"; applyId: string; files: string[] }
  | { ok: true; action: "undo" | "redo"; files: string[] }
  | { ok: true; action: "state"; state: "applied" | "undone" | "none" }
  | { ok: true; action: "look"; looks: ElementLook[] }
  /** `again`: an undo that changed nothing and can be tried again, once what stopped it is fixed. */
  | { ok: false; error: string; again?: boolean };

/** Why an edit can't be written when its element changed in the code after the change was kept. */
export const CHANGED_IN_CODE = "This part changed in your code since you kept the change. Re-apply it on the new code, or discard it.";
export const GONE_FROM_CODE = "This part is no longer in your code, so the change has nowhere to go.";

/** Dev-server endpoint for plan, write and undo. */
export const DEV_APPLY_ENDPOINT = "/__point-edit/apply";
