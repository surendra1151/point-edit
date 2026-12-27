import fs from "node:fs";
import path from "node:path";
import type { CodeChangeRequest, CodeChangeResponse, CodeCheck, CodeReview, CodeWriteResponse } from "@point-edit/core";
import { resolveProjectFile, type createApplyService } from "./apply.js";
import { failed, parseCode, runChecks } from "./code/checks.js";
import { gatherCodeContext } from "./code/context.js";
import { applyEdits, MAX_EDITS } from "./code/edits.js";
import { createGuide, UI_RULES } from "./code/guide.js";
import { OPTION_RULES, optionCheck, optionsText, readOptionChange, tagAt, wantedText } from "./code/options.js";
import { reviewChange } from "./code/review.js";
import { importsIn, reuseCheck, reuseFindings, reuseRequest } from "./code/reuse.js";
import { pagesText, requestHint, usedText, wayFindings } from "./compose/data.js";
import { changeKnowledge, styleKnowledge } from "./compose/knowledge.js";
import { unifiedDiff } from "./diff.js";
import { advance, chat, resolveProvider, resolveReviewer, type ChatMessage, type ProviderConfig, type ResponseSchema } from "./handler.js";

/**
 * Changes styling can't make (a dropdown, a modal, a new field), made in the
 * source with guard rails:
 *
 * 1. Context: the project's rules and skills, repo facts, a matching pattern
 *    and an example of it from this codebase.
 * 2. Targeted edits: exact search/replace snippets, so nothing else in the
 *    file can change.
 * 3. Strict checks: parse, the project's TypeScript and ESLint, React rules,
 *    safety and accessibility. Only problems the change adds count.
 * 4. Repair: failures go back to the AI, up to three more tries.
 * 5. Review: an independent AI pass over the diff; its errors also go back.
 * 6. Only then a plan: the overlay shows the diff and checklist, and the file
 *    is written on confirm, compiled, and undone automatically if it fails.
 */

export const CODE_SYSTEM_PROMPT = `You are Point-and-Edit, a meticulous senior React engineer changing one source file of a running app.
You receive context about the project, the file, where the selected element is, and the user's request.

Rules:
1. Change only what the request needs, at the selected element. Never rename, reformat or reorder unrelated code.
2. Follow the project context exactly: its rules and skills, its styling approach (Tailwind utilities if it uses them), its naming, its TypeScript types.
3. Import only React and packages listed as installed. Never add dependencies, network calls, raw HTML, or navigation.
4. Follow the rules of React: hooks only at the top level of components, effects clean up what they add, keys on list items, no state updates during render.
5. Interactive UI must be accessible: real <button type="button"> elements, correct ARIA, keyboard support (Escape closes popups), focus that makes sense.
6. TypeScript must type-check under strict mode: type state, refs (useRef<HTMLDivElement>(null)) and event handlers.

Answer with a JSON object only:
{"summary": "<one short line for the user>", "edits": [{"search": "<exact text copied from the file>", "replace": "<new text>"}]}
- "search" must be copied exactly from the original file, including indentation, and appear only once in it. Use enough lines to be unique.
- Edits apply in order to the original file and must not overlap. Add imports with an edit on the existing import lines (or the first line).
- At most ${MAX_EDITS} edits.`;

const MAX_FILE_CHARS = 40_000;
const MAX_TOKENS = 12_000;
/** The first try plus up to three repairs. */
const MAX_ATTEMPTS = 4;

type Answer = { summary: string; edits: unknown };

const editSchema: ResponseSchema = {
  name: "code_change",
  schema: {
    type: "object", additionalProperties: false, required: ["summary", "edits"],
    properties: {
      summary: { type: "string" },
      edits: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["search", "replace"],
          properties: { search: { type: "string" }, replace: { type: "string" } },
        },
      },
    },
  },
};

function readAnswer(content: string): Answer | string {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return "Your answer was not valid JSON.";
  }
  const v = value as Partial<Answer>;
  if (!Array.isArray(v?.edits)) return 'Your answer has no "edits" array.';
  return {
    summary: typeof v.summary === "string" && v.summary.trim() ? v.summary.trim().slice(0, 200) : "Code change",
    edits: v.edits,
  };
}

