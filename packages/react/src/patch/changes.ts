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
  column?: number;
  /** The element's data-pe-id, to find it again after the page reloads. */
  peId?: string;
  /** False when the element is library markup and `file` is the nearest component that renders it. */
  own: boolean;
  /** How many elements share this JSX line (6 project cards → 6). */
  instances: number;
  /** Which of those this one is (0-based), for instance-scoped changes. */
  instanceIndex: number;
  /** Lowercase tag and component, to find the element again if an edit moves its line. */
  tag: string;
  component?: string;
  /** The component that renders this element (its parent in the chain), where instance-only edits belong. */
  usedIn?: { component: string; file: string; line: number };
  /** "request": a free-form /agent request with no preview. */
  kind?: "change" | "request";
  scope: "component" | "instance";
  /** "applied": in source (Apply to code, or an agent's edit the page check confirmed). "sent": with a coding agent. */
  status: "previewing" | "kept" | "sent" | "applied" | "discarded" | "undone";
  /** Coding agent progress, from the dev server. */
  agent?: { status: import("@point-edit/core").AgentTaskStatus; summary?: string; missing?: string[]; extra?: string[] };
  /** Set by Apply to code: the write it was part of, and whether the reloaded page shows it. */
  applyId?: string;
  verified?: boolean;
  /** Its element's opening tag in the code when the change was made, to notice edits made elsewhere. */
  look?: string;
  /** Its element was edited in the code since (in an editor, by an agent): how it looks now, null when it's gone. */
  codeChanged?: { now: string | null; line?: number; column?: number };
  /** Why Apply to code can't write it; it goes to Send to editor instead. */
  writeIssue?: string;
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
