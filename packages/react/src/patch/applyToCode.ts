import type { ApplyRequest, ApplyResponse, SourceEdit, SourceOp } from "@point-edit/core";
import { runtimeConfig } from "../config";
import { POINT_EDIT } from "../config";
import { describeOp, type ChangeRecord } from "./changes";

/**
 * Apply to code on the overlay's side: decide which kept changes can be
 * written exactly, ask the dev server for a plan (diffs, nothing written),
 * write the reviewed plan, then check the reloaded page really shows it.
 * Everything else becomes a prompt for an editor or coding agent.
 */

/** Why a change can't be written to source, or null when it can. */
export function writeIssueOf(change: ChangeRecord): string | null {
  if (!change.file || !change.line || !change.column || !change.peId) return "There's no source location for this element.";
  if (!change.own) return "The element is rendered by a library, so its markup isn't in your source.";
  if (change.scope === "instance" && change.instances > 1) {
    return `Only one of ${change.instances} instances should change, but they share one JSX line. Pass a className or prop where this instance is used.`;
  }
  if (change.patch.ops.some((op) => op.op === "setStyle")) {
    return "It sets inline style values. Decide whether they become Tailwind classes or a style prop.";
  }
  return null;
}

export function sourceEditOf(change: ChangeRecord): SourceEdit {
  return {
    id: change.id,
    file: change.file!,
    line: change.line!,
    column: change.column!,
    ops: change.patch.ops.filter((op): op is SourceOp => op.op !== "setStyle"),
  };
}

async function call(request: ApplyRequest): Promise<ApplyResponse> {
  const endpoint = runtimeConfig().applyEndpoint;
  if (!endpoint) return { ok: false, error: "Apply to code needs the Vite dev server (@point-edit/vite-plugin)." };
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    return ((await res.json().catch(() => null)) as ApplyResponse | null) ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

export const planApply = (edits: SourceEdit[]) => call({ action: "plan", edits });
export const writeApply = (planId: string) => call({ action: "write", planId });
export const undoApply = (applyId: string) => call({ action: "undo", applyId });

// ── Verification ─────────────────────────────────────────────────────────────

type Expected = { add: Set<string>; remove: Set<string>; text?: string };

/** What each element should look like once every change to it is in source, folding ops in order. */
function expectations(changes: ChangeRecord[]): Map<string, Expected> {
  const out = new Map<string, Expected>();
  for (const change of changes) {
    if (!change.peId) continue;
    const e = out.get(change.peId) ?? { add: new Set(), remove: new Set() };
    for (const op of change.patch.ops) {
      if (op.op === "addClass") op.classes.forEach((c) => (e.add.add(c), e.remove.delete(c)));
      else if (op.op === "removeClass") op.classes.forEach((c) => (e.remove.add(c), e.add.delete(c)));
      else if (op.op === "setText") e.text = op.text;
    }
    out.set(change.peId, e);
  }
  return out;
}

const ownText = (el: Element) =>
  Array.from(el.childNodes)
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent ?? "")
    .join("")
    .trim();

function matches(peId: string, e: Expected): boolean {
  const elements = document.querySelectorAll(`[${POINT_EDIT.attr}="${CSS.escape(peId)}"]`);
  if (elements.length === 0) return false;
  return Array.from(elements).every(
    (el) =>
      [...e.add].every((c) => el.classList.contains(c)) &&
      [...e.remove].every((c) => !el.classList.contains(c)) &&
      (e.text === undefined || ownText(el) === e.text.trim()),
  );
}

/**
 * Waits for the dev server's hot reload, then reports which changes the page
 * shows. The previews were reverted before writing, so a match means the
 * source, not the preview, produced it.
 */
export async function verifyApplied(changes: ChangeRecord[], timeoutMs = 5000): Promise<Map<string, boolean>> {
  const expected = expectations(changes);
  const deadline = Date.now() + timeoutMs;
  let ok = new Map<string, boolean>();
  while (Date.now() < deadline) {
    ok = new Map([...expected].map(([peId, e]) => [peId, matches(peId, e)]));
    if ([...ok.values()].every(Boolean)) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  return new Map(changes.map((c) => [c.id, c.peId ? ok.get(c.peId) === true : false]));
}

// ── Send to editor ───────────────────────────────────────────────────────────

/** A prompt a coding agent can act on without seeing the page. */
export function handoffPrompt(changes: ChangeRecord[]): string {
  const lines = [
    "Apply these UI changes from Point-and-Edit to the source.",
    "They were previewed on the running page and kept. Keep the project's existing style (Tailwind classes where the project uses them).",
    "",
  ];
  changes.forEach((c, i) => {
    const where = c.file ? `${c.file}:${c.line}${c.column ? `:${c.column}` : ""}` : "unknown file";
    lines.push(`${i + 1}. ${c.patch.summary}`);
    lines.push(`   Element: ${c.target} at ${where}${c.own ? "" : " (library markup inside this component)"}`);
    lines.push(`   Request: "${c.request}"`);
    lines.push(`   Change: ${c.patch.ops.flatMap(describeOp).join(", ")}`);
    if (c.scope === "instance" && c.instances > 1) lines.push(`   Scope: only this one of ${c.instances} instances, not the shared component.`);
    else if (c.instances > 1) lines.push(`   Scope: all ${c.instances} instances (edit the component).`);
    const issue = c.writeIssue ?? writeIssueOf(c);
    if (issue) lines.push(`   Why it wasn't applied automatically: ${issue}`);
    if (c.patch.note) lines.push(`   Note: ${c.patch.note}`);
    lines.push("");
  });
  return lines.join("\n").trimEnd() + "\n";
}