/** Null when the code parses; otherwise the parser's message. */
export function checkSyntax(code: string, file: string): string | null {
  try {
    parseCode(code, file);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

const describeFailures = (checks: CodeCheck[]) =>
  failed(checks)
    .map((c) => `${c.label}:\n${c.problems.map((p) => `- ${p}`).join("\n")}`)
    .join("\n");

export async function suggestCodeChange(
  root: string,
  request: CodeChangeRequest,
  config: ProviderConfig,
  apply: ReturnType<typeof createApplyService>,
  /** New files written together with this change (a drafted component it renders), shown to the AI and the checks. */
  extra: { file: string; code: string }[] = [],
): Promise<CodeChangeResponse> {
  const options = readOptionChange(request?.options);
  if (request?.options && !options) return { ok: false, error: "That style change can't be read." };
  if (options) request = { ...request, request: wantedText(options), note: undefined };
  if (typeof request?.request !== "string" || !request.request.trim()) return { ok: false, error: "The request is empty." };
  if (typeof request.file !== "string") return { ok: false, error: "No source file for this element." };
  const provider = resolveProvider(config, 90_000);
  if (!provider) return { ok: false, error: "Code changes need an API key. Add one to .env.local and restart the dev server." };
  const absolute = resolveProjectFile(root, request.file);
  if (!absolute) return { ok: false, error: `${request.file} isn't a JSX file inside this project.` };
  const before = fs.readFileSync(absolute, "utf8");
  if (before.length > MAX_FILE_CHARS)
    return { ok: false, error: `${request.file} is too long to change safely here. Use /agent instead.` };

  if (checkSyntax(before, request.file))
    return { ok: false, error: "Fix the existing syntax errors before asking for a code change." };
  if (options && !tagAt(before, request, options.tag))
    return { ok: false, error: `<${options.tag}> isn't on line ${request.line} of ${request.file} any more. Reload the page and make the change again.` };
  // A style change needs the component's options and the theme, not what else could be built with.
  const about = options && optionsText(root, absolute, before, request, options);
  const known = options ? { catalog: [], rule: OPTION_RULES, text: styleKnowledge(root, request) } : changeKnowledge(root, [request], request.request);
  const context = gatherCodeContext(root, absolute, request.request, false, () => known.catalog);
  const patterns = await createGuide(root)({ file: request.file, code: before });
  const lineText = before.split("\n")[request.line - 1]?.trim() ?? "";
  const messages: ChatMessage[] = [
    { role: "system", content: [CODE_SYSTEM_PROMPT, UI_RULES, known.rule].filter(Boolean).join("\n") },
    {
      role: "user",
      content: [
        context.text,
        "Project data: " + patterns.text,
        known.text,
        about,
        ...extra.map((x) => `New file ${x.file}, created with this change (don't edit it; import it as written):\n${x.code}`),
        `File: ${request.file}`,
        `Selected element: line ${request.line}, column ${request.column}${request.component ? ` in ${request.component}` : ""}: ${lineText}`,
        request.note ? `Why styling alone can't do it: ${request.note}` : "",
        `Original file:\n${before}`,
        `Request: ${request.request.slice(0, options ? 6000 : 500)}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    },
  ];

  let lastChecks: CodeCheck[] | undefined;
  /** Passed everything, and only does something its own way that the project has a way for. Good enough if the next tries aren't better. */
  let accepted: (() => CodeChangeResponse) | undefined;
  let asked = false;
  let lastProblem = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const reply = await chat(provider, messages, editSchema, MAX_TOKENS);
    if (!reply.ok) return accepted?.() ?? { ok: false, error: reply.error, checks: lastChecks, attempts: attempt };
    messages.push({ role: "assistant", content: reply.content });
    const retry = (problem: string) => {
      advance(provider);
      lastProblem = problem;
      messages.push({
        role: "user",
        content: `That change can't be accepted yet:\n${problem}\n\nFix every problem. Return the complete corrected JSON (all edits, applied to the original file).`,
      });
    };

    const answer = readAnswer(reply.content);
    if (typeof answer === "string") {
      retry(answer);
      continue;
    }
    const edited = applyEdits(before, answer.edits);
    if (!edited.ok) {
      retry(edited.error);
      continue;
    }
    const after = before.endsWith("\n") && !edited.code.endsWith("\n") ? `${edited.code}\n` : edited.code;
    if (after === before) {
      retry("The edits change nothing.");
      continue;
    }

    // First, and alone: what's outside the tag isn't worth checking when it may not change at all.
    const only = options && optionCheck(before, after, request, options.tag);
    if (only?.status === "fail") {
      lastChecks = [only];
      retry(describeFailures([only]));
      continue;
    }
    const checks: CodeCheck[] = await runChecks({
      root,
      file: request.file,
      absolute,
      before,
      after,
      packages: context.packages,
      extraFiles: new Map(extra.map((x) => [path.resolve(root, x.file), x.code])),
    });
    if (only) checks.unshift(only);
    checks.push(patterns.check(request.file, after, before));
    const change = { file: request.file, before, after, request: request.request };
    const elements = options ? null : reuseFindings(root, change, importsIn(known.catalog));
    const ways = options ? [] : wayFindings(root, change);
    const plain = elements || ways.length ? [...(elements ?? []), ...ways] : null;
    if (plain) checks.push(reuseCheck(plain));
    /** With anything else that has to change, so it doesn't take a try of its own. */
    const also = () => {
      if (!plain?.length || asked) return "";
      asked = true;
      return `\n${reuseRequest(plain)}`;
    };
    lastChecks = checks;
    if (failed(checks).length) {
      if (options) {
        retry(describeFailures(checks));
        continue;
      }
      const loads = checks.some((c) => c.id === "safety" && c.problems.some((p) => p.includes("network call")));
      const mistyped = checks.some((c) => c.id === "types" && c.status === "fail");
      const hint = loads ? requestHint(root, request.file, request.request) : mistyped ? usedText(root, request.file, after, request.request) : "";
      retry([describeFailures(checks), hint].filter(Boolean).join("\n") + also());
      continue;
    }

    const diff = unifiedDiff(request.file, before, after, 4).diff;
    const found: CodeReview = await reviewChange((config.reviewer && resolveReviewer(config, 90_000)) || provider, {
      request: request.request,
      file: request.file,
      diff,
      // What the change was written from, or the reviewer takes the project's own hooks and pages for made up.
      rules: options ? [OPTION_RULES, about, patterns.text].filter(Boolean).join("\n") : [patterns.text, usedText(root, request.file, after, request.request), pagesText(root, request.request), context.text].filter(Boolean).join("\n"),
      // Skipped without TypeScript or its types. Then the reviewer is all there is.
      typed: checks.some((c) => c.id === "types" && c.status === "pass"),
    });
    // How a component comes out is measured on the page afterwards. Guessing it from the diff, the reviewer turned
    // down right answers, and then their corrections. For these it advises.
    const review: CodeReview = options ? { ...found, issues: found.issues.map((i) => ({ ...i, severity: "warning" as const })) } : found;
    if (review.verdict === "unavailable" && !options)
      return accepted?.() ?? { ok: false as const, error: review.issues[0]?.message ?? "Review unavailable. No change was planned.", checks, attempts: attempt };
    const blocking = review.issues.filter((i) => i.severity === "error");
    if (blocking.length && attempt < MAX_ATTEMPTS) {
      retry(`A reviewer found:\n${blocking.map((i) => `- ${i.message}`).join("\n")}${also()}`);
      continue;
    }
    if (blocking.length) {
      return accepted?.() ?? {
        ok: false,
        error: `The AI reviewer still found problems, so nothing was changed: ${blocking[0].message}`,
        checks,
        attempts: attempt,
      };
    }

    const finish = (): CodeChangeResponse => {
      const plan = extra.length
        ? apply.planFiles([...extra.map((x) => ({ file: x.file, after: x.code, create: true })), { file: request.file, after, expected: before }])
        : apply.planRewrite(request.file, after, before);
      if ("error" in plan) return { ok: false, error: plan.error, checks, attempts: attempt };
      return {
        ok: true,
        summary: answer.summary,
        model: provider.model,
        checks,
        review,
        context: context.used,
        attempts: attempt,
        ...plan,
      };
    };
    const reuse = attempt < MAX_ATTEMPTS && also();
    if (!reuse) return finish();
    accepted = finish;
    retry(reuse.trim());
  }
  if (accepted) return accepted();
  const first = lastProblem.split("\n").find((l) => l.trim().startsWith("-")) ?? lastProblem.split("\n")[0];
  return {
    ok: false,
    error: `After ${MAX_ATTEMPTS} tries the change still didn't pass the checks, so nothing was changed. ${first.replace(/^-\s*/, "")}`,
    checks: lastChecks,
    attempts: MAX_ATTEMPTS,
  };
}

/**
 * Write a reviewed plan, then compile the file through the dev server. If it
 * doesn't compile, the write is undone before anyone sees a broken page.
 */
export async function writeCodeChange(
  apply: ReturnType<typeof createApplyService>,
  planId: string,
  compile?: (file: string) => Promise<void>,
): Promise<CodeWriteResponse> {
  const written = apply.write(planId);
  if ("error" in written) return { ok: false, error: written.error };
  for (const file of written.files) {
    try {
      await compile?.(file);
    } catch (err) {
      const undone = apply.undo(written.applyId);
      const message = (err instanceof Error ? err.message : String(err)).split("\n")[0];
      if ("error" in undone)
        return { ok: false, applyId: written.applyId, error: `${file} didn't compile (${message}), and the change is still in your code. ${undone.error}` };
      return { ok: false, undone: true, error: `${file} didn't compile, so the change was undone: ${message}` };
    }
  }
  return { ok: true, action: "write", ...written };
}
