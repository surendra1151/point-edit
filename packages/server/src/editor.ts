import { changeOptions } from "./compose/choices.js";
import { readScreens } from "./design/screens.js";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CodeCheck, Draft, EditFailure, EditRequest, EditResponse, LineRange, ListItem, PartEdit } from "@point-edit/core";
import { isInProject, resolveProjectFile, type createApplyService } from "./apply.js";
import { failed, runChecks } from "./code/checks.js";
import { gatherCodeContext, NEEDS_TAILWIND, usesTailwind } from "./code/context.js";
import { writeCodeChange } from "./codeChange.js";
import type { createComposeService } from "./compose/service.js";
import { draftIdFrom } from "./compose/store.js";
import { newlyMisplaced } from "./compose/nested.js";
import type { Spot } from "./compose/move.js";
import { editPart } from "./compose/part.js";
import { repeatParts } from "./compose/extract.js";
import { readData } from "./compose/fill.js";
import { readForm } from "./compose/forms.js";
import { pageFacts } from "./compose/changePage.js";
import { itemLists, readItems } from "./compose/itemPage.js";
import { readPages } from "./compose/routes.js";
import { addAction, bindValue, changeState, readActions, removeAction, setWhen, type Ways } from "./compose/actions.js";
import { deleteItem, duplicateItem, fieldsOf, findItem, retypeItem, setField, stepItem } from "./compose/lists.js";
import { editParts, namePart, ungroup } from "./compose/several.js";
import { changeSetting, readSettings } from "./compose/settings.js";
import { whyKeep } from "./compose/users.js";
import { previewUrl } from "./compose/store.js";
import { locate } from "./sourceView.js";

/**
 * The code panel's editor. It works on whole files: opens one with a revision
 * (a hash of its content), and saves only over that same revision, so an edit
 * made elsewhere meanwhile is never lost. Saves run the same checks as any
 * code change. A syntax error is never written; other problems can be, if the
 * user says so. Drafts go through the compose service, which keeps their
 * imports, checks and CSS in step.
 */

const BOM = "﻿";
const toEditor = (text: string) => text.replace(BOM, "").replace(/\r\n/g, "\n");
/** Back to how the file was: its byte order mark and line endings. */
const toFile = (code: string, before: string) =>
  (before.startsWith(BOM) ? BOM : "") + (/\r\n/.test(before) ? code.replace(/\r?\n/g, "\r\n") : code);
const revisionOf = (code: string) => createHash("sha1").update(code).digest("hex");

/** As many as the apply service keeps. */
const MAX_KEPT = 100;
/** More than anyone selects by hand. */
const MAX_PARTS = 100;

type Options = {
  root: string;
  apply: ReturnType<typeof createApplyService>;
  compose?: ReturnType<typeof createComposeService> | null;
  /** Compiles a written file through the dev server; throwing undoes the write. */
  compile?: (file: string) => Promise<void>;
  /** Has open pages run a file's code again. */
  redraw?: (file: string) => Promise<void>;
};

const error = (message: string): EditFailure => ({ ok: false, reason: "error", error: message });

