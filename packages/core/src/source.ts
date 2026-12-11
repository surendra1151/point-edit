import type { ApplyPlan } from "./apply.js";

/** Dev only: the source code shown for the selection in the inspector. */
export const DEV_SOURCE_ENDPOINT = "/__point-edit/source";

/** A tagged element's location, as in its data-pe-id (1-based line and column). */
export type SourceViewRequest = { file: string; line: number; column: number };

export type SourceView =
  | {
      ok: true;
      file: string;
      /** Line number of `lines[0]`. */
      start: number;
      /** The component that contains the element (its whole top-level declaration), or a window around it. */
      lines: string[];
      /** The selected element's own lines, when its JSX was found. */
      element?: { start: number; end: number };
      /** The component was too long to show whole, so this is a window around the element. */
      partial?: boolean;
    }
  | { ok: false; error: string };

/** Dev only: a change that needs new elements, state or behaviour, made by the AI rewriting the component's file. */
export const DEV_CODE_ENDPOINT = "/__point-edit/code";

export type CodeChangeRequest = {
  request: string;
  /** Where the selected element is, as in its data-pe-id. */
  file: string;
  line: number;
  column: number;
  component?: string;
  /** Why styling alone couldn't do it (the style AI's note), as a hint. */
  note?: string;
};

/** A reviewable plan: nothing is written until the overlay sends `write` with its planId to the apply endpoint. */
export type CodeChangeResponse = ({ ok: true; summary: string; model: string } & ApplyPlan) | { ok: false; error: string };
