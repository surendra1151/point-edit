import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  CodeCheck,
  CodeReview,
  ComposeEnd,
  ComposeRequest,
  ComposeResponse,
  Draft,
  ElementSpec,
  PlacePosition,
} from "@point-edit/core";
import { resolveProjectFile, type createApplyService } from "../apply.js";
import { failed, runChecks } from "../code/checks.js";
import { gatherCodeContext } from "../code/context.js";
import { reviewChange } from "../code/review.js";
import { suggestCodeChange } from "../codeChange.js";
import { unifiedDiff } from "../diff.js";
import { chat, resolveProvider, type ChatMessage, type ProviderConfig } from "../handler.js";
import { compileUtilities } from "../tailwind.js";
import { blankComponent, elementJsx, elementLabel, isElementSpec } from "./elements.js";
import { exportKind, importLine, importPath, placeJsx } from "./place.js";

/**
 * Compose: the AI drafts a new component from a description. The draft is
 * checked like any code change (types, React rules, safety, accessibility,
 * an AI review), then served from a git-ignored preview file so the canvas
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
const DRAFT_DIR = path.join(".point-edit", "drafts");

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
      if (fs.statSync(full).isDirectory()) visit(full);
      else if (/\.[jt]sx$/.test(name)) {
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
  const dir = path.join(root, DRAFT_DIR);
  // Previews from an earlier dev server session are stale.
  fs.rmSync(dir, { recursive: true, force: true });

  const previewFile = (id: string) => path.join(dir, `${id}${path.extname(drafts.get(id)?.draft.file ?? ".tsx") || ".tsx"}`);
  const futureFiles = (except?: string) =>
    new Map(
      [...drafts.values()].filter((s) => s.draft.id !== except).map((s) => [s.draft.file.replace(/\.[jt]sx?$/, ""), s.draft.id]),
    );

  /** Write the preview file: relative imports point at other drafts' previews or the project's real files. */
  function writePreview(draft: Draft) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, ".gitignore"), "*\n");
    const others = futureFiles(draft.id);
    const code = draft.code.replace(
      /(from\s+|import\s*\(\s*)(["'])(\.{1,2}\/[^"']+)\2/g,
      (_m, lead: string, q: string, spec: string) => {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(draft.file), spec)).replace(/\.[jt]sx?$/, "");
        const draftId = others.get(target);
        const ext = draftId ? path.extname(drafts.get(draftId)!.draft.file) : "";
        return `${lead}${q}${draftId ? `/${DRAFT_DIR.split(path.sep).join("/")}/${draftId}${ext}` : `/${target}`}${q}`;
      },
    );
    fs.writeFileSync(previewFile(draft.id), code);
  }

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

  async function finish(draft: Draft): Promise<Draft> {
    draft.css = await compileUtilities(classCandidates(draft.code), root).catch(() => null);
    writePreview(draft);
    // Drafts that render this one refresh their imports too.
    for (const s of drafts.values()) if (s.draft.children.includes(draft.id)) writePreview(s.draft);
    return draft;
  }

  async function newDraft(description: string, name?: string, near?: string): Promise<ComposeResponse> {
    if (!description?.trim()) return { ok: false, error: "Describe the component first." };
    if (name && !NAME.test(name)) return { ok: false, error: "The name must be PascalCase, like PricingCard." };
    const nearFile = near && resolveProjectFile(root, near) && fs.existsSync(path.resolve(root, near)) ? near : null;
    const folder = nearFile
      ? path.posix.dirname(nearFile)
      : fs.existsSync(path.join(root, "src", "components"))
        ? "src/components"
        : "src";
    const ext = nearFile?.endsWith(".jsx") ? ".jsx" : ".tsx";
    const fileFor = (n: string) => `${folder}/${n}${ext}`;
    const sample = fileFor(name ?? "NewComponent");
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
          `The file will be ${folder}/<Name>${ext}.`,
          name ? `Name it ${name}.` : "",
          `Describe it: ${description.slice(0, 1000)}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ];
    const result = await generate(messages, description, name ?? null, fileFor);
    if (!result.ok) return { ok: false, error: result.error, checks: result.checks };
    const id = randomUUID().slice(0, 8);
    const draft: Draft = {
      id,
      name: result.name,
      file: result.file,
      description,
      summary: result.summary,
      code: result.code,
      previewUrl: `/${DRAFT_DIR.split(path.sep).join("/")}/${id}${ext}`,
      css: null,
      checks: result.checks,
      review: result.review,
      model: result.model,
      attempts: result.attempts,
      context: [...result.used, ...(reusable.length ? ["project components"] : []), ...(nearFile ? [`style: ${nearFile}`] : [])],
      children: [],
    };
    drafts.set(id, { draft, messages });
    return { ok: true, action: "draft", draft: await finish(draft) };
  }

  async function revise(draftId: string, request: string): Promise<ComposeResponse> {
    const state = drafts.get(draftId);
    if (!state) return { ok: false, error: "That draft is gone (the dev server may have restarted)." };
    if (!request?.trim()) return { ok: false, error: "Say what to change." };
    // Revisions start from the current code (it may include placed children), not the whole history.
    const messages: ChatMessage[] = [
      ...state.messages.slice(0, 2),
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

  function discard(draftId: string) {
    const state = drafts.get(draftId);
    if (!state) return;
    fs.rmSync(previewFile(draftId), { force: true });
    drafts.delete(draftId);
    for (const s of drafts.values()) s.draft.children = s.draft.children.filter((c) => c !== draftId);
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
    const absolute = path.resolve(root, mainFile);
    const extraFiles = new Map(entries.filter((e) => e.create).map((e) => [path.resolve(root, e.file), e.after]));
    const after = entries.find((e) => e.file === mainFile)!.after;
    const context = gatherCodeContext(root, absolute, summary);
    const checks: CodeCheck[] = await runChecks({
      root,
      file: mainFile,
      absolute,
      before,
      after,
      packages: context.packages,
      extraFiles,
    });
    if (failed(checks).length) {
      return { ok: false, error: `That link wouldn't pass the checks: ${failed(checks)[0].problems[0]}`, checks };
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

  async function place(
    source: ComposeEnd,
    target: ComposeEnd,
    position: Parameters<typeof placeJsx>[3],
  ): Promise<ComposeResponse> {
    const src = sourceOf(source);
    if ("error" in src) return { ok: false, error: src.error ?? "Can't link that." };

    // Into another draft: the draft changes, your files don't.
    if ("draftId" in target) {
      const parent = drafts.get(target.draftId);
      if (!parent) return { ok: false, error: "That draft is gone." };
      if (src.draftId === target.draftId || (src.draftId && allDescendants(src.draftId).includes(target.draftId))) {
        return { ok: false, error: "A draft can't be placed inside itself." };
      }
      const pos = position === "inside-start" ? "inside-start" : "inside-end";
      const imp = importLine(src.name, src.kind, importPath(parent.draft.file, src.file));
      const placed = placeJsx(parent.draft.code, parent.draft.file, "root", pos, `<${src.name} />`, src.name, imp);
      if ("error" in placed) return { ok: false, error: placed.error };
      parent.draft.code = placed.code;
      if (src.draftId && !parent.draft.children.includes(src.draftId)) parent.draft.children.push(src.draftId);
      parent.draft.summary = `${parent.draft.summary} · renders ${src.name}`;
      return { ok: true, action: "draft-updated", draft: await finish(parent.draft) };
    }

    const absolute = resolveProjectFile(root, target.file);
    if (!absolute) return { ok: false, error: `${target.file} isn't a JSX file inside this project.` };
    const before = fs.readFileSync(absolute, "utf8");
    const imp = importLine(src.name, src.kind, importPath(target.file, src.file));
    const placed = placeJsx(
      before,
      target.file,
      { line: target.line, column: target.column },
      position,
      `<${src.name} />`,
      src.name,
      imp,
    );
    if ("error" in placed) return { ok: false, error: placed.error };
    const draftIds = src.draftId ? [src.draftId, ...allDescendants(src.draftId)] : [];
    const created = src.draftId ? extraFor(src.draftId).map((x) => ({ ...x, after: x.code, create: true })) : [];
    const where = { before: "before", after: "after", "inside-start": "at the start of", "inside-end": "at the end of" }[
      position
    ];
    return checkedPlan(
      [...created, { file: target.file, after: placed.code }],
      target.file,
      before,
      draftIds,
      `Render ${src.name} ${where} ${target.component ?? "the element"} (${target.file.split("/").pop()}:${target.line})`,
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
    return { folder, ext: nearFile?.endsWith(".jsx") ? ".jsx" : ".tsx" };
  }

  async function blank(name: string, near?: string): Promise<ComposeResponse> {
    if (!NAME.test(name ?? "")) return { ok: false, error: "Name it in PascalCase, like PricingCard." };
    const { folder, ext } = folderFor(near);
    const file = `${folder}/${name}${ext}`;
    const taken =
      fs.existsSync(path.resolve(root, file)) || [...drafts.values()].some((s) => s.draft.name === name || s.draft.file === file);
    if (taken) return { ok: false, error: `${name} already exists. Pick another name.` };
    const code = blankComponent(name);
    const checks = await runChecks({
      root,
      file,
      absolute: path.resolve(root, file),
      before: "",
      after: code,
      packages: new Set<string>(),
    });
    const id = randomUUID().slice(0, 8);
    const description = `${name}: a component built by hand from elements.`;
    const draft: Draft = {
      id,
      name,
      file,
      description,
      summary: "Blank. Drag elements into it.",
      code,
      previewUrl: `/${DRAFT_DIR.split(path.sep).join("/")}/${id}${ext}`,
      css: null,
      checks,
      review: { verdict: "unavailable", issues: [] },
      model: "none",
      attempts: 1,
      context: ["blank, no AI"],
      children: [],
    };
    // Revising a blank draft later starts from its code, like any draft.
    drafts.set(id, {
      draft,
      messages: [
        { role: "system", content: DRAFT_SYSTEM_PROMPT },
        { role: "user", content: `The file will be ${file}. Name it ${name}. ${description}` },
      ],
    });
    return { ok: true, action: "blank", draft: await finish(draft) };
  }

  const WHERE: Record<PlacePosition, string> = {
    before: "right before",
    after: "right after",
    "inside-start": "at the start of",
    "inside-end": "at the end of",
  };

  /** A new element at the target: from the spec with no AI, or by the AI when there's a request. */
  async function element(
    spec: ElementSpec,
    target: ComposeEnd,
    position: PlacePosition,
    request?: string,
    targetLabel?: string,
  ): Promise<ComposeResponse> {
    if (!isElementSpec(spec)) return { ok: false, error: "Unknown element." };
    const named = targetLabel?.replace(/[^\p{L}\p{N}\s“”"'.,:!?&()/-]/gu, "").slice(0, 60);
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
        return revise(target.draftId, `Add a ${label} ${where}: ${ask}. Change nothing else.`);
      }
      const placed = placeJsx(
        state.draft.code,
        state.draft.file,
        at,
        at === "root" ? insideOnly(position) : position,
        elementJsx(spec),
      );
      if ("error" in placed) return { ok: false, error: placed.error };
      const checks = await runChecks({
        root,
        file: state.draft.file,
        absolute: path.resolve(root, state.draft.file),
        before: state.draft.code,
        after: placed.code,
        packages: new Set<string>(),
      });
      if (failed(checks).length)
        return { ok: false, error: `That wouldn't pass the checks: ${failed(checks)[0].problems[0]}`, checks };
      state.draft.code = placed.code;
      state.draft.checks = checks;
      return { ok: true, action: "draft-updated", draft: await finish(state.draft) };
    }

    const absolute = resolveProjectFile(root, target.file);
    if (!absolute) return { ok: false, error: `${target.file} isn't a JSX file inside this project.` };
    const where = `${WHERE[position]} ${target.component ? `this element in ${target.component}` : "this element"}`;
    if (ask) {
      const result = await suggestCodeChange(
        root,
        {
          request: `Add a new ${label} ${where}: ${ask}. Put it exactly there and change nothing else.`,
          file: target.file,
          line: target.line,
          column: target.column,
          component: target.component,
        },
        config,
        apply,
      );
      if (!result.ok) return { ok: false, error: result.error, checks: result.checks };
      return { ...result, action: "plan", drafts: [], file: target.file };
    }
    const before = fs.readFileSync(absolute, "utf8");
    const placed = placeJsx(before, target.file, { line: target.line, column: target.column }, position, elementJsx(spec));
    if ("error" in placed) return { ok: false, error: placed.error };
    return checkedPlan(
      [{ file: target.file, after: placed.code }],
      target.file,
      before,
      [],
      `Add a ${label} ${WHERE[position]} ${named ? `the ${named}${target.component ? ` in ${target.component}` : ""}` : (target.component ?? "the element")} (${target.file.split("/").pop()}:${target.line})`,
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
          return await newDraft(request.description, request.name, request.near);
        case "revise":
          return await revise(request.draftId, request.request);
        case "list":
          return { ok: true, action: "list", drafts: [...drafts.values()].map((s) => s.draft) };
        case "discard":
          discard(request.draftId);
          return { ok: true, action: "discard" };
        case "create":
          return await create(request.draftId);
        case "place":
          return await place(request.source, request.target, request.position);
        case "blank":
          return await blank(request.name, request.near);
        case "element":
          return await element(request.element, request.target, request.position, request.request, request.label);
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

  return { handle, drafts: () => [...drafts.values()].map((s) => s.draft) };
}

const insideOnly = (position: PlacePosition): PlacePosition =>
  position === "inside-start" || position === "before" ? "inside-start" : "inside-end";

/** The folder previews live in. */
export const draftDir = (root: string) => path.join(root, DRAFT_DIR);
