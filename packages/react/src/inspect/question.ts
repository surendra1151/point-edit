import type { CheckId, Finding } from "./diagnose";

// Keep the existing severity order within each topic. Don't attribute a
// specific symptom to an unrelated warning or infer history from live CSS.
const topics: [RegExp, CheckId[]][] = [
  [/contrast|legib|readab/i, ["contrast"]],
  [/overflow|truncat|clip|ellipsis|cut off/i, ["truncate", "clipping"]],
  [/z-index|stack|behind|cover|overlap/i, ["stacking"]],
  [/overrid|specificity|cascade|conflict/i, ["overridden", "conflicts"]],
  [/class|utility|tailwind/i, ["missing", "conflicts", "inactive", "overridden"]],
];

export function answerFinding(question: string, issues: Finding[]) {
  if (/\b(commit|yesterday|previously|used to|changed|last edit|after my edit)\b/i.test(question)) return undefined;
  const checks = topics.find(([pattern]) => pattern.test(question))?.[1];
  return issues.find((issue) => issue.severity !== "info" && (!checks || checks.includes(issue.check)));
}
