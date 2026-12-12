import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import type { CodeCheck, EditFailure, EditRequest, EditResponse, LineRange } from "@point-edit/core";
import { resolveProjectFile, type createApplyService } from "./apply.js";
import { failed, runChecks } from "./code/checks.js";
import { gatherCodeContext } from "./code/context.js";
import { writeCodeChange } from "./codeChange.js";
import type { createComposeService } from "./compose/service.js";
import { draftIdFrom } from "./compose/store.js";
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

const MAX_KEPT = 20;

type Options = {
  root: string;
  apply: ReturnType<typeof createApplyService>;
  compose?: ReturnType<typeof createComposeService> | null;
  /** Compiles a written file through the dev server; throwing undoes the write. */
  compile?: (file: string) => Promise<void>;
};

const error = (message: string): EditFailure => ({ ok: false, reason: "error", error: message });

export function createEditor({ root, apply, compose, compile }: Options) {
  /** What an undo puts back: a project file through the apply service, or a draft's earlier code. */
  const saved = new Map<string, { file: string; draft?: { id: string; before: string; after: string } }>();
  const remember = (id: string, value: { file: string; draft?: { id: string; before: string; after: string } }) => {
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

  async function save(file: string, revision: string, edited: string, force: boolean): Promise<EditResponse> {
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
      return { ok: true, action: "save", file, revision: revisionOf(code), checks, applyId };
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
    const plan = apply.planRewrite(file, toFile(code, now.raw));
    if ("error" in plan) return error(plan.error);
    const written = await writeCodeChange(apply, plan.planId, compile);
    if (!written.ok) return error(written.error);
    if (written.action !== "write") return error("The dev server gave an unexpected answer.");
    remember(written.applyId, { file });
    return { ok: true, action: "save", file, revision: revisionOf(code), checks, applyId: written.applyId };
  }

  async function undo(applyId: string): Promise<EditResponse> {
    const entry = saved.get(applyId);
    if (!entry) return error("Nothing to undo for that save (the dev server may have restarted).");
    if (entry.draft) {
      const { id, before, after } = entry.draft;
      const draft = await compose?.codeOf(id);
      if (!draft) return error("That draft is gone.");
      if (draft.code !== after) return error("The draft was changed after that save, so it can't be undone here.");
      const problem = await compose!.setCode(id, before, await compose!.checkCode(id, before));
      if (problem) return error(problem);
    } else {
      const result = apply.undo(applyId);
      if ("error" in result) return error(result.error);
    }
    saved.delete(applyId);
    const now = await read(entry.file);
    return { ok: true, action: "undo", file: entry.file, revision: revisionOf(toEditor(now?.raw ?? "")) };
  }

  async function handle(request: EditRequest): Promise<EditResponse> {
    try {
      if (request?.action === "open" && typeof request.file === "string")
        return await open(request.file, request.line, request.column);
      if (request?.action === "save" && typeof request.file === "string" && typeof request.code === "string")
        return await save(request.file, String(request.revision), request.code, request.force === true);
      if (request?.action === "undo") return await undo(String(request.applyId));
      return error("Malformed request.");
    } catch (err) {
      return error(err instanceof Error ? err.message : String(err));
    }
  }

  return { handle };
}
