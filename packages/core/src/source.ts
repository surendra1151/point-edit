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
