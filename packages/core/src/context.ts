import type { Patch } from "./patch.js";

/**
 * What the overlay sends to the AI handler: the user's words plus the facts
 * about the selected element. Kept small (about 1–3k tokens).
 */
export type ElementContext = {
  /** The user's request, as typed or spoken. */
  request: string;
  /** "component": the change goes into the component's source, so every instance changes. */
  scope: "component" | "instance";
  instanceCount: number;
  tag: string;
  component?: string;
  /** Project-relative path, e.g. src/components/ProjectGrid.tsx. */
  file?: string;
  line?: number;
  /** Component chain, outermost first, e.g. ["App", "ProjectGrid", "ProjectCard"]. */
  chain: string[];
  classes: string[];
  /** The element's own text (trimmed), if it has any. */
  text?: string;
  /** Computed values that matter for styling decisions. */
  styles: Record<string, string>;
  size: { width: number; height: number };
  contrast?: { ratio: number; passesAA: boolean; foreground: string; background: string };
  parentClasses: string[];
  /** True when the classes look like Tailwind, so the AI answers in utilities. */
  tailwind: boolean;
  /**
   * Source lines around the element, numbered. Added by the dev server, which
   * can read the file; never sent from a production page.
   */
  sourceSnippet?: string;
};

export type AiRequest = { context: ElementContext };

export type AiResponse = { ok: true; patch: Patch; model: string } | { ok: false; error: string };

/** Endpoint the Vite plugin serves in dev. */
export const DEV_AI_ENDPOINT = "/__point-edit/ai";
/** Endpoint that compiles CSS for utilities the host app's stylesheet doesn't contain yet. */
export const DEV_CSS_ENDPOINT = "/__point-edit/css";

/** `model` of an answer from the dev server's built-in demo patches (no API key set). */
export const DEMO_MODEL = "demo";

/**
 * Events the overlay fires on `window` as "point-edit", so a page can follow
 * along (the playground's checklist does): `window.addEventListener("point-edit", (e) => e.detail.type)`.
 */
export type PointEditEventType = "select" | "diagnose" | "preview" | "keep" | "apply" | "send" | "verified";
export type PointEditEventDetail = { type: PointEditEventType };
