import type { Patch, PatchOp } from "@point-edit/core";
import type { AppliedPatch } from "./apply";

/** One AI change and what became of it. Kept changes feed Apply to code and Send to editor. */
export type ChangeRecord = {
  id: string;
  request: string;
  patch: Patch;
  /** e.g. "ProjectCard (all 6)" */
  target: string;
  file?: string;
  line?: number;
  scope: "component" | "instance";
  status: "previewing" | "kept" | "discarded" | "undone";
  applied: AppliedPatch;
  /** Added classes the page has no CSS for (they render once written to source). */
  missingCss: string[];
  model: string;
  at: number;
};

/** `model` of changes made by a CSS Detective fix rather than the AI. */
export const DETECTIVE_MODEL = "CSS Detective";

let counter = 0;
export const newChangeId = () => `chg_${Date.now().toString(36)}_${(counter++).toString(36)}`;

/** Short, human description of one op, e.g. `+shadow-xl`, `−shadow-sm`, `color: #111`. */
export function describeOp(op: PatchOp): string[] {
  switch (op.op) {
    case "addClass":
      return op.classes.map((c) => `+${c}`);
    case "removeClass":
      return op.classes.map((c) => `−${c}`);
    case "setStyle":
      return [`${op.property}: ${op.value}`];
    case "setText":
      return [`text: "${op.text.length > 40 ? `${op.text.slice(0, 39)}…` : op.text}"`];
  }
}
