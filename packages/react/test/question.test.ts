import { expect, it } from "vitest";
import { answerFinding } from "../src/inspect/question";
import type { Finding } from "../src/inspect/diagnose";

const problems: Finding[] = [
  { check: "contrast", title: "Contrast", severity: "problem", detail: "" },
  { check: "truncate", title: "Flex", severity: "warning", detail: "" },
];

it("uses the question to select the relevant CSS finding", () => {
  expect(answerFinding("Why is this overflowing?", problems)).toBe(problems[1]);
  expect(answerFinding("What's wrong?", problems)).toBe(problems[0]);
  expect(answerFinding("Why is this covered?", problems)).toBeUndefined();
  expect(answerFinding("Why was this changed yesterday?", problems)).toBeUndefined();
});
