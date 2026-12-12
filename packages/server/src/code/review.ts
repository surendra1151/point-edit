import type { CodeReview } from "@point-edit/core";
import { chat, type ResolvedProvider } from "../handler.js";

/**
 * A second, independent AI pass: it reads only the request, the project's
 * rules and the diff, and says whether the change does what was asked
 * without breaking anything. Errors send the change back for another try.
 */

export const REVIEW_SYSTEM_PROMPT = `You are a strict senior React reviewer. You review one AI-written code change before a developer sees it.
Check, in order:
1. Does it do exactly what the request asks, at the selected element, and nothing else?
2. Could it break anything: runtime errors, wrong state handling, listeners or timers never cleaned up, stale closures, lost props, changed behaviour of other elements?
3. Does it follow the project's rules and existing style (styling approach, naming, TypeScript types)?
4. Is it accessible (keyboard, focus, ARIA) and safe (no raw HTML, no network calls, no new packages)?
Only report real problems you can point to in the diff. "error" means it must be fixed before merging; "warning" is worth knowing but acceptable.
Answer with a JSON object only: {"verdict": "approve" | "revise", "issues": [{"severity": "error" | "warning", "message": "<one sentence>"}]}`;

export async function reviewChange(
  provider: ResolvedProvider,
  input: { request: string; file: string; diff: string; rules: string },
): Promise<CodeReview> {
  const reply = await chat(
    provider,
    [
      { role: "system", content: REVIEW_SYSTEM_PROMPT },
      {
        role: "user",
        content: `Request: ${input.request}\nFile: ${input.file}\n\nProject context:\n${input.rules.slice(0, 6000)}\n\nDiff:\n${input.diff}`,
      },
    ],
    false,
    2000,
  );
  if (!reply.ok)
    return { verdict: "unavailable", issues: [{ severity: "warning", message: `The AI review couldn't run: ${reply.error}` }] };
  try {
    const value = JSON.parse(reply.content) as Partial<CodeReview>;
    const issues = (Array.isArray(value.issues) ? value.issues : [])
      .filter((i) => i && typeof i.message === "string" && i.message.trim())
      .slice(0, 8)
      .map((i) => ({
        severity: i.severity === "error" ? ("error" as const) : ("warning" as const),
        message: i.message.trim().slice(0, 300),
      }));
    const verdict = value.verdict === "revise" || issues.some((i) => i.severity === "error") ? "revise" : "approve";
    return { verdict, issues };
  } catch {
    return {
      verdict: "unavailable",
      issues: [{ severity: "warning", message: "The AI review didn't answer in the expected format." }],
    };
  }
}
