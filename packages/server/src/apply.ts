import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ApplyPlan, ApplyRequest, ApplyResponse, EditOutcome, ElementLook, LookAt, PlannedFile, SourceEdit } from "@point-edit/core";
import { unifiedDiff } from "./diff.js";
import { writeAll } from "./files.js";
import { editSource, lookUp } from "./sourceEdit.js";

/**
 * Apply to code in three steps: plan (compute the new files and their diffs,
 * write nothing), write (the plan the user reviewed, only if the files are
 * unchanged since), and undo (only if nobody edited the files since writing).
 * Plans and undo history live in memory for this dev server session.
 */

/** `before` is null for a file the change creates (undo deletes it again), `after` for one it deletes. */
export type FileChange = { absolute: string; file: string; before: string | null; after: string | null };

/** New files first, deleted ones last, so nothing ever imports a file that isn't there. */
const inOrder = (changes: FileChange[], from: "before" | "after", to: "before" | "after") => {
  const rank = (c: FileChange) => (c[from] === null ? 0 : c[to] === null ? 2 : 1);
  return [...changes].sort((a, b) => rank(a) - rank(b));
};
/** All of them or none; what went wrong when it's none. */
function put(changes: FileChange[], from: "before" | "after", to: "before" | "after"): string | null {
  try {
    writeAll(inOrder(changes, from, to).map((c) => ({ absolute: c.absolute, file: c.file, text: c[to] })));
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

const readOrNull = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** New text with the file's own line endings, so a change never mixes two kinds. */
const endingsOf = (before: string, after: string) =>
  before.includes("\r\n") && !/(?:^|[^\r])\n/.test(before) ? after.replace(/\r?\n/g, "\r\n") : after;

const JSX_FILE = /\.[jt]sx$/;
const MAX_KEPT = 20;
/** More than the overlay lists (30 a tab), so an undo it offers is still here. */
const MAX_UNDO = 100;
const PLAN_TTL_MS = 15 * 60 * 1000;

/** Where a path really is, through symlinks, also when it doesn't exist yet. Null for a link to nothing. */
function realPath(file: string): string | null {
  try {
    return fs.realpathSync(file);
  } catch {
    if (fs.lstatSync(file, { throwIfNoEntry: false })) return null;
    const parent = path.dirname(file);
    const real = parent === file ? null : realPath(parent);
    return real && path.join(real, path.basename(file));
  }
}

/** Inside the project and not in node_modules, both as written and where symlinks lead. */
export function isInProject(root: string, absolute: string): boolean {
  const within = (top: string, file: string) =>
    file.startsWith(top + path.sep) && !path.relative(top, file).split(path.sep).includes("node_modules");
  if (!within(root, absolute)) return false;
  const top = realPath(root);
  const real = realPath(absolute);
  return Boolean(top && real && within(top, real));
}

/** The project file a data-pe-id names, or null when it's outside the project, in node_modules or not JSX. */
export function resolveProjectFile(root: string, file: string): string | null {
  const absolute = path.resolve(root, file);
  return JSX_FILE.test(absolute) && isInProject(root, absolute) ? absolute : null;
}

function remember<T>(map: Map<string, T>, key: string, value: T, max = MAX_KEPT) {
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value as string);
}

export type ApplyService = ReturnType<typeof createApplyService>;

/** `onWrite` hears of every file written or put back, and its text before and after, e.g. to offer it for review. */
export function createApplyService(root: string, onWrite?: (changes: FileChange[]) => void) {
  const plans = new Map<string, { at: number; changes: FileChange[] }>();
  const applied = new Map<string, FileChange[]>();
  const undone = new Map<string, FileChange[]>();

  function plan(edits: SourceEdit[], dry = false): ApplyPlan {
    const outcomes: EditOutcome[] = [];
    const byFile = new Map<string, SourceEdit[]>();
    for (const edit of edits) {
      byFile.set(edit.file, [...(byFile.get(edit.file) ?? []), edit]);
    }
    const changes: FileChange[] = [];
    const files: PlannedFile[] = [];
    for (const [file, fileEdits] of byFile) {
      const absolute = resolveProjectFile(root, file);
      const fail = (reason: string) => fileEdits.forEach((e) => outcomes.push({ id: e.id, ok: false, reason }));
      if (!absolute) {
        fail(`${file} isn't a JSX file inside this project.`);
        continue;
      }
      let before: string;
      try {
        before = fs.readFileSync(absolute, "utf8");
      } catch {
        fail(`Couldn't read ${file}.`);
        continue;
      }
      const result = editSource(before, file, fileEdits);
      outcomes.push(...result.outcomes);
      if (result.code === before) continue;
      changes.push({ absolute, file, before, after: result.code });
      files.push({ file, ...unifiedDiff(file, before, result.code) });
    }
    const planId = randomUUID();
    if (changes.length && !dry) remember(plans, planId, { at: Date.now(), changes });
    return { planId, files, outcomes };
  }

  /** A plan for a whole new file (an AI code change), reviewed and written like any other plan. */
  function planRewrite(file: string, code: string, expected?: string): ApplyPlan | { error: string } {
    const absolute = resolveProjectFile(root, file);
    if (!absolute) return { error: `${file} isn't a JSX file inside this project.` };
    const before = readOrNull(absolute);
    if (before === null) return { error: `Couldn't read ${file}.` };
    if (expected !== undefined && expected !== before) return { error: `${file} changed during generation. Retry with the latest source.` };
    const after = endingsOf(before, code);
    if (before === after) return { error: "The AI returned the file unchanged." };
    const planId = randomUUID();
    remember(plans, planId, { at: Date.now(), changes: [{ absolute, file, before, after }] });
    return { planId, files: [{ file, ...unifiedDiff(file, before, after) }], outcomes: [] };
  }

  /**
   * A plan over several files at once, some of them new (a component and the
   * parent that renders it). New files must not exist yet and may not live in
   * a hidden folder. `after: null` deletes the file. `plain` allows code without JSX too, such as a file of routes.
   */
  function planFiles(entries: { file: string; after: string | null; create?: boolean; expected?: string }[], plain = false): ApplyPlan | { error: string } {
    const changes: FileChange[] = [];
    for (const { file, after: code, create, expected } of entries) {
      const at = path.resolve(root, file);
      const absolute = resolveProjectFile(root, file) ?? (plain && /\.[cm]?[jt]s$/.test(file) && isInProject(root, at) && !path.relative(root, at).split(path.sep).includes("node_modules") ? at : null);
      if (!absolute) return { error: `${file} isn't a JSX file inside this project.` };
      if (
        path
          .relative(root, absolute)
          .split(path.sep)
          .some((part) => part.startsWith("."))
      ) {
        return { error: `${file} is in a hidden folder.` };
      }
      const before = readOrNull(absolute);
      if (expected !== undefined && expected !== before) return { error: `${file} changed during generation. Retry with the latest source.` };
      if (create && before !== null) return { error: `${file} already exists. Pick another name.` };
      if (!create && before === null) return { error: `Couldn't read ${file}.` };
      const after = before !== null && code !== null ? endingsOf(before, code) : code;
      if (before === after) continue;
      changes.push({ absolute, file, before, after });
    }
    if (!changes.length) return { error: "Nothing would change." };
    const planId = randomUUID();
    remember(plans, planId, { at: Date.now(), changes });
    return {
      planId,
      files: changes.map((c) => ({ file: c.file, ...unifiedDiff(c.file, c.before ?? "", c.after ?? "") })),
      outcomes: [],
    };
  }

  /**
   * A plan for the design system: code and stylesheets of the project, and its
   * own approval files. `before` is what the change was worked out from.
   */
  function planDesign(entries: { file: string; before: string; after: string | null }[]): ApplyPlan | { error: string } {
    return planTexts(entries, /\.(?:[cm]?[jt]sx?|css)$/);
  }

  /** A plan for language files: JSON, or code that holds the words. */
  function planWords(entries: { file: string; before: string; after: string }[]): ApplyPlan | { error: string } {
    return planTexts(entries, /\.(?:json|[cm]?[jt]s)$/);
  }

  function planTexts(entries: { file: string; before: string; after: string | null }[], kind: RegExp): ApplyPlan | { error: string } {
    const changes: FileChange[] = [];
    for (const { file, before, after } of entries) {
      const absolute = path.resolve(root, file);
      const parts = path.relative(root, absolute).split(path.sep);
      const approval = parts.length === 3 && parts[0] === ".point-edit" && parts[1] === "design" && file.endsWith(".json");
      const code = kind.test(file) && !parts.some((part) => part.startsWith(".") || part === "node_modules");
      if (!isInProject(root, absolute) || (!approval && !code)) return { error: `${file} can't be changed from here.` };
      if (before !== after) changes.push({ absolute, file, before, after });
    }
    if (!changes.length) return { error: "Nothing would change." };
    const planId = randomUUID();
    remember(plans, planId, { at: Date.now(), changes });
    return { planId, files: changes.map((c) => ({ file: c.file, ...unifiedDiff(c.file, c.before ?? "", c.after ?? "") })), outcomes: [] };
  }

  function write(planId: string): { files: string[]; applyId: string } | { error: string } {
    const planned = plans.get(planId);
    if (!planned || Date.now() - planned.at > PLAN_TTL_MS) return { error: "That review expired. Open Apply to code again." };
    for (const change of planned.changes) {
      const current = readOrNull(change.absolute);
      if (current !== change.before) {
        return { error: `${change.file} ${change.before === null ? "was created" : "changed"} after the review. Open it again.` };
      }
    }
    // The plan stays, so it can be written once what stopped it is fixed.
    const failed = put(planned.changes, "before", "after");
    if (failed) return { error: `Nothing was written: ${failed}.` };
    onWrite?.(planned.changes);
    plans.delete(planId);
    // Known before the answer, which a page that loads itself anew never gets.
    const applyId = planId;
    remember(applied, applyId, planned.changes, MAX_UNDO);
    // The ones to compile: not what was deleted.
    return { applyId, files: planned.changes.filter((c) => c.after !== null).map((c) => c.file) };
  }

  /** Changes something else already made (a coding agent), so they can be shown and undone like a write. */
  function record(changes: FileChange[]): { applyId: string; files: PlannedFile[] } {
    onWrite?.(changes);
    const applyId = randomUUID();
    remember(applied, applyId, changes, MAX_UNDO);
    return { applyId, files: changes.map((c) => ({ file: c.file, ...unifiedDiff(c.file, c.before ?? "", c.after ?? "") })) };
  }

  /** Takes an apply back, or puts it back after that. Only while the files are as this left them. */
  function step(action: "undo" | "redo", applyId: string): { files: string[] } | { error: string; again?: boolean } {
    const [from, to] = action === "undo" ? (["after", "before"] as const) : (["before", "after"] as const);
    const [held, next] = action === "undo" ? [applied, undone] : [undone, applied];
    const changes = held.get(applyId);
    if (!changes) return { error: `Nothing to ${action} for that apply (the dev server may have restarted).` };
    for (const change of changes) {
      if (readOrNull(change.absolute) !== change[from])
        return { error: `${change.file} was edited ${action === "undo" ? "after applying, so undo it in your editor" : "since, so it can't be put back"}.` };
    }
    const failed = put(changes, from, to);
    if (failed) return { error: `Nothing was ${action === "undo" ? "undone" : "redone"}: ${failed}. Fix that, then ${action} again.`, again: true };
    onWrite?.(changes.map((c) => ({ ...c, before: c[from], after: c[to] })));
    held.delete(applyId);
    remember(next, applyId, changes, MAX_UNDO);
    return { files: changes.map((c) => c.file) };
  }
  const undo = (applyId: string) => step("undo", applyId);
  const redo = (applyId: string) => step("redo", applyId);

  /** How kept changes' elements look in the code now. Reads only. */
  function look(at: LookAt[]): ElementLook[] {
    const byFile = new Map<string, LookAt[]>();
    for (const a of at) byFile.set(a.file, [...(byFile.get(a.file) ?? []), a]);
    const looks: ElementLook[] = [];
    for (const [file, list] of byFile) {
      const absolute = resolveProjectFile(root, file);
      const code = absolute && readOrNull(absolute);
      if (code === null && absolute) looks.push(...list.map((a) => ({ id: a.id, status: "gone" as const })));
      else if (!code) looks.push(...list.map((a) => ({ id: a.id, status: "unreadable" as const })));
      else looks.push(...lookUp(code, file, list));
    }
    return looks;
  }

  /** For any endpoint that writes through here. */
  function answerStep({ action, applyId }: { action: "undo" | "redo"; applyId: string }) {
    const result = step(action, String(applyId));
    return "error" in result ? { ok: false as const, ...result } : { ok: true as const, action, ...result };
  }

  /** One entry point for the dev endpoint. */
  function handle(request: ApplyRequest): ApplyResponse {
    try {
      if (request.action === "plan") {
        if (!Array.isArray(request.edits) || request.edits.length === 0) return { ok: false, error: "No changes to apply." };
        return { ok: true, action: "plan", ...plan(request.edits.slice(0, 100), request.dry === true) };
      }
      if (request.action === "write") {
        const result = write(String(request.planId));
        return "error" in result ? { ok: false, error: result.error } : { ok: true, action: "write", ...result };
      }
      if (request.action === "undo" || request.action === "redo") return answerStep(request);
      if (request.action === "state") {
        const id = String(request.applyId);
        return { ok: true, action: "state", state: applied.has(id) ? "applied" : undone.has(id) ? "undone" : "none" };
      }
      if (request.action === "look") {
        if (!Array.isArray(request.at)) return { ok: false, error: "Nothing to look up." };
        const at = request.at
          .slice(0, 200)
          .filter((a) => typeof a?.id === "string" && typeof a.file === "string" && Number.isInteger(a.line) && Number.isInteger(a.column));
        return { ok: true, action: "look", looks: look(at) };
      }
      return { ok: false, error: "Unknown action." };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { plan, planRewrite, planFiles, planDesign, planWords, write, record, undo, redo, answerStep, look, handle };
}
