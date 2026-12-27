import type { ComposeEnd, Draft, PlacePosition } from "./compose.js";
import type { CodeCheck } from "./source.js";

/** Dev only: the code panel's editor reads, checks, saves and undoes whole files here. */
export const DEV_EDIT_ENDPOINT = "/__point-edit/edit";

export type LineRange = { start: number; end: number };

/** How grouped parts follow each other, measured on the page so the group looks like they did. "plain" adds no layout. */
export type GroupLayout = {
  flow: "row" | "column" | "plain";
  /** In pixels. */
  gap?: number;
  align?: "start" | "center" | "end" | "baseline";
  wrap?: boolean;
  /** Last one first, as in a reversed row. */
  reverse?: boolean;
};

/** A change made right on the preview, written at once (and undoable). */
export type PartEdit =
  /**
   * With `component`, a component's use goes and so does the file it's in, when
   * nothing else needs that file. `look` changes nothing
   * and answers whether the delete could be made.
   * A draft with no line and column goes as a whole.
   */
  | { do: "delete"; component?: { file: string; name: string }; look?: boolean }
  | { do: "duplicate" }
  /** `from` is the text as it shows, so the right piece of it is changed. */
  | { do: "text"; from: string; to: string }
  /** Size classes to add, and the ones they replace. */
  | { do: "size"; add: string[]; remove: string[] }
  /** Puts the parts in a container of their own. */
  | { do: "group"; layout: GroupLayout }
  /** Takes the container away and leaves what's in it. */
  | { do: "ungroup" }
  /** The layer's name; empty takes it away. */
  | { do: "name"; name: string }
  /** Several parts at once, in their order. One goes through compose's `move`. */
  | { do: "move"; to: ComposeEnd; position: PlacePosition; spacing?: string };

export type EditRequest =
  /**
   * `tag` is what the page shows at `target`, to notice a file that moved on.
   * `owner` is the component it's in: text passed to it is changed there.
   * `also` are more parts to delete, duplicate, group or move in the same change.
   */
  | { action: "part"; target: ComposeEnd; also?: ComposeEnd[]; tag?: string; owner?: ComposeEnd; edit: PartEdit }
  /** The whole file, and where the element at line/column and its component are in it. */
  | { action: "open"; file: string; line?: number; column?: number }
  /** `revision` is the one the edit started from; `force` saves with failed checks (never with a syntax error). */
  | { action: "save"; file: string; revision: string; code: string; force?: boolean }
  | { action: "undo" | "redo"; applyId: string };

export type EditOpened = {
  ok: true;
  action: "open";
  file: string;
  /** Always with \n line endings; saving keeps the file's own. */
  code: string;
  /** Names this exact content. */
  revision: string;
  /** The top-level declaration that holds the element, and the element's own lines. */
  component?: LineRange;
  element?: LineRange;
  /** Set when the file is a draft's. */
  draft?: { id: string; name: string; file: string };
};

export type EditFailure =
  /** `again`: an undo that changed nothing and can be tried again, once what stopped it is fixed. */
  /** `applyId`: the save is still in the file and can be undone. */
  | { ok: false; reason: "error"; error: string; again?: boolean; applyId?: string }
  /** The file changed since `revision`; here is what it is now. */
  | { ok: false; reason: "conflict"; error: string; code: string; revision: string }
  /** `force` can save it anyway when `canForce`. */
  | { ok: false; reason: "checks"; error: string; checks: CodeCheck[]; canForce: boolean };

export type EditResponse =
  | EditOpened
  /** `updated` is the draft as it is now, when the file was a draft's. `note` is worth telling. */
  | {
      ok: true;
      action: "save";
      file: string;
      revision: string;
      checks: CodeCheck[];
      applyId?: string;
      updated?: Draft;
      note?: string;
    }
  /** The draft was deleted; undo brings it back. */
  | { ok: true; action: "draft-deleted"; applyId: string; draftId: string }
  /** It can be deleted. `keep` is why the component's own file would have to stay. */
  | { ok: true; action: "look"; keep?: string }
  | { ok: true; action: "undo" | "redo"; file: string; revision: string; updated?: Draft; /** Undoing it can't be taken back. */ final?: true }
  | EditFailure;