export function createEditor({ root, apply, compose, compile, redraw }: Options) {
  /** What an undo puts back: a project file through the apply service, or a draft's earlier code. */
  type Saved = { file: string; draft?: { id: string; before: string; after: string }; restore?: () => Draft | { error: string } };
  const saved = new Map<string, Saved>();
  const remember = (id: string, value: Saved) => {
    saved.set(id, value);
    while (saved.size > MAX_KEPT) saved.delete(saved.keys().next().value as string);
  };

  async function read(
    file: string,
  ): Promise<{ raw: string; absolute?: string; draft?: { id: string; name: string; file: string } } | null> {
    const draftId = draftIdFrom(file);
    if (draftId) {
      const draft = await compose?.codeOf(draftId);
      return draft ? { raw: draft.code, draft: { id: draft.id, name: draft.name, file: draft.file } } : null;
    }
    const absolute = resolveProjectFile(root, file);
    if (!absolute) return null;
    try {
      return { raw: fs.readFileSync(absolute, "utf8"), absolute };
    } catch {
      return null;
    }
  }

  async function open(file: string, line?: number, column?: number): Promise<EditResponse> {
    const now = await read(file);
    if (!now) return error(`Couldn't open ${file}. Only JSX and TSX files inside the project can be edited here.`);
    const code = toEditor(now.raw);
    let component: LineRange | undefined;
    let element: LineRange | undefined;
    if (line && column) ({ component, element } = locate(code, file, line, column));
    return { ok: true, action: "open", file, code, revision: revisionOf(code), component, element, draft: now.draft };
  }

  /** `gone` is a file to delete together with this change. */
  async function save(file: string, revision: string, edited: string, force: boolean, gone?: string): Promise<EditResponse> {
    const now = await read(file);
    if (!now) return error(`Couldn't read ${file}. It may have been moved or deleted.`);
    const before = toEditor(now.raw);
    const code = toEditor(edited);
    if (revisionOf(before) !== revision) {
      return {
        ok: false,
        reason: "conflict",
        error: `${file} changed since you opened it.`,
        code: before,
        revision: revisionOf(before),
      };
    }
    if (before === code) return { ok: true, action: "save", file, revision, checks: [] };

    const refuse = (checks: CodeCheck[]): EditFailure | null => {
      const problems = failed(checks);
      const parse = problems.find((c) => c.id === "parse");
      if (!problems.length || (force && !parse)) return null;
      return {
        ok: false,
        reason: "checks",
        error: parse ? "Not saved: the code has a syntax error." : `Not saved yet: ${problems.map((c) => c.label).join(", ")}.`,
        checks,
        canForce: !parse,
      };
    };

    if (now.draft) {
      const checks = await compose!.checkCode(now.draft.id, code);
      const refused = refuse(checks);
      if (refused) return refused;
      const problem = await compose!.setCode(now.draft.id, code, checks);
      if (problem) return error(problem);
      const applyId = randomUUID();
      remember(applyId, { file, draft: { id: now.draft.id, before, after: code } });
      const updated = (await compose!.codeOf(now.draft.id)) ?? undefined;
      return { ok: true, action: "save", file, revision: revisionOf(code), checks, applyId, updated };
    }

    const absolute = now.absolute!;
    const checks = await runChecks({
      root,
      file,
      absolute,
      before,
      after: code,
      packages: gatherCodeContext(root, absolute, "").packages,
      byHand: true,
    });
    const refused = refuse(checks);
    if (refused) return refused;
    const after = toFile(code, now.raw);
    const plan = gone
      ? apply.planFiles([
          { file, after },
          { file: gone, after: null },
        ])
      : apply.planRewrite(file, after);
    if ("error" in plan) return error(plan.error);
    const written = await writeCodeChange(apply, plan.planId, compile);
    if (!written.ok) {
      if (written.applyId) remember(written.applyId, { file });
      return { ok: false, reason: "error", error: written.error, applyId: written.applyId };
    }
    if (written.action !== "write") return error("The dev server gave an unexpected answer.");
    remember(written.applyId, { file });
    return { ok: true, action: "save", file, revision: revisionOf(code), checks, applyId: written.applyId };
  }

  /** A data file (`plans.ts`): only one value or item of a list in it changed. */
  async function saveData(file: string, before: string, code: string): Promise<EditResponse> {
    const absolute = path.resolve(root, file);
    if (!isInProject(root, absolute)) return error(`${file} can't be changed from here.`);
    if (before === code) return { ok: true, action: "save", file, revision: revisionOf(toEditor(code)), checks: [] };
    const { packages } = gatherCodeContext(root, absolute, "");
    const checks = await runChecks({ root, file, absolute, before, after: code, packages, byHand: true });
    const problems = failed(checks);
    if (problems.length) return { ok: false, reason: "checks", error: problems[0].problems[0], checks, canForce: false };
    const plan = apply.planDesign([{ file, before, after: code }]);
    if ("error" in plan) return error(plan.error);
    const written = await writeCodeChange(apply, plan.planId, compile);
    if (!written.ok) {
      if (written.applyId) remember(written.applyId, { file });
      return { ok: false, reason: "error", error: written.error, applyId: written.applyId };
    }
    if (written.action !== "write") return error("The dev server gave an unexpected answer.");
    remember(written.applyId, { file });
    return { ok: true, action: "save", file, revision: revisionOf(toEditor(code)), checks, applyId: written.applyId };
  }

  type ItemEdit = Extract<PartEdit, { do: "delete" | "duplicate" | "text" | "field" | "step" }>;
  /** A change to one item of a list, in the list's data. Null when no list makes it, or its data doesn't say that text. */
  async function itemEdit(item: ListItem, edit: ItemEdit): Promise<EditResponse | null> {
    const at = compose!.spotIn("file" in item.at ? { ...item.at, outside: true } : item.at, "replace");
    if ("error" in at) return error(at.error);
    const found = findItem(root, at, item);
    if (!found) return edit.do === "step" || edit.do === "field" ? error("It isn't an item of a list.") : null;
    if ("why" in found) return error(found.why);
    if (edit.do === "delete" && edit.look) return { ok: true, action: "look", list: { name: found.name, count: found.items.length } };
    const done =
      edit.do === "delete"
        ? deleteItem(found)
        : edit.do === "duplicate"
          ? duplicateItem(found)
          : edit.do === "step"
            ? stepItem(found, Number(edit.by) || 0)
            : edit.do === "field"
              ? setField(found, String(edit.name), edit.value)
              : retypeItem(found, String(edit.from), String(edit.to).replace(/\s+/g, " ").trim().slice(0, 2000));
    if (!done) return null;
    if ("error" in done) return error(done.error);
    // The list of a draft is in the draft's own code.
    const inDraft = at.draft && found.file === at.file;
    const result = inDraft
      ? await save(previewUrl(at.draft!).slice(1), revisionOf(toEditor(found.code)), done.code, false)
      : /\.[jt]sx$/.test(found.file)
        ? await save(found.file, revisionOf(toEditor(found.code)), done.code, false)
        : await saveData(found.file, found.code, done.code);
    if (!result.ok && result.reason === "checks") return { ...result, error: failed(result.checks)[0]?.problems[0] ?? result.error };
    if (result.ok && result.action === "save") result.list = found.name;
    if (result.ok && result.action === "save" && found.elsewhere) result.note = `${found.name} is used in other places too, and those changed with it.`;
    return result;
  }

  /** What can be set on a part, and the values of the list item it is. */
  async function settings({ target, item }: Extract<EditRequest, { action: "settings" }>): Promise<EditResponse> {
    if (!compose) return error("Settings need AI on in the Vite plugin options.");
    // Made by a list: the one use there is shows every item.
    const at = compose.spotIn("file" in target ? { ...target, outside: true } : target, "replace");
    if ("error" in at) return error(at.error);
    const now = readSettings(root, at);
    if ("error" in now) return error(now.error);
    const { of, settings: known, places } = now;
    const answer: EditResponse = { ok: true, action: "settings", of, settings: known, places, ...(now.options && { options: now.options }) };
    if (!item) return answer;
    const made = compose.spotIn("file" in item.at ? { ...item.at, outside: true } : item.at, "replace");
    const found = "error" in made ? { why: made.error } : findItem(root, made, item);
    if (!found) return answer;
    if ("why" in found) return { ...answer, why: found.why };
    return { ...answer, item: { list: found.name, index: found.index, count: found.items.length, fields: fieldsOf(found) } };
  }

  /** What a part does and when it shows, and what it could do. */
  function actions({ target, owner }: Extract<EditRequest, { action: "actions" }>): EditResponse {
    if (!compose) return error("Actions need AI on in the Vite plugin options.");
    const at = compose.spotIn("file" in target ? { ...target, outside: true } : target, "replace");
    if ("error" in at) return error(at.error);
    const use = owner && compose.spotIn("file" in owner ? { ...owner, outside: true } : owner, "replace");
    const now = readActions(root, at, use && !("error" in use) ? use : undefined);
    return "error" in now ? error(now.error) : { ok: true, action: "actions", ...now };
  }

  /** What of the app could fill a part, or what a form could be sent to. */
  function connects({ action, target }: Extract<EditRequest, { action: "data" | "form" }>): EditResponse {
    if (!compose) return error("This needs AI on in the Vite plugin options.");
    const at = compose.spotIn("file" in target ? { ...target, outside: true } : target, "replace");
    if ("error" in at) return error(at.error);
    if (action === "data") {
      const now = readData(root, at);
      return "error" in now ? error(now.error) : { ok: true, action, ...now };
    }
    const now = readForm(root, at);
    return "error" in now ? error(now.error) : { ok: true, action, ...now };
  }

  /** Saves the first way of writing a change that passes the checks. */
  async function saveOne(spot: Spot & { draft?: Draft }, ways: Ways): Promise<EditResponse> {
    if ("error" in ways) return error(ways.error);
    const file = spot.draft ? previewUrl(spot.draft).slice(1) : spot.file;
    const revision = revisionOf(toEditor(spot.code));
    let refused: EditResponse | undefined;
    for (const { code, note } of ways) {
      const misplaced = newlyMisplaced(spot.code, code, spot.file);
      if (misplaced) return error(misplaced);
      let result = await save(file, revision, code, false);
      if (!result.ok && result.reason === "checks") {
        const real = failed(result.checks).flatMap((c) => c.problems).filter((p) => !UNUSED.test(p));
        if (real.length || !result.canForce) {
          refused ??= { ...result, error: real[0] ?? result.error };
          continue;
        }
        result = await save(file, revision, code, true);
      }
      if (result.ok && result.action === "save" && note) result.note = note;
      return result;
    }
    return refused!;
  }

  const draftOfFile = (file: string) => /^\.point-edit\/drafts\/([\w-]+)\.[jt]sx$/.exec(file)?.[1];
  const UNUSED = /never (?:used|read)|is defined but|unused/i;
  /**
   * A change made on the preview. It's written at once, so nothing that
   * fails a check gets through, except a name it leaves unused.
   */
  async function part({ target, also, tag, owner, item, edit }: Extract<EditRequest, { action: "part" }>): Promise<EditResponse> {
    if (!compose) return error("Editing on the preview needs AI on in the Vite plugin options.");
    if (edit.do === "size" && !usesTailwind(root)) return error(NEEDS_TAILWIND);
    if ("draftId" in target) {
      const draft = await compose.codeOf(target.draftId);
      if (edit.do === "delete" && draft && !target.line) {
        const removed = compose.removeDraft(draft.id, edit.look);
        if ("error" in removed) return error(removed.error);
        if (edit.look) return { ok: true, action: "look" };
        const applyId = randomUUID();
        remember(applyId, { file: previewUrl(draft).slice(1), restore: removed.restore });
        return { ok: true, action: "draft-deleted", applyId, draftId: draft.id };
      }
    }
    if (edit.do === "step" || edit.do === "field" || (item && !also?.length && (edit.do === "delete" || edit.do === "duplicate"))) {
      if (!item) return error("It isn't an item of a list.");
      const done = await itemEdit(item, edit);
      if (done) return done;
    }
    if (edit.do === "act" || edit.do === "unact" || edit.do === "when" || edit.do === "bind" || edit.do === "state") {
      const at = compose.spotIn("file" in target ? { ...target, outside: true } : target, "replace");
      if ("error" in at) return error(at.error);
      if (edit.do === "act" && edit.action.kind === "show") return error("Opening another part goes through a plan.");
      return await saveOne(
        at,
        edit.do === "act"
          ? addAction(root, at, String(edit.event), edit.action as Parameters<typeof addAction>[3])
          : edit.do === "unact"
            ? removeAction(root, at, String(edit.event), Number(edit.index))
            : edit.do === "when"
              ? setWhen(root, at, edit.when)
              : edit.do === "bind"
                ? bindValue(root, at, String(edit.name), edit.to)
                : changeState(root, at, String(edit.name), edit.value, edit.add === true),
      );
    }
    // Deleting or copying a component means its use in the parent; its text and size are its own.
    const own = "file" in target ? { ...target, usage: undefined } : target;
    const isOwn = edit.do === "text" || edit.do === "size" || edit.do === "name";
    // A setting of something a list makes is set at its one use, for every item.
    const at = compose.spotIn(isOwn ? own : (edit.do === "setting" || edit.do === "options") && "file" in target ? { ...target, outside: true } : target, "replace");
    if ("error" in at)
      return error(
        /list/i.test(at.error) && edit.do !== "text"
          ? "It's made from a list, once per item. Change the list in the code instead."
          : at.error,
      );
    // A page component used in a draft: the draft's code as it is, not its preview file's.
    const asWritten = async (spot: Spot & { draft?: Draft }): Promise<Spot & { draft?: Draft }> => {
      const id = !spot.draft && draftOfFile(spot.file);
      const draft = id && (await compose!.codeOf(id));
      return draft ? { ...spot, file: draft.file, code: draft.code, draft } : spot;
    };
    const spots = [await asWritten(at)];
    if (edit.do === "text" && owner) {
      const use = compose.spotIn(owner, "replace");
      if (!("error" in use)) spots.push(await asWritten(use));
    }
    // The other parts, which one change can only reach in the same file.
    const more: Spot[] = [];
    for (const end of Array.isArray(also) ? also.slice(0, MAX_PARTS) : []) {
      const other = compose.spotIn(end, "replace");
      if ("error" in other) return error(other.error);
      if (other.file !== at.file || other.draft?.id !== at.draft?.id)
        return error(`These parts are in different files (${path.basename(at.file)} and ${path.basename(other.file)}). Change them one file at a time.`);
      more.push({ ...other, file: spots[0].file, code: spots[0].code });
    }
    let to: Spot | undefined;
    if (edit.do === "move") {
      const there = compose.spotIn(edit.to, edit.position);
      if ("error" in there) return error(there.error);
      if (there.file !== at.file || there.draft?.id !== at.draft?.id)
        return error("Several parts can only move together inside one file. Group them first, then move the group.");
      to = { ...there, file: spots[0].file, code: spots[0].code };
    }
    const change = (spot: Spot, tag?: string) => {
      if (edit.do === "repeat") return repeatParts([spot, ...more], edit.count);
      if (edit.do === "setting") return changeSetting(root, spot, String(edit.name), edit.value);
      if (edit.do === "options") return changeOptions(spot, edit.now, edit.options);
      if (edit.do === "group" || edit.do === "move" || more.length) return editParts([spot, ...more], edit, { to, tailwind: usesTailwind(root), screens: () => readScreens(root) });
      if (edit.do === "ungroup") return ungroup(spot);
      if (edit.do === "name") return namePart(spot, edit.name);
      return editPart(spot, edit, tag);
    };
    let problem = "";
    for (const [i, spot] of spots.entries()) {
      const usage = "file" in target && target.usage && !isOwn;
      const done = change(spot, i || usage ? undefined : tag);
      if ("error" in done) {
        problem ||= done.error;
        continue;
      }
      const misplaced = newlyMisplaced(spot.code, done.code, spot.file);
      if (misplaced) return error(misplaced);
      const file = spot.draft ? previewUrl(spot.draft).slice(1) : spot.file;
      const revision = revisionOf(toEditor(spot.code));
      let gone: string | undefined;
      if (edit.do === "delete" && edit.component) {
        const own = { file: String(edit.component.file), name: String(edit.component.name) };
        const code = (await read(own.file))?.raw;
        if (code === undefined) return error(`Couldn't read ${own.file}.`);
        const keep = spot.draft
          ? "only the draft changes"
          : whyKeep(root, own, code, { file: spot.file, code: done.code }, compose.drafts());
        if (edit.look) return { ok: true, action: "look", keep };
        if (keep) return error(`${own.file} can't be deleted: ${keep}.`);
        gone = own.file;
      } else if (edit.do === "delete" && edit.look) return { ok: true, action: "look" };
      let result = await save(file, revision, done.code, false, gone);
      if (!result.ok && result.reason === "checks" && result.canForce) {
        const problems = failed(result.checks).flatMap((c) => c.problems);
        if (!problems.every((p) => UNUSED.test(p))) return { ...result, error: problems.find((p) => !UNUSED.test(p))! };
        result = await save(file, revision, done.code, true, gone);
        if (result.ok && result.action === "save") result.note = `Left over in the code: ${problems[0]}`;
      }
      return result;
    }
    // Text a list's data holds, once the code itself doesn't say it.
    if (edit.do === "text" && item) {
      const done = await itemEdit(item, edit);
      if (done) return done;
    }
    return error(problem);
  }

  const undone = new Map<string, Saved>();
  async function step(action: "undo" | "redo", applyId: string): Promise<EditResponse> {
    const [held, next] = action === "undo" ? [saved, undone] : [undone, saved];
    const entry = held.get(applyId);
    if (!entry) return error(`Nothing to ${action} for that save (the dev server may have restarted).`);
    if (entry.restore) {
      const draft = entry.restore();
      if ("error" in draft) return error(draft.error);
      saved.delete(applyId);
      return { ok: true, action: "undo", file: entry.file, revision: revisionOf(draft.code), updated: draft, final: true };
    }
    if (entry.draft) {
      const { id } = entry.draft;
      const [from, to] = action === "undo" ? [entry.draft.after, entry.draft.before] : [entry.draft.before, entry.draft.after];
      const draft = await compose?.codeOf(id);
      if (!draft) return error("That draft is gone.");
      if (draft.code !== from) return error(`The draft was changed after that save, so it can't be ${action === "undo" ? "undone" : "redone"} here.`);
      const problem = await compose!.setCode(id, to, await compose!.checkCode(id, to));
      if (problem) return error(problem);
    } else {
      const result = apply[action](applyId);
      if ("error" in result) return { ok: false, reason: "error", ...result };
    }
    held.delete(applyId);
    next.set(applyId, entry);
    while (next.size > MAX_KEPT) next.delete(next.keys().next().value as string);
    const now = await read(entry.file);
    const updated = entry.draft && ((await compose?.codeOf(entry.draft.id)) ?? undefined);
    return { ok: true, action, file: entry.file, revision: revisionOf(toEditor(now?.raw ?? "")), updated };
  }

  async function handle(request: EditRequest): Promise<EditResponse> {
    try {
      if (request?.action === "open" && typeof request.file === "string")
        return await open(request.file, request.line, request.column);
      if (request?.action === "save" && typeof request.file === "string" && typeof request.code === "string")
        return await save(request.file, String(request.revision), request.code, request.force === true);
      if (request?.action === "part" && request.target && request.edit) return await part(request);
      if (request?.action === "settings" && request.target) return await settings(request);
      if (request?.action === "redraw") {
        const file = path.resolve(root, String(request.file));
        if (!redraw || !isInProject(root, file) || !/\.[jt]sx$/.test(file)) return error("That can't be shown here.");
        await redraw(file);
        return { ok: true, action: "redraw" };
      }
      if (request?.action === "screens") return { ok: true, action: "screens", ...readScreens(root) };
      if (request?.action === "pages") return { ok: true, action: "pages", ...readPages(root) };
      if (request?.action === "items") return { ok: true, action: "items", sources: readItems(root) };
      if (request?.action === "item-lists") return { ok: true, action: "item-lists", lists: itemLists(root, String(request.source), String(request.at)) };
      if (request?.action === "page-facts") {
        const facts = pageFacts(root, String(request.address), compose?.drafts() ?? []);
        return "error" in facts ? error(facts.error) : { ok: true, action: "page-facts", ...facts };
      }
      if (request?.action === "actions" && request.target) return actions(request);
      if ((request?.action === "data" || request?.action === "form") && request.target) return connects(request);
      if (request?.action === "undo" || request?.action === "redo") return await step(request.action, String(request.applyId));
      return error("Malformed request.");
    } catch (err) {
      return error(err instanceof Error ? err.message : String(err));
    }
  }

  return { handle };
}
