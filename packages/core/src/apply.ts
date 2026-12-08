/**
 * Apply to code: kept changes become edits to the JSX that rendered the
 * element. Only edits that can be made exactly are written (class names in
 * string literals, template strings and cn()/clsx() calls, plain text); the
 * rest go to an editor or coding agent as a prompt.
 */

/** Ops that can be written to source. setStyle is not one: it goes to the agent prompt. */
export type SourceOp =
  | { op: "addClass"; classes: string[] }
  | { op: "removeClass"; classes: string[] }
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
};

export type EditOutcome = { id: string; ok: true } | { id: string; ok: false; reason: string };

export type PlannedFile = {
  file: string;
  /** Unified diff of the whole file. */
  diff: string;
  additions: number;
  deletions: number;
};

export type ApplyPlan = { planId: string; files: PlannedFile[]; outcomes: EditOutcome[] };

export type ApplyRequest =
  | { action: "plan"; edits: SourceEdit[] }
  | { action: "write"; planId: string }
  | { action: "undo"; applyId: string };

export type ApplyResponse =
  | ({ ok: true; action: "plan" } & ApplyPlan)
  | { ok: true; action: "write"; applyId: string; files: string[] }
  | { ok: true; action: "undo"; files: string[] }
  | { ok: false; error: string };

/** Dev-server endpoint for plan, write and undo. */
export const DEV_APPLY_ENDPOINT = "/__point-edit/apply";
