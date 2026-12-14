/**
 * A small unified diff for showing what Apply to code will write. Edits are
 * local, so the common start and end are trimmed first and the LCS only runs
 * over the lines in between.
 */
export function unifiedDiff(file: string, before: string, after: string, context = 2) {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) endA--, endB--;

  // LCS table over the changed middle.
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  // A value replaced from top to bottom of a long file: the lines still match up one to one.
  const paired = x.length === y.length && x.length > 500;
  const lcs: number[][] = paired ? [] : Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
  for (let i = paired ? -1 : x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  type Line = { kind: " " | "-" | "+"; text: string; aLine: number; bLine: number };
  const lines: Line[] = [];
  for (let k = 0; k < start; k++) lines.push({ kind: " ", text: a[k], aLine: k + 1, bLine: k + 1 });
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (paired && x[i] !== y[j]) {
      lines.push({ kind: "-", text: x[i], aLine: start + i + 1, bLine: start + j + 1 });
      lines.push({ kind: "+", text: y[j], aLine: start + i + 2, bLine: start + j + 1 });
      i++, j++;
    } else if (i < x.length && j < y.length && x[i] === y[j]) {
      lines.push({ kind: " ", text: x[i], aLine: start + i + 1, bLine: start + j + 1 });
      i++, j++;
    } else if (i < x.length && (j === y.length || lcs[i + 1][j] >= lcs[i][j + 1])) {
      // Deletions first, as in git.
      lines.push({ kind: "-", text: x[i], aLine: start + i + 1, bLine: start + j + 1 });
      i++;
    } else {
      lines.push({ kind: "+", text: y[j], aLine: start + i + 1, bLine: start + j + 1 });
      j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) {
    lines.push({ kind: " ", text: a[endA + k], aLine: endA + k + 1, bLine: endB + k + 1 });
  }

  // Group changed lines into hunks with `context` lines around them.
  const changed = lines.map((l, n) => (l.kind === " " ? -1 : n)).filter((n) => n >= 0);
  const out: string[] = [`--- a/${file}`, `+++ b/${file}`];
  let additions = 0;
  let deletions = 0;
  let n = 0;
  while (n < changed.length) {
    const from = Math.max(0, changed[n] - context);
    let to = Math.min(lines.length - 1, changed[n] + context);
    while (n + 1 < changed.length && changed[n + 1] - context <= to + 1) {
      n++;
      to = Math.min(lines.length - 1, changed[n] + context);
    }
    const hunk = lines.slice(from, to + 1);
    const aCount = hunk.filter((l) => l.kind !== "+").length;
    const bCount = hunk.filter((l) => l.kind !== "-").length;
    out.push(`@@ -${hunk[0].aLine},${aCount} +${hunk[0].bLine},${bCount} @@`);
    for (const l of hunk) {
      out.push(`${l.kind}${l.text}`);
      if (l.kind === "+") additions++;
      if (l.kind === "-") deletions++;
    }
    n++;
  }
  return { diff: out.join("\n"), additions, deletions };
}
