/**
 * The design system: the components, colours, type, spacing and corners the
 * project's code really uses, and which of them the team approved. Read from
 * the source every time; only approvals are stored, one small file each in
 * `.point-edit/design/`, shared through Git like the code.
 */

export const DEV_DESIGN_ENDPOINT = "/__point-edit/design";

export const STYLE_KINDS = ["color", "text", "weight", "font", "spacing", "radius"] as const;
export type StyleKind = (typeof STYLE_KINDS)[number];
export type DesignKind = "component" | StyleKind;

/** A place in the source. Lines start at 1, columns at 0. */
export type DesignUse = { file: string; line: number; column: number };

export type Approval = {
  /** Who approved it: their name in Git. */
  by?: string;
  /** Day it was approved, e.g. 2026-12-14. */
  at: string;
  /** What was approved isn't what the code has now. */
  changed: boolean;
};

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
  approved?: Approval;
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
  count: number;
  uses: DesignUse[];
  /** Another value so close to this one that it's probably meant to be the same. */
  like?: string;
  approved?: Approval;
};

export type DesignSystem = { components: DesignComponent[]; styles: DesignStyle[] };

export type DesignRequest = { action: "read" } | { action: "approve"; kind: DesignKind; name: string; file?: string; approved: boolean };
export type DesignResponse = { ok: true; system: DesignSystem } | { ok: false; error: string };
