import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  atPosition,
  cleanPosition,
  DRAFT_STATUSES,
  type CodeCheck,
  type CodeReview,
  type ComposeEnd,
  type ComposeRequest,
  type ComposeResponse,
  type Draft,
  type DraftStatus,
  type ElementSpec,
  type FreePosition,
  type PlacePosition,
} from "@point-edit/core";
import { resolveProjectFile, type createApplyService } from "../apply.js";
import { failed, parseCode, runChecks } from "../code/checks.js";
import { gatherCodeContext, NEEDS_TAILWIND, usesTailwind } from "../code/context.js";
import { reviewChange } from "../code/review.js";
import { suggestCodeChange } from "../codeChange.js";
import { unifiedDiff } from "../diff.js";
import { chat, resolveProvider, type ChatMessage, type ProviderConfig } from "../handler.js";
import { compileUtilities } from "../tailwind.js";
import { converse } from "./chat.js";
import { blankComponent, ELEMENT_TEMPLATES, elementJsx, elementLabel, isElementSpec } from "./elements.js";
import { jsxAt, moveJsx, type Spot } from "./move.js";
import { createPageContext } from "./pageContext.js";
import { exportKind, findUsage, importLine, importPath, placeJsx, replaceJsx } from "./place.js";
import { gitName, hashOf, shareDraft } from "./share.js";
import { DRAFT_DIR, createDraftStore, draftIdFrom, previewUrl } from "./store.js";
import { rendersOf } from "./users.js";

/**
 * Compose: the AI drafts a new component from a description. The draft is
 * checked like any code change (types, React rules, safety, accessibility,
 * an AI review), then saved in `.point-edit/drafts/` (see store.ts) so the canvas
 * renders it live. Nothing in your source changes until you link it (place
 * or wire) or create it, and then only through a reviewed plan.
 */

export const DRAFT_SYSTEM_PROMPT = `You are Point-and-Edit, a meticulous senior React engineer creating ONE new component file for a running app.

Rules:
1. Export the component as the default export: export default function <Name>(props) { … }. Name is PascalCase.
2. It must render on its own with no props: every prop optional, with sensible defaults and realistic sample content.
3. Self-contained UI: no data fetching, network calls, timers that never stop, global side effects, raw HTML or navigation.
4. Import only React, installed packages, and the existing project components listed (with the import path given).
5. Follow the project context exactly: its rules and skills, its styling approach (Tailwind utilities if it uses them), its naming and TypeScript types (strict mode: type props, state, refs and handlers).
6. Follow the rules of React (hooks at the top level, effects clean up, keys on list items) and make it accessible (real buttons with type, labels, ARIA, keyboard support).
7. Keep it focused and under 180 lines.

Answer with a JSON object only: {"name": "<PascalCase>", "summary": "<one short line>", "code": "<the whole file>"}`;

const MAX_ATTEMPTS = 4;
const MAX_TOKENS = 12_000;
const NAME = /^[A-Z][A-Za-z0-9]{1,40}$/;

type State = { draft: Draft; messages: ChatMessage[] };

