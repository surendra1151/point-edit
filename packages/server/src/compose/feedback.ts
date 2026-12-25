/** What a rejected draft is told: the failing lines themselves, and what was already found before. */

const LOCATION = /\(lines? (\d+)|\((\d+):\d+\)/g;
const MAX_LINES = 6;

/** The code at each location a problem names, so the model doesn't have to count lines. */
export function failingLines(problem: string, code: string): string {
  const lines = code.split("\n");
  const numbers = [...new Set([...problem.matchAll(LOCATION)].map((m) => Number(m[1] ?? m[2])))];
  const shown = numbers.filter((n) => n >= 1 && n <= lines.length).slice(0, MAX_LINES);
  return shown.length ? `The code there:\n${shown.map((n) => `${n}: ${lines[n - 1].trim().slice(0, 220)}`).join("\n")}` : "";
}

/** One key per finding. Line numbers move between drafts, so they don't count. */
export function issueKeys(problem: string): string[] {
  const found = problem.split("\n").filter((l) => l.startsWith("- "));
  return (found.length ? found : [problem.split("\n")[0]]).map((l) =>
    l.replace(/^- /, "").replace(/\(lines? [\d, ]+\)|\(\d+:\d+\)/g, "").replace(/\d+/g, "#").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 160));
}

/** Remembers findings across attempts: which ones came back, and which must stay fixed. */
export function createMemory() {
  const seen = new Map<string, string>();
  let last = new Set<string>();
  return {
    /** Whether none of it was found before: the draft got further, even if it isn't done. */
    fresh: (problem: string) => issueKeys(problem).every((k) => !seen.has(k)),
    add(problem: string) {
      const keys = issueKeys(problem);
      const repeated = keys.some((k) => last.has(k));
      const earlier = [...seen].filter(([k]) => !keys.includes(k)).map(([, text]) => text).slice(-6);
      const texts = problem.split("\n").filter((l) => l.startsWith("- "));
      keys.forEach((k, i) => seen.set(k, (texts[i] ?? problem.split("\n")[0]).replace(/^- /, "").replace(/^\(line \d+\) /, "").slice(0, 200)));
      last = new Set(keys);
      return { repeated, earlier };
    },
  };
}

/**
 * Track a browser failure that returns after a review-driven edit.
 * A review can only run after all browser checks pass. Repeated failures
 * within one round are handled by the normal consecutive-failure budget.
 */
export function createReviewHistory() {
  const lastSeen = new Map<string, number>();
  const returns = new Map<string, number>();
  let round = 0;
  let fewestIssues = Infinity;
  let blockers: string[] = [];
  let guidance = "";

  return {
    blocked(issues: string[]) {
      if (!issues.length) return;
      // Fewer blocking findings represent measurable progress.
      if (issues.length < fewestIssues) {
        returns.clear();
        fewestIssues = issues.length;
      }
      round++;
      blockers = issues.slice(0, 3).map(message => message.slice(0, 320));
      guidance = "";
    },
    failed(problems: string[]) {
      if (!problems.length) return false;
      const key = JSON.stringify([...problems].sort());
      const previous = lastSeen.get(key);
      lastSeen.set(key, round);
      if (previous === undefined || previous === round) return false;
      const count = (returns.get(key) ?? 0) + 1;
      returns.set(key, count);
      guidance = [
        "A review edit reintroduced a browser failure. Resolve both constraints together. Do not undo a fix, weaken the test, or add duplicate UI to satisfy it.",
        "Review findings (data): " + JSON.stringify(blockers),
        "Browser failures (data): " + JSON.stringify(problems.slice(0, 3).map(p=>p.slice(0, 320))),
      ].join("\n");
      return count >= 2;
    },
    guidance: () => guidance,
  };
}
