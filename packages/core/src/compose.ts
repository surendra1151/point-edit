import type { ApplyPlan } from "./apply.js";
import type { CodeCheck, CodeReview } from "./source.js";

/**
 * Compose: new components drafted by the AI from a description, previewed
 * live on the canvas before any project file is written, then linked into the
 * page: placed inside, before or after a component or element, or wired to an
 * element (a button that shows it or opens it in a dialog).
 */

export const DEV_COMPOSE_ENDPOINT = "/__point-edit/compose";

/** Where a link starts or ends: a draft, or a tagged element of the page (its data-pe-id). */
export type ComposeEnd = { draftId: string } | { file: string; line: number; column: number; component?: string };

export type PlacePosition = "before" | "after" | "inside-start" | "inside-end";
export type WireBehaviour = "toggle" | "dialog";

export type Draft = {
  id: string;
  /** PascalCase component name. */
  name: string;
  /** Project file it becomes when written, e.g. src/components/PricingCard.tsx. */
  file: string;
  description: string;
  summary: string;
  code: string;
  /** URL the dev server serves the live preview from (a git-ignored file, never your source). */
  previewUrl: string;
  /** CSS for the draft's Tailwind classes, for the preview. */
  css: string | null;
  checks: CodeCheck[];
  review: CodeReview;
  model: string;
  attempts: number;
  context: string[];
  /** Drafts placed inside this one; written with it. */
  children: string[];
};

export type ComposeRequest =
  | {
      action: "draft";
      description: string;
      name?: string;
      /** A component file to keep the new one next to and match in style. */
      near?: string;
    }
  | { action: "revise"; draftId: string; request: string }
  | { action: "list" }
  | { action: "discard"; draftId: string }
  /** Write a draft (and drafts inside it) as new files without linking it anywhere. */
  | { action: "create"; draftId: string }
  | { action: "place"; source: ComposeEnd; target: ComposeEnd; position: PlacePosition }
  | { action: "wire"; source: ComposeEnd; target: ComposeEnd; behaviour: WireBehaviour; request?: string };

export type ComposeResponse =
  | { ok: true; action: "draft" | "revise"; draft: Draft }
  | { ok: true; action: "list"; drafts: Draft[] }
  | { ok: true; action: "discard" }
  /** Placing a draft inside another draft changes the draft, not your files. */
  | { ok: true; action: "draft-updated"; draft: Draft }
  /** A reviewable plan, written through the code endpoint's write action. */
  | ({
      ok: true;
      action: "plan";
      summary: string;
      checks: CodeCheck[];
      review: CodeReview;
      context: string[];
      model: string;
      attempts: number;
      /** Drafts this plan writes; they leave the canvas once written. */
      drafts: string[];
      /** The file whose rendering proves the link worked (the target's file). */
      file: string;
    } & ApplyPlan)
  | { ok: false; error: string; checks?: CodeCheck[] };
