import type { CodeChangeResponse, CodeWriteResponse } from "./source.js";

/**
 * The design system: the components, colours, type, spacing and corners the
 * project's code really uses. What's used is the design system: it's read from
 * the source every time, and nothing about it is stored.
 */

export const DEV_DESIGN_ENDPOINT = "/__point-edit/design";

export const STYLE_KINDS = ["color", "text", "weight", "font", "spacing", "radius"] as const;
export type StyleKind = (typeof STYLE_KINDS)[number];

/** Names a new value can have, checked as it's typed and again before it's planned. */
export const STYLE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const STYLE_NAME_RULE = "Use lowercase letters, numbers and dashes for the name, like brand or brand-600.";

/** A place in the source. Lines start at 1, columns at 0. */
export type DesignUse = { file: string; line: number; column: number };

export type DesignComponent = {
  name: string;
  file: string;
  line: number;
  column: number;
  /** How many places render it, and the first of them. */
  count: number;
  uses: DesignUse[];
  /** Props it can't do without. */
  required: string[];
  /** Where the dev server serves it, when it can be shown without the page around it. */
  previewUrl?: string;
  /** The export to show; "default" for the default one. */
  exported?: string;
};

export type DesignStyle = {
  kind: StyleKind;
  /** As written in the code without the utility: `indigo-600`, `lg`, `4`, `[13px]`, `#64748b`. */
  name: string;
  /** What it comes to, e.g. `oklch(51.1% 0.262 276.966)` or `0.5rem`. */
  value: string;
  /** Pixels, for sizes. */
  px?: number;
  /** Where it's defined: the app's theme, Tailwind's defaults, or written directly in the code. */
  from: "app" | "tailwind" | "code";
  /** Its value can be changed in one place. */
  editable?: boolean;
  /** The app's theme changes one of Tailwind's own; deleting it brings that back. */
  overrides?: boolean;
  count: number;
  uses: DesignUse[];
  /** Another value so close to this one that it's probably meant to be the same. */
  like?: string;
};

export type DesignSystem = { components: DesignComponent[]; styles: DesignStyle[] };

/** A change to the design system. Each becomes a plan: every file it touches, shown before anything is written. */
export type DesignChange =
  /** Use another value of the same kind everywhere this one is used, and everywhere those in `also` are.
   * With `value`, the one that takes their place gets that value first, in the same change. */
  | { do: "replace"; kind: StyleKind; name: string; also?: string[]; with: string; value?: string }
  /** Add a value to the app's theme. `instead` is one written out in the code that it takes the place of. */
  | { do: "create"; kind: StyleKind; name: string; value: string; instead?: string }
  /** Change what a value comes to, everywhere at once. */
  | { do: "edit"; kind: StyleKind; name: string; value: string }
  /** Take a value out of the app's theme. One that's in use needs another to take its place. */
  | { do: "delete"; kind: StyleKind; name: string; with?: string }
  /** Delete a component nothing uses, with its file. */
  | { do: "delete"; kind: "component"; name: string; file: string };

export type DesignRequest =
  | { action: "read" }
  | { action: "plan"; change: DesignChange }
  | { action: "write"; planId: string }
  | { action: "undo" | "redo"; applyId: string };

/** For `read`. `plan` answers like a code change, `write` and `undo` like writing one. */
export type DesignResponse = { ok: true; system: DesignSystem } | { ok: false; error: string };
export type DesignAnswer = DesignResponse | CodeChangeResponse | CodeWriteResponse;
