import fs from "node:fs";
import { parse } from "@babel/parser";
import type { CodeChangeRequest, CodeChangeResponse } from "@point-edit/core";
import { resolveProjectFile, type createApplyService } from "./apply.js";
import { chat, resolveProvider, type ChatMessage, type ProviderConfig } from "./handler.js";

/**
 * Changes that styling can't make (a dropdown, a modal, a new field): the AI
 * rewrites the selected element's source file. The result must parse as
 * JSX/TSX, and it only becomes a plan: the overlay shows the diff, and the
 * file is written only when the user confirms (with undo afterwards).
 */

export const CODE_SYSTEM_PROMPT = `You are Point-and-Edit, a careful React engineer changing one source file of a running app.
You receive the file, where the selected element is (line and column of its opening tag) and the user's request.

Rules:
1. Return the whole new file. Keep everything unrelated exactly as it is: imports, other components, formatting, comments.
2. Make the smallest change that fulfils the request, at the selected element. Follow the file's conventions: Tailwind classes if it uses them, its naming, its TypeScript types.
3. Use only React and what the file already imports. Never add packages.
4. Interactive UI must be accessible: <button type="button">, aria-expanded and aria-haspopup on menu triggers, role="menu"/"menuitem" for menus, close on Escape and on a click outside.
5. The result must be valid code that compiles.

Answer with a JSON object only: {"summary": "<one short line for the user, e.g. 'New project is now a dropdown with three options'>", "code": "<the entire new file>"}`;

const MAX_FILE_CHARS = 40_000;
const MAX_TOKENS = 16_000;

type Answer = { summary: string; code: string };

function readAnswer(content: string): Answer | string {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return "The model did not return valid JSON.";
  }
  const v = value as Partial<Answer>;
  if (typeof v?.code !== "string" || !v.code.trim()) return 'The answer has no "code".';
  return {
    summary: typeof v.summary === "string" && v.summary.trim() ? v.summary.trim().slice(0, 200) : "Code change",
    code: v.code,
  };
}

/** Null when the code parses; otherwise the parser's message. */
export function checkSyntax(code: string, file: string): string | null {
  try {
    parse(code, { sourceType: "module", plugins: file.endsWith(".tsx") ? ["jsx", "typescript"] : ["jsx"] });
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

export async function suggestCodeChange(
  root: string,
  request: CodeChangeRequest,
  config: ProviderConfig,
  apply: ReturnType<typeof createApplyService>,
): Promise<CodeChangeResponse> {
  if (typeof request?.request !== "string" || !request.request.trim()) return { ok: false, error: "The request is empty." };
  if (typeof request.file !== "string") return { ok: false, error: "No source file for this element." };
  const provider = resolveProvider(config, 90_000);
  if (!provider) return { ok: false, error: "Code changes need an API key. Add one to .env.local and restart the dev server." };
  const absolute = resolveProjectFile(root, request.file);
  if (!absolute) return { ok: false, error: `${request.file} isn't a JSX file inside this project.` };
  const before = fs.readFileSync(absolute, "utf8");
  if (before.length > MAX_FILE_CHARS)
    return { ok: false, error: `${request.file} is too long to rewrite safely. Use /agent instead.` };

  const where = `line ${request.line}, column ${request.column}${request.component ? `, in ${request.component}` : ""}`;
  const messages: ChatMessage[] = [
    { role: "system", content: CODE_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        `File: ${request.file}`,
        `Selected element: ${where}`,
        request.note ? `Why styling alone can't do it: ${request.note}` : "",
        `\n${before}`,
        `\nRequest: ${request.request.slice(0, 500)}`,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];

  let reply = await chat(provider, messages, false, MAX_TOKENS);
  if (!reply.ok) return { ok: false, error: reply.error };
  let answer = readAnswer(reply.content);
  let problem = typeof answer === "string" ? answer : checkSyntax(answer.code, request.file);
  if (problem) {
    // One repair attempt with the parser's (or JSON) error.
    reply = await chat(
      provider,
      [
        ...messages,
        { role: "assistant", content: reply.content },
        { role: "user", content: `That doesn't work: ${problem} Return the corrected JSON object only.` },
      ],
      false,
      MAX_TOKENS,
    );
    if (!reply.ok) return { ok: false, error: reply.error };
    answer = readAnswer(reply.content);
    problem = typeof answer === "string" ? answer : checkSyntax(answer.code, request.file);
    if (problem || typeof answer === "string")
      return { ok: false, error: `The AI's code didn't compile, so nothing was changed. (${problem})` };
  }
  if (typeof answer === "string") return { ok: false, error: answer };
  const code = before.endsWith("\n") && !answer.code.endsWith("\n") ? `${answer.code}\n` : answer.code;
  const plan = apply.planRewrite(request.file, code);
  if ("error" in plan) return { ok: false, error: plan.error };
  return { ok: true, summary: answer.summary, model: provider.model, ...plan };
}