/** Words inside string literals that look like Tailwind classes, for the preview's CSS. */
export function classCandidates(code: string): string[] {
  const out = new Set<string>();
  for (const match of code.matchAll(/["'`]([^"'`\n]{1,400})["'`]/g)) {
    for (const word of match[1].split(/\s+/)) if (/^[!-]?[a-z@][\w:/\-[\].#%()!,]*$/i.test(word)) out.add(word);
  }
  return [...out].slice(0, 600);
}

/** Existing components a draft may reuse: exported PascalCase functions under src (or the root). */
function projectComponents(root: string, fromFile: string): string[] {
  const scan = fs.existsSync(path.join(root, "src")) ? path.join(root, "src") : root;
  const out: string[] = [];
  const visit = (dir: string) => {
    for (const name of fs.readdirSync(dir).sort()) {
      if (out.length >= 30) return;
      if (name.startsWith(".") || name === "node_modules" || name === "dist") continue;
      const full = path.join(dir, name);
      // Not through symlinks: they can lead out of the project, or round in circles.
      const stat = fs.lstatSync(full, { throwIfNoEntry: false });
      if (stat?.isDirectory()) visit(full);
      else if (stat?.isFile() && /\.[jt]sx$/.test(name)) {
        const code = fs.readFileSync(full, "utf8");
        for (const m of code.matchAll(/export\s+(default\s+)?function\s+([A-Z]\w*)\s*(\([^)]{0,200}\))/g)) {
          const file = path.relative(root, full).split(path.sep).join("/");
          const kind = m[1] ? "default" : "named";
          out.push(`${m[2]}${m[3]} — ${importLine(m[2], kind, importPath(fromFile, file))}`);
        }
      }
    }
  };
  visit(scan);
  return out;
}

function readAnswer(content: string): { name: string; summary: string; code: string } | string {
  try {
    const v = JSON.parse(content) as { name?: unknown; summary?: unknown; code?: unknown };
    if (typeof v.code !== "string" || !v.code.trim()) return 'Your answer has no "code".';
    if (typeof v.name !== "string" || !NAME.test(v.name)) return '"name" must be a PascalCase component name.';
    return { name: v.name, summary: typeof v.summary === "string" ? v.summary.trim().slice(0, 200) : v.name, code: v.code };
  } catch {
    return "Your answer was not valid JSON.";
  }
}

export function createComposeService(root: string, config: ProviderConfig, apply: ReturnType<typeof createApplyService>) {
  const drafts = new Map<string, State>();
  const store = createDraftStore(root);
  const pageContext = createPageContext(root, () => projectComponents(root, `${folderFor().folder}/New.tsx`));
  const all = () => [...drafts.values()].map((s) => s.draft);
  const save = () => {
    for (const d of all()) {
      // What was approved isn't what it is now.
      if (d.status === "approved" && d.approvedCode !== hashOf(d.code)) d.status = "review";
      if (d.status !== "approved") delete d.approvedCode;
    }
    store.save(all());
  };
  const onDisk = () => store.load((name, ext) => `${folderFor().folder}/${name}${ext}`);
  for (const draft of onDisk()) {
    const written = resolveProjectFile(root, draft.file);
    // Already written to the project as it is: it's a real component now.
    if (written && fs.existsSync(written) && fs.readFileSync(written, "utf8") === draft.code) store.remove(draft);
    else drafts.set(draft.id, { draft, messages: [] });
  }

  let syncing: Promise<void> | null = null;
  /** Drafts edited in an editor (or just loaded) get their checks and CSS again. */
  const sync = () =>
    (syncing ??= (async () => {
      // New ones, and new details, that came with a pull.
      for (const draft of onDisk()) if (!drafts.has(draft.id)) drafts.set(draft.id, { draft, messages: [] });
      for (const { draft } of drafts.values()) {
        const now = store.changed(draft.id);
        if (now) Object.assign(draft, { ...now, children: now.children.filter((c) => drafts.has(c)) });
      }
      for (const { draft } of [...drafts.values()]) {
        const code = store.read(draft, all());
        if (code === null) {
          forget(draft.id);
          continue;
        }
        const edited = code !== draft.code;
        if (!edited && draft.css !== null && draft.checks.length) continue;
        draft.code = code;
        const checks = edited || !draft.checks.length ? await checkDraft(draft, code) : draft.checks;
        const css = await compileUtilities(classCandidates(code), root).catch(() => "");
        // Changed while this waited: that change brought its own checks and CSS.
        if (draft.code === code) Object.assign(draft, { checks, css });
      }
      save();
    })().finally(() => (syncing = null)));
  const checkDraft = (draft: Draft, code: string) =>
    runChecks({
      root,
      file: draft.file,
      absolute: path.resolve(root, draft.file),
      before: "",
      after: code,
      packages: gatherCodeContext(root, path.resolve(root, draft.file), draft.description).packages,
      extraFiles: new Map(
        allDescendants(draft.id).map((d) => [path.resolve(root, drafts.get(d)!.draft.file), drafts.get(d)!.draft.code]),
      ),
    });

  const allDescendants = (id: string, seen = new Set<string>()): string[] => {
    for (const child of drafts.get(id)?.draft.children ?? []) {
      if (!seen.has(child) && drafts.has(child)) {
        seen.add(child);
        allDescendants(child, seen);
      }
    }
    return [...seen];
  };
  const extraFor = (id: string) =>
    [id, ...allDescendants(id)].map((d) => drafts.get(d)!.draft).map((d) => ({ file: d.file, code: d.code }));

  /** The generate → check → repair → review loop for a whole new file. */
  async function generate(
    messages: ChatMessage[],
    topic: string,
    fixedName: string | null,
    fileFor: (name: string) => string,
    ownId?: string,
  ) {
    const provider = resolveProvider(config, 90_000);
    if (!provider)
      return { ok: false as const, error: "Drafting needs an API key. Add one to .env.local and restart the dev server." };
    let lastChecks: CodeCheck[] | undefined;
    let lastProblem = "";
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const reply = await chat(provider, messages, false, MAX_TOKENS);
      if (!reply.ok) return { ok: false as const, error: reply.error, checks: lastChecks };
      messages.push({ role: "assistant", content: reply.content });
      const retry = (problem: string) => {
        lastProblem = problem;
        messages.push({
          role: "user",
          content: `That can't be accepted yet:\n${problem}\n\nFix every problem and return the complete JSON again.`,
        });
      };
      const answer = readAnswer(reply.content);
      if (typeof answer === "string") {
        retry(answer);
        continue;
      }
      const name = fixedName ?? answer.name;
      const file = fileFor(name);
      const absolute = path.resolve(root, file);
      if (!resolveProjectFile(root, file))
        return { ok: false as const, error: `${file} isn't a place for a component in this project.` };
      const taken = fs.existsSync(absolute) || [...drafts.values()].some((s) => s.draft.file === file && s.draft.id !== ownId);
      if (!fixedName && taken) {
        retry(`A component named ${name} already exists (${file}). Pick another name.`);
        continue;
      }
      const code = answer.code.endsWith("\n") ? answer.code : `${answer.code}\n`;
      if (exportKind(code, file, name) !== "default") {
        retry(`The file must \`export default function ${name}\`.`);
        continue;
      }
      const extraFiles = new Map(
        (ownId ? allDescendants(ownId) : []).map((d) => [
          path.resolve(root, drafts.get(d)!.draft.file),
          drafts.get(d)!.draft.code,
        ]),
      );
      const context = gatherCodeContext(root, absolute, topic);
      const checks: CodeCheck[] = await runChecks({
        root,
        file,
        absolute,
        before: "",
        after: code,
        packages: context.packages,
        extraFiles,
      });
      lastChecks = checks;
      if (failed(checks).length) {
        retry(
          failed(checks)
            .map((c) => `${c.label}:\n${c.problems.map((p) => `- ${p}`).join("\n")}`)
            .join("\n"),
        );
        continue;
      }
      const review: CodeReview = await reviewChange(provider, {
        request: topic,
        file,
        diff: unifiedDiff(file, "", code, 3).diff,
        rules: context.text,
      });
      const blocking = review.issues.filter((i) => i.severity === "error");
      if (blocking.length && attempt < MAX_ATTEMPTS) {
        retry(`A reviewer found:\n${blocking.map((i) => `- ${i.message}`).join("\n")}`);
        continue;
      }
      if (blocking.length)
        return { ok: false as const, error: `The AI reviewer still found problems: ${blocking[0].message}`, checks };
      return {
        ok: true as const,
        name,
        file,
        code,
        summary: answer.summary,
        checks,
        review,
        model: provider.model,
        attempts: attempt,
        used: context.used,
      };
    }
    const first = lastProblem.split("\n").find((l) => l.trim().startsWith("-")) ?? lastProblem.split("\n")[0];
    return {
      ok: false as const,
      error: `After ${MAX_ATTEMPTS} tries the draft still didn't pass the checks. ${first.replace(/^-\s*/, "")}`,
      checks: lastChecks,
    };
  }

  /** The id is the draft's file name, so it starts with the component's. */
  const newId = (name: string) => `${name}-${randomUUID().slice(0, 4)}`;

  async function finish(draft: Draft): Promise<Draft> {
    // Saved before anything waits: a list from another tab meanwhile reads the files.
    save();
    draft.css = await compileUtilities(classCandidates(draft.code), root).catch(() => null);
    return draft;
  }

  /** The opening of a drafting conversation: the project's context and what to build. */
  function briefing(sample: string, description: string, name?: string, nearFile?: string | null, details?: string) {
    const context = gatherCodeContext(root, path.resolve(root, sample), description);
    const reusable = projectComponents(root, sample);
    const messages: ChatMessage[] = [
      { role: "system", content: DRAFT_SYSTEM_PROMPT },
      {
        role: "user",
        content: [
          context.text,
          reusable.length ? `Existing components you may reuse:\n${reusable.join("\n")}` : "",
          nearFile
            ? `Match the style of ${nearFile}:\n${fs.readFileSync(path.resolve(root, nearFile), "utf8").split("\n").slice(0, 120).join("\n")}`
            : "",
          `The file will be ${path.posix.dirname(sample)}/<Name>${path.extname(sample)}.`,
          name ? `Name it ${name}.` : "",
          `Describe it: ${description.slice(0, 1000)}`,
          details ? `More about it, from the person who asked:\n${details.slice(0, 1500)}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ];
    return { messages, reusable };
  }

  async function newDraft(description: string, name?: string, near?: string, details?: string): Promise<ComposeResponse> {
    if (!description?.trim()) return { ok: false, error: "Describe the component first." };
    if (name && !NAME.test(name)) return { ok: false, error: "The name must be PascalCase, like PricingCard." };
    const { folder, ext, nearFile } = folderFor(near);
    const fileFor = (n: string) => `${folder}/${n}${ext}`;
    const { messages, reusable } = briefing(fileFor(name ?? "NewComponent"), description, name, nearFile, details);
    const result = await generate(messages, details ? `${description}\n${details}` : description, name ?? null, fileFor);
    if (!result.ok) return { ok: false, error: result.error, checks: result.checks };
    const id = newId(result.name);
    const draft: Draft = {
      id,
      name: result.name,
      file: result.file,
      description,
      summary: result.summary,
      code: result.code,
      previewUrl: previewUrl({ id, file: result.file }),
      css: null,
      checks: result.checks,
      review: result.review,
      model: result.model,
      attempts: result.attempts,
      context: [...result.used, ...(reusable.length ? ["project components"] : []), ...(nearFile ? [`style: ${nearFile}`] : [])],
      children: [],
      owner: (await gitName(root)) || undefined,
      status: "draft",
    };
    drafts.set(id, { draft, messages });
    return { ok: true, action: "draft", draft: await finish(draft) };
  }

  async function revise(draftId: string, request: string): Promise<ComposeResponse> {
    const state = drafts.get(draftId);
    if (!state) return { ok: false, error: "That draft is gone (it may have been discarded or written)." };
    if (!request?.trim()) return { ok: false, error: "Say what to change." };
    // Revisions start from the current code (it may include placed children), not the whole history.
    const messages: ChatMessage[] = [
      // A draft loaded from disk, or built by hand, has no conversation yet.
      ...(state.messages.length
        ? state.messages.slice(0, 2)
        : briefing(state.draft.file, state.draft.description, state.draft.name).messages),
      {
        role: "assistant",
        content: JSON.stringify({ name: state.draft.name, summary: state.draft.summary, code: state.draft.code }),
      },
      {
        role: "user",
        content: `Change the draft: ${request.slice(0, 1000)}\nKeep the name ${state.draft.name} and everything else that works. Return the complete JSON.`,
      },
    ];
    const result = await generate(
      messages,
      `${state.draft.description}. Then: ${request}`,
      state.draft.name,
      () => state.draft.file,
      draftId,
    );
    if (!result.ok) return { ok: false, error: result.error, checks: result.checks };
    Object.assign(state.draft, {
      code: result.code,
      summary: result.summary,
      checks: result.checks,
      review: result.review,
      attempts: result.attempts,
      model: result.model,
    });
    state.messages = messages;
    return { ok: true, action: "revise", draft: await finish(state.draft) };
  }

  function forget(draftId: string) {
    drafts.delete(draftId);
    for (const s of drafts.values()) s.draft.children = s.draft.children.filter((c) => c !== draftId);
  }
  function discard(draftId: string) {
    const state = drafts.get(draftId);
    if (!state) return;
    store.remove(state.draft);
    forget(draftId);
    save();
  }

  /** Like discard, but it can be put back; refused while another draft renders it. `look` only checks that. */
  function removeDraft(draftId: string, look = false): { error: string } | { restore: () => Draft | { error: string } } {
    const state = drafts.get(draftId);
    if (!state) return { error: "That draft is gone." };
    const parent = all().find((d) => d.children.includes(draftId));
    if (parent) return { error: `The draft ${parent.name} uses ${state.draft.name}. Delete it there first.` };
    const index = [...drafts.keys()].indexOf(draftId);
    if (!look) discard(draftId);
    return {
      restore: () => {
        if (drafts.has(draftId) || fs.existsSync(store.fileOf(state.draft))) return { error: "There's a draft in its place now." };
        const entries = [...drafts];
        entries.splice(index, 0, [draftId, state]);
        drafts.clear();
        for (const [id, s] of entries) drafts.set(id, s);
        state.draft.children = state.draft.children.filter((c) => drafts.has(c));
        save();
        return state.draft;
      },
    };
  }

  async function setStatus(draftId: string, status: DraftStatus): Promise<ComposeResponse> {
    const draft = await codeOf(draftId);
    if (!draft) return { ok: false, error: "That draft is gone." };
    if (!DRAFT_STATUSES.includes(status)) return { ok: false, error: "Unknown status." };
    draft.status = status;
    draft.approvedCode = status === "approved" ? hashOf(draft.code) : undefined;
    save();
    return { ok: true, action: "draft-updated", draft };
  }

  async function share(draftId: string, look: boolean): Promise<ComposeResponse> {
    const draft = await codeOf(draftId);
    if (!draft) return { ok: false, error: "That draft is gone." };
    const { status, owner } = draft;
    const files = [draft, ...allDescendants(draftId).map((d) => drafts.get(d)!.draft)].flatMap((d) => store.filesOf(d));
    if (!look) {
      draft.owner ??= (await gitName(root)) || undefined;
      if (draft.status === "draft") draft.status = "review";
    }
    save();
    try {
      return { ok: true, action: "share", share: await shareDraft(root, draft, files, look), draft };
    } catch (err) {
      Object.assign(draft, { status, owner });
      save();
      throw err;
    }
  }

  /** What a link starts from: its name, file, code (for a draft), and how to import it. */
  function sourceOf(end: ComposeEnd) {
    if ("draftId" in end) {
      const state = drafts.get(end.draftId);
      if (!state) return { error: "That draft is gone." };
      return {
        name: state.draft.name,
        file: state.draft.file,
        code: state.draft.code,
        draftId: end.draftId,
        kind: "default" as const,
      };
    }
    const absolute = resolveProjectFile(root, end.file);
    if (!absolute || !end.component) return { error: "Link a component card, not a plain element." };
    const code = fs.readFileSync(absolute, "utf8");
    const kind = exportKind(code, end.file, end.component);
    if (!kind) return { error: `${end.component} isn't exported from ${end.file}, so it can't be used elsewhere.` };
    return { name: end.component, file: end.file, code, draftId: undefined, kind };
  }

  async function checkedPlan(
    entries: { file: string; after: string; create?: boolean }[],
    mainFile: string,
    before: string,
    draftIds: string[],
    summary: string,
  ): Promise<ComposeResponse> {
    const extraFiles = new Map(entries.filter((e) => e.create).map((e) => [path.resolve(root, e.file), e.after]));
    const check = (file: string, from: string, after: string) => {
      const absolute = path.resolve(root, file);
      const { packages } = gatherCodeContext(root, absolute, summary);
      return runChecks({ root, file, absolute, before: from, after, packages, extraFiles });
    };
    const checks: CodeCheck[] = await check(mainFile, before, entries.find((e) => e.file === mainFile)!.after);
    // A move changes the file it leaves as well.
    for (const e of entries) {
      if (e.create || e.file === mainFile) continue;
      const more = await check(e.file, fs.readFileSync(path.resolve(root, e.file), "utf8"), e.after);
      for (const bad of failed(more)) {
        const i = checks.findIndex((c) => c.id === bad.id);
        const problems = bad.problems.map((p) => `${fileName(e.file)}: ${p}`);
        if (i < 0) checks.push({ ...bad, problems });
        else checks[i] = { ...checks[i], status: "fail", problems: [...checks[i].problems, ...problems] };
      }
    }
    if (failed(checks).length) {
      return { ok: false, error: `That wouldn't pass the checks: ${failed(checks)[0].problems[0]}`, checks };
    }
    const plan = apply.planFiles(entries);
    if ("error" in plan) return { ok: false, error: plan.error };
    return {
      ok: true,
      action: "plan",
      summary,
      checks,
      review: { verdict: "unavailable", issues: [] },
      context: ["placed by Point-and-Edit (no AI)"],
      model: "none",
      attempts: 1,
      drafts: draftIds,
      file: mainFile,
      ...plan,
    };
  }

  type FileEnd = Extract<ComposeEnd, { file: string }>;
  /**
   * Which file a change at `target` edits, and where in it. Before, after or
   * in place of a component's outer element means where the component is
   * used (the parent's file), never inside the component's own file.
   */
  function spot(target: FileEnd, position: PlacePosition | "replace") {
    const component = target.component;
    if (!component || !target.usage?.length || position === "inside-start" || position === "inside-end") {
      const absolute = resolveProjectFile(root, target.file);
      if (!absolute) return { error: `${target.file} isn't a JSX file inside this project.` };
      const code = fs.readFileSync(absolute, "utf8");
      return { file: target.file, code, at: { line: target.line, column: target.column }, line: target.line };
    }
    // The first file that really renders it; a holder may only pass it through as children.
    let problem = "";
    for (const { file, nth, within } of target.usage) {
      const absolute = resolveProjectFile(root, file);
      if (!absolute) continue;
      const code = fs.readFileSync(absolute, "utf8");
      try {
        const use = findUsage(parseCode(code, file), component, nth, within);
        if ("error" in use) {
          // In a list: the right file, but no place for a neighbour. Don't look further up.
          if (use.found) return { error: use.error };
          problem ||= use.error;
          continue;
        }
        const { line, column } = use.element.loc!.start;
        return { file, code, at: { usage: component, nth, within }, line, column: column + 1 };
      } catch {
        return { error: `${file} doesn't parse right now.` };
      }
    }
    // Its parent may only render other components, with no HTML on the page to point to it. Then the one place that renders it is it.
    const uses = rendersOf(root, { file: target.file, name: component });
    if (uses.length === 1) {
      const [file] = uses;
      const code = fs.readFileSync(path.resolve(root, file), "utf8");
      const use = findUsage(parseCode(code, file), component, 0);
      if ("error" in use) return { error: use.error };
      const { line, column } = use.element.loc!.start;
      return { file, code, at: { usage: component, nth: 0 }, line, column: column + 1 };
    }
    if (uses.length > 1)
      return { error: `${component} is used in ${uses.length} places, and it isn't clear which one this is. Pick the element around it instead.` };
    return { error: problem || `Couldn't find where ${component} is used.` };
  }
  /**
   * A page component used in a draft: beside it, or in its place, is the
   * draft's own code. The page only knows the draft's preview file.
   */
  function throughDraft(end: ComposeEnd, position: PlacePosition | "replace"): ComposeEnd {
    if (!end || "draftId" in end) return end;
    const at = spot(end, position);
    if ("error" in at || !("usage" in at.at)) return end;
    const draftId = draftIdFrom(at.file);
    return draftId && drafts.has(draftId) ? { draftId, line: at.line, column: at.column } : end;
  }
  const fileName = (file: string) => file.split("/").pop();

  async function place(
    source: ComposeEnd,
    target: ComposeEnd,
    position: Parameters<typeof placeJsx>[3],
    free?: FreePosition,
  ): Promise<ComposeResponse> {
    const src = sourceOf(source);
    if ("error" in src) return { ok: false, error: src.error ?? "Can't link that." };
    const classes = cleanPosition(free?.classes);
    if (classes && !usesTailwind(root)) return { ok: false, error: NEEDS_TAILWIND };
    // A component may not take a className, so its position goes on a wrapper.
    const jsx = classes ? `<div className="${classes}"><${src.name} /></div>` : `<${src.name} />`;

    // Into another draft: the draft changes, your files don't.
    if ("draftId" in target) {
      const parent = drafts.get(target.draftId);
      if (!parent) return { ok: false, error: "That draft is gone." };
      if (src.draftId === target.draftId || (src.draftId && allDescendants(src.draftId).includes(target.draftId))) {
        return { ok: false, error: "A draft can't be placed inside itself." };
      }
      const at = target.line && target.column ? { line: target.line, column: target.column } : ("root" as const);
      const pos = at === "root" ? insideOnly(position) : position;
      const imp = importLine(src.name, src.kind, importPath(parent.draft.file, src.file));
      const placed = placeJsx(parent.draft.code, parent.draft.file, at, pos, jsx, src.name, imp, free?.relative);
      if ("error" in placed) return { ok: false, error: placed.error };
      parent.draft.code = placed.code;
      if (src.draftId && !parent.draft.children.includes(src.draftId)) parent.draft.children.push(src.draftId);
      parent.draft.summary = `${parent.draft.summary} · renders ${src.name}`;
      return { ok: true, action: "draft-updated", draft: await finish(parent.draft) };
    }

    const at = spot(target, position);
    if ("error" in at) return { ok: false, error: at.error ?? "Can't place it there." };
    const before = at.code;
    const imp = importLine(src.name, src.kind, importPath(at.file, src.file));
    if (src.file === at.file && src.name === target.component && !("usage" in at.at))
      return { ok: false, error: `${src.name} can't go inside itself.` };
    const placed = placeJsx(before, at.file, at.at, position, jsx, src.name, imp, free?.relative);
    if ("error" in placed) return { ok: false, error: placed.error };
    const draftIds = src.draftId ? [src.draftId, ...allDescendants(src.draftId)] : [];
    const created = src.draftId ? extraFor(src.draftId).map((x) => ({ ...x, after: x.code, create: true })) : [];
    const where = { before: "before", after: "after", "inside-start": "at the start of", "inside-end": "at the end of" }[
      position
    ];
    return checkedPlan(
      [...created, { file: at.file, after: placed.code }],
      at.file,
      before,
      draftIds,
      `Render ${src.name} ${classes ? "freely placed in" : where} ${target.component ?? "the element"} (${fileName(at.file)}:${at.line})`,
    );
  }

  /** A component (draft or existing) in place of the target: an element, or where a component is used. */
  async function replace(source: ComposeEnd, target: ComposeEnd): Promise<ComposeResponse> {
    const src = sourceOf(source);
    if ("error" in src) return { ok: false, error: src.error ?? "Can't use that." };
    if ("draftId" in target) return { ok: false, error: "Replace works on the page's cards. To change a draft, revise it." };
    const at = spot(target, "replace");
    if ("error" in at) return { ok: false, error: at.error ?? "Can't replace that." };
    if ("usage" in at.at && at.at.usage === src.name) return { ok: false, error: `That's already ${src.name}.` };
    const imp = importLine(src.name, src.kind, importPath(at.file, src.file));
    const replaced = replaceJsx(at.code, at.file, at.at, `<${src.name} />`, src.name, imp);
    if ("error" in replaced) return { ok: false, error: replaced.error };
    const draftIds = src.draftId ? [src.draftId, ...allDescendants(src.draftId)] : [];
    const created = src.draftId ? extraFor(src.draftId).map((x) => ({ ...x, after: x.code, create: true })) : [];
    const what = "usage" in at.at ? target.component : "the element";
    return checkedPlan(
      [...created, { file: at.file, after: replaced.code }],
      at.file,
      at.code,
      draftIds,
      `Replace ${what} with ${src.name} (${fileName(at.file)}:${at.line})`,
    );
  }

  async function wire(
    source: ComposeEnd,
    target: ComposeEnd,
    behaviour: "toggle" | "dialog",
    extra?: string,
  ): Promise<ComposeResponse> {
    const src = sourceOf(source);
    if ("error" in src) return { ok: false, error: src.error ?? "Can't link that." };
    if ("draftId" in target)
      return { ok: false, error: "Wire to an element on the page; to put a draft inside another, use Place." };
    const imp = importLine(src.name, src.kind, importPath(target.file, src.file));
    const how =
      behaviour === "dialog"
        ? `When this element is activated (clicked), open <${src.name} /> in a modal dialog: a native <dialog> opened with showModal(), labelled with aria-label or aria-labelledby, with a close button (type="button", aria-label="Close"), closing on Escape and the close button. If the element sits inside a popup that is open, close that popup too.`
        : `When this element is activated (clicked), show <${src.name} /> right after it, and hide it when activated again. Use useState; give the trigger aria-expanded and aria-controls pointing at a wrapper with an id from useId.`;
    const request = `Wire this element to the ${src.name} component. ${how} Import it with exactly: ${imp}${extra ? ` Also: ${extra}` : ""}`;
    const result = await suggestCodeChange(
      root,
      { request, file: target.file, line: target.line, column: target.column, component: target.component },
      config,
      apply,
      src.draftId ? extraFor(src.draftId) : [],
    );
    if (!result.ok) return { ok: false, error: result.error, checks: result.checks };
    const draftIds = src.draftId ? [src.draftId, ...allDescendants(src.draftId)] : [];
    return { ...result, action: "plan", drafts: draftIds, file: target.file };
  }

  /** Where new component files go, next to `near` when given. */
  function folderFor(near?: string) {
    const nearFile = near && resolveProjectFile(root, near) && fs.existsSync(path.resolve(root, near)) ? near : null;
    const folder = nearFile
      ? path.posix.dirname(nearFile)
      : fs.existsSync(path.join(root, "src", "components"))
        ? "src/components"
        : "src";
    return { folder, ext: nearFile?.endsWith(".jsx") ? ".jsx" : ".tsx", nearFile };
  }

  async function blank(name: string, near?: string): Promise<ComposeResponse> {
    if (!NAME.test(name ?? "")) return { ok: false, error: "Name it in PascalCase, like PricingCard." };
    const { folder, ext } = folderFor(near);
    const file = `${folder}/${name}${ext}`;
    const taken =
      fs.existsSync(path.resolve(root, file)) || [...drafts.values()].some((s) => s.draft.name === name || s.draft.file === file);
    if (taken) return { ok: false, error: `${name} already exists. Pick another name.` };
    const code = blankComponent(name, usesTailwind(root));
    const checks = await runChecks({
      root,
      file,
      absolute: path.resolve(root, file),
      before: "",
      after: code,
      packages: new Set<string>(),
    });
    const id = newId(name);
    const description = `${name}: a component built by hand from elements.`;
    const draft: Draft = {
      id,
      name,
      file,
      description,
      summary: "Blank. Drag elements into it.",
      code,
      previewUrl: previewUrl({ id, file }),
      css: null,
      checks,
      review: { verdict: "unavailable", issues: [] },
      model: "none",
      attempts: 1,
      context: ["blank, no AI"],
      children: [],
      owner: (await gitName(root)) || undefined,
      status: "draft",
    };
    drafts.set(id, { draft, messages: [] });
    return { ok: true, action: "blank", draft: await finish(draft) };
  }

  const WHERE: Record<PlacePosition, string> = {
    before: "right before",
    after: "right after",
    "inside-start": "at the start of",
    "inside-end": "at the end of",
  };

  /** New code for a draft, when it passes the checks. */
  async function updateDraft(draft: Draft, code: string): Promise<ComposeResponse> {
    const checks = await checkDraft(draft, code);
    if (failed(checks).length)
      return { ok: false, error: `That wouldn't pass the checks: ${failed(checks)[0].problems[0]}`, checks };
    draft.code = code;
    draft.checks = checks;
    return { ok: true, action: "draft-updated", draft: await finish(draft) };
  }

  /** The code an end points into (a project file or a draft), and where. */
  function spotIn(
    end: ComposeEnd,
    position: PlacePosition | "replace",
  ): (Spot & { line: number; draft?: Draft }) | { error: string } {
    if (!("draftId" in end)) {
      const at = spot(end, position);
      return "error" in at ? { error: at.error ?? "Can't find that." } : at;
    }
    const draft = drafts.get(end.draftId)?.draft;
    if (!draft) return { error: "That draft is gone." };
    const at = end.line && end.column ? { line: end.line, column: end.column } : ("root" as const);
    return { file: draft.file, code: draft.code, at, line: end.line ?? 1, draft };
  }

  async function move(request: Extract<ComposeRequest, { action: "move" }>): Promise<ComposeResponse> {
    const copy = Boolean(request.copy);
    if (request.free && !usesTailwind(root)) return { ok: false, error: NEEDS_TAILWIND };
    // "replace": a component's outer element means its use in the parent, which is what moves.
    const from = spotIn(request.source, "replace");
    if ("error" in from) return { ok: false, error: from.error };
    const to = spotIn(request.target, request.position);
    if ("error" in to) return { ok: false, error: to.error };
    if (!copy && from.draft !== to.draft) return { ok: false, error: "Between a draft and a page it can only be copied." };
    const position = to.at === "root" ? insideOnly(request.position) : request.position;
    const named = cleanLabel(request.label) || "element";
    const near =
      cleanLabel(request.near) || ("component" in request.target && request.target.component) || to.draft?.name || "the element";
    const ask = request.request?.trim().slice(0, 600);
    const moved = moveJsx(from, to, position, copy, request.spacing, request.free);
    if ("error" in moved || (ask && copy)) {
      if (!copy || !ask) {
        const hint = "locals" in moved && moved.locals && copy ? " Say how to fill that in, and the AI adapts the copy." : "";
        return { ok: false, error: `${(moved as { error: string }).error}${hint}` };
      }
      const jsx = jsxAt(from);
      const brief = `Add a copy of this element ${WHERE[position]} ${to.at === "root" ? "the component's outer element" : "the target element"}, adapted to this component: ${ask}. Variables it uses that don't exist here must become sensible content or existing values. Change nothing else. The element:\n${jsx}`;
      if (to.draft) return revise(to.draft.id, `${brief}\n(The target element is on line ${to.line}.)`);
      const target = request.target as FileEnd;
      const result = await suggestCodeChange(
        root,
        { request: brief, file: to.file, line: to.line, column: target.column, component: target.component },
        config,
        apply,
      );
      if (!result.ok) return { ok: false, error: result.error, checks: result.checks };
      return { ...result, action: "plan", drafts: [], file: to.file };
    }
    if (to.draft) return updateDraft(to.draft, moved.to);
    return checkedPlan(
      [{ file: to.file, after: moved.to }, ...(moved.from !== undefined ? [{ file: from.file, after: moved.from }] : [])],
      to.file,
      to.code,
      [],
      `${copy ? "Copy" : "Move"} the ${named} ${request.free ? "to a free position in" : WHERE[position]} ${near} (${fileName(to.file)}:${to.line})`,
    );
  }

  async function tidy(target: ComposeEnd, problems: string[] = []): Promise<ComposeResponse> {
    const request = `Improve the layout of this component: alignment, consistent spacing (one gap or space-y scale instead of mixed margins), grouping related elements, sensible widths and wrapping on small screens. Change only layout: className values, the order of elements, and wrapper elements. Keep all text, logic, props, handlers, ids and colors.${
      problems.length ? ` Fix these measured problems: ${problems.slice(0, 8).join("; ").slice(0, 800)}.` : ""
    } If the layout is already good, make the smallest useful improvement.`;
    if ("draftId" in target) return revise(target.draftId, request);
    const result = await suggestCodeChange(
      root,
      { request, file: target.file, line: target.line, column: target.column, component: target.component },
      config,
      apply,
    );
    if (!result.ok) return { ok: false, error: result.error, checks: result.checks };
    return { ...result, action: "plan", drafts: [], file: target.file };
  }

  /** A new element at the target: from the spec with no AI, or by the AI when there's a request. */
  async function element(
    spec: ElementSpec,
    target: ComposeEnd,
    position: PlacePosition,
    request?: string,
    targetLabel?: string,
    free?: FreePosition,
  ): Promise<ComposeResponse> {
    if (!isElementSpec(spec)) return { ok: false, error: "Unknown element." };
    const classes = cleanPosition(free?.classes);
    if (!usesTailwind(root)) {
      if (classes) return { ok: false, error: NEEDS_TAILWIND };
      // Our default looks are Tailwind classes, so here it starts with the page's plain styles.
      spec = { ...spec, className: spec.className ?? "" };
    }
    if (classes) spec = { ...spec, className: atPosition(spec.className ?? ELEMENT_TEMPLATES[spec.kind].className, classes) };
    const freely = classes
      ? ` Give it exactly these position classes: ${classes}.${free?.relative ? " Add the class relative to the element that holds it." : ""}`
      : "";
    const named = cleanLabel(targetLabel);
    const label = elementLabel(spec.kind);
    const ask = request?.trim().slice(0, 600);

    if ("draftId" in target) {
      const state = drafts.get(target.draftId);
      if (!state) return { ok: false, error: "That draft is gone." };
      const at = target.line && target.column ? { line: target.line, column: target.column } : ("root" as const);
      if (ask) {
        const where =
          at === "root"
            ? `${WHERE[position]} the component's outer element`
            : `${WHERE[position]} the element on line ${at.line}`;
        return revise(target.draftId, `Add a ${label} ${where}: ${ask}.${freely} Change nothing else.`);
      }
      const placed = placeJsx(
        state.draft.code,
        state.draft.file,
        at,
        at === "root" ? insideOnly(position) : position,
        elementJsx(spec),
        undefined,
        undefined,
        free?.relative,
      );
      if ("error" in placed) return { ok: false, error: placed.error };
      return updateDraft(state.draft, placed.code);
    }

    const at = spot(target, position);
    if ("error" in at) return { ok: false, error: at.error ?? "Can't add it there." };
    const viaParent = "usage" in at.at;
    const where = `${WHERE[position]} ${viaParent ? `<${target.component} />` : target.component ? `this element in ${target.component}` : "this element"}`;
    if (ask) {
      const result = await suggestCodeChange(
        root,
        {
          request: `Add a new ${label} ${where}: ${ask}.${freely} Put it exactly there and change nothing else.`,
          file: at.file,
          line: at.line,
          column: at.column ?? target.column,
          component: viaParent ? undefined : target.component,
        },
        config,
        apply,
      );
      if (!result.ok) return { ok: false, error: result.error, checks: result.checks };
      return { ...result, action: "plan", drafts: [], file: at.file };
    }
    const placed = placeJsx(at.code, at.file, at.at, position, elementJsx(spec), undefined, undefined, free?.relative);
    if ("error" in placed) return { ok: false, error: placed.error };
    const near = viaParent
      ? target.component
      : named
        ? `the ${named}${target.component ? ` in ${target.component}` : ""}`
        : (target.component ?? "the element");
    return checkedPlan(
      [{ file: at.file, after: placed.code }],
      at.file,
      at.code,
      [],
      `Add a ${label} ${classes ? "at a free position in" : WHERE[position]} ${near} (${fileName(at.file)}:${at.line})`,
    );
  }

  async function create(draftId: string): Promise<ComposeResponse> {
    if (!drafts.has(draftId)) return { ok: false, error: "That draft is gone." };
    const files = extraFor(draftId);
    const plan = apply.planFiles(files.map((f) => ({ file: f.file, after: f.code, create: true })));
    if ("error" in plan) return { ok: false, error: plan.error };
    const draft = drafts.get(draftId)!.draft;
    return {
      ok: true,
      action: "plan",
      summary: `Create ${draft.name} (${draft.file}), not used anywhere yet`,
      checks: draft.checks,
      review: draft.review,
      context: draft.context,
      model: draft.model,
      attempts: draft.attempts,
      drafts: [draftId, ...allDescendants(draftId)],
      file: draft.file,
      ...plan,
    };
  }

  async function handle(request: ComposeRequest): Promise<ComposeResponse> {
    try {
      switch (request?.action) {
        case "draft":
          return await newDraft(request.description, request.name, request.near, request.details);
        case "chat": {
          const draft = request.draftId ? (drafts.get(request.draftId)?.draft ?? "gone") : null;
          return await converse(config, pageContext, request, draft);
        }
        case "revise":
          return await revise(request.draftId, request.request);
        case "list":
          await sync();
          return { ok: true, action: "list", drafts: all() };
        case "discard":
          discard(request.draftId);
          return { ok: true, action: "discard" };
        case "status":
          return await setStatus(request.draftId, request.status);
        case "share":
          return await share(request.draftId, request.look === true);
        case "create":
          return await create(request.draftId);
        case "place":
          return await place(request.source, throughDraft(request.target, request.position), request.position, request.free);
        case "replace":
          return await replace(request.source, throughDraft(request.target, "replace"));
        case "move":
          return await move({
            ...request,
            source: throughDraft(request.source, "replace"),
            target: throughDraft(request.target, request.position),
          });
        case "tidy":
          return await tidy(request.target, request.problems);
        case "blank":
          return await blank(request.name, request.near);
        case "element":
          return await element(
            request.element,
            throughDraft(request.target, request.position),
            request.position,
            request.request,
            request.label,
            request.free,
          );
        case "wire":
          return await wire(
            request.source,
            request.target,
            request.behaviour === "dialog" ? "dialog" : "toggle",
            request.request,
          );
        default:
          return { ok: false, error: "Unknown action." };
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** For the code editor: a draft as it is on disk now. */
  async function codeOf(draftId: string): Promise<Draft | null> {
    await sync();
    return drafts.get(draftId)?.draft ?? null;
  }
  const checkCode = async (draftId: string, code: string) => {
    const draft = drafts.get(draftId)?.draft;
    return draft ? checkDraft(draft, code) : [];
  };
  /** Code written by hand. The checks were shown already; only what the canvas can't render is refused. */
  async function setCode(draftId: string, code: string, checks: CodeCheck[]): Promise<string | null> {
    const draft = drafts.get(draftId)?.draft;
    if (!draft) return "That draft is gone.";
    if (exportKind(code, draft.file, draft.name) !== "default")
      return `Keep \`export default function ${draft.name}\`, so the canvas can show the draft.`;
    draft.code = code;
    draft.checks = checks;
    // Drafts it renders now, which are written with it.
    draft.children = all()
      .filter((d) => d !== draft && code.includes(`"${importPath(draft.file, d.file)}"`))
      .map((d) => d.id);
    await finish(draft);
    return null;
  }

  return { handle, drafts: all, codeOf, checkCode, setCode, spotIn, removeDraft };
}

/** A name the overlay sent for an element, safe to show in a summary. */
const cleanLabel = (label?: string) => label?.replace(/[^\p{L}\p{N}\s“”"'.,:!?&()/-]/gu, "").slice(0, 60);

const insideOnly = (position: PlacePosition): PlacePosition =>
  position === "inside-start" || position === "before" ? "inside-start" : "inside-end";

/** The folder previews live in. */
export const draftDir = (root: string) => path.join(root, DRAFT_DIR);
