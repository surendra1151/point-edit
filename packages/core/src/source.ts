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
  /** Only a style change, to a component a library draws: written with that component's own options and nothing else. */
  options?: OptionChange;
};

export type OptionChange = {
  /** The component's tag as written, such as `Menu.Item`. */
  tag: string;
  styles: {
    property: string;
    value: string;
    /** What it comes to on the page before the change, and with it. */
    from?: string;
    to?: string;
    /** Variables on the page that come to the same, such as `--spacing-md`. */
    same?: string[];
  }[];
  addClasses?: string[];
  removeClasses?: string[];
  /** It was written before, and the page didn't show it. */
  tried?: { diff: string; showed: string[] };
};

export type CodeCheck = {
  id: "parse" | "types" | "lint" | "react" | "safety" | "a11y" | "layout" | "design" | "reuse" | "plan" | "options";
  label: string;
  status: "pass" | "fail" | "skipped";
  problems: string[];
  note?: string;
  /** Parts of the request whose test was left out, because the test itself was wrong. A person has to try them. */
  untested?: string[];
  /** Worth a look, and no reason to refuse: something done its own way where the project has a way for it. */
  advice?: string[];
};

export type CodeReview = {
  verdict: "approve" | "revise" | "unavailable";
  issues: { severity: "error" | "warning"; message: string }[];
  /** The model that reviewed, when it isn't the one that wrote the code. */
  model?: string;
};

/**
 * A reviewable plan that passed every check: nothing is written until the
 * overlay sends `write` with its planId. A failure says which checks failed.
 */
export type CodeChangeResponse =
  | ({
      ok: true;
      summary: string;
      model: string;
      checks: CodeCheck[];
      review: CodeReview;
      /** What the AI was given: rule files, skills, patterns, examples. */
      context: string[];
      /** How many tries it took to pass the checks. */
      attempts: number;
    } & ApplyPlan)
  | { ok: false; error: string; checks?: CodeCheck[]; attempts?: number };

export type CodeEndpointRequest =
  ({ action?: "suggest" } & CodeChangeRequest) | { action: "write"; planId: string } | { action: "undo"; applyId: string }
  | { action: "redo"; applyId: string };

/** After writing, the dev server compiles the file; if that fails it undoes the write itself. */
export type CodeWriteResponse =
  | { ok: true; action: "write"; applyId: string; files: string[] }
  | { ok: true; action: "undo" | "redo"; files: string[] }
  /** `again`: an undo that changed nothing and can be tried again, once what stopped it is fixed. */
  /** `applyId`: the write is still in the code and can be undone. */
  | { ok: false; error: string; undone?: boolean; again?: boolean; applyId?: string };

/** Global that holds which version of each file the page was made from, by its path (dev server only). */
export const PAGE_CODE_KEY = "__POINT_EDIT_CODE__";
/** Global that holds the notes the Vite plugin leaves for components (dev server only), read by the overlay. */
/** Parts that show on a condition, by `file:line:column`: true or false shows or hides one for now, whatever its condition says. */
export const SHOWN_KEY = "__POINT_EDIT_SHOWN__";
export const NOTES_KEY = "__POINT_EDIT_NOTES__";
/** Where a component's tag is written. `id` is like a data-pe-id; `tag` is its name there, such as `Menu.Item`. */
export type ComponentNote = { id: string; tag: string };
/** Notes by props object. `on` is called when one is written. */
export type ComponentNotes = { at: WeakMap<object, ComponentNote>; on?: () => void };
