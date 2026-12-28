import { isElement } from "../inspect/page";
import { CHANGED_IN_CODE, GONE_FROM_CODE, type ApplyRequest, type ApplyResponse, type LookAt, type SourceEdit } from "@point-edit/core";
import { runtimeConfig } from "../config";
import { nearestSource } from "../inspect/componentInfo";
import { drawnBy, ownText } from "../inspect/notes";
import { locate } from "./locate";
import { describeOp, type ChangeRecord } from "./changes";

/**
 * Apply to code on the overlay's side: decide which kept changes can be
 * written exactly, ask the dev server for a plan (diffs, nothing written),
 * write the reviewed plan, then check the reloaded page really shows it.
 * Everything else becomes a prompt for an editor or coding agent.
 */

/** Why a change can't be written to source, or null when it can. */
const isStyled = (el: unknown): el is HTMLElement | SVGElement => isElement(el) && "style" in el;

export function writeIssueOf(change: ChangeRecord): string | null {
  if (change.codeChanged) return change.codeChanged.now === null ? GONE_FROM_CODE : CHANGED_IN_CODE;
  if (!change.file || !change.line || !change.column || !change.peId) return "There's no source location for this element.";
  if (!change.own) return "The element is rendered by a library, so its markup isn't in your source.";
  if (change.scope === "instance" && change.instances > 1) {
    return `Only one of ${change.instances} instances should change, but they share one JSX line. Pass a className or prop where this instance is used.`;
  }
  return null;
}

/**
 * Style values can only be written where the element's styles are CSS text in
 * its file, which the dev server knows. Asked while the preview shows, so you
 * hear before keeping it.
 */
export async function styleIssueOf(change: ChangeRecord): Promise<string | null> {
  const issue = writeIssueOf(change);
  if (issue || !change.patch.ops.some((op) => op.op === "setStyle") || !runtimeConfig().applyEndpoint) return issue;
  const r = await call({ action: "plan", edits: [sourceEditOf(change)], dry: true });
  const outcome = r.ok && r.action === "plan" ? r.outcomes[0] : undefined;
  return outcome && !outcome.ok ? outcome.reason : null;
}

export function sourceEditOf(change: ChangeRecord): SourceEdit {
  return {
    id: change.id,
    file: change.file!,
    line: change.line!,
    column: change.column!,
    ops: change.patch.ops,
    expect: change.look,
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
    return { ok: false, error: "Couldn't reach the dev server.", again: true };
  }
}

export const planApply = (edits: SourceEdit[]) => call({ action: "plan", edits });
export const writeApply = (planId: string) => call({ action: "write", planId });
export const undoApply = (applyId: string) => call({ action: "undo", applyId });
/** How elements look in the code now. Reads only. */
export const lookUp = (at: LookAt[]) => call({ action: "look", at });

/** Why style changes to this element can't be written to its file, if they can't. */
export async function styleLimitOf(el: Element): Promise<string | undefined> {
  const { source, own } = nearestSource(el);
  if (!source) return undefined;
  if (!own) return "it's rendered by a library, so its markup isn't in your source.";
  const r = await lookUp([{ id: "styles", file: source.file, line: source.line, column: source.column, styles: true }]);
  return r.ok && r.action === "look" ? r.looks[0]?.noStyles : undefined;
}

/** Why words shown on the page can't be typed over there, or null when they're written right in that element. */
export async function textLimitOf(el: Element, shown: string): Promise<string | null> {
  const { source, own } = nearestSource(el);
  if (!source || !own) return TEXT_FROM("a prop");
  if (!runtimeConfig().applyEndpoint) return null;
  const r = await lookUp([{ id: "text", file: source.file, line: source.line, column: source.column, text: shown }]);
  if (!r.ok) return r.error;
  const look = r.action === "look" ? r.looks[0] : undefined;
  if (!look || look.status === "gone" || look.status === "unreadable") return "Couldn't find this text in your code right now. Reload the page and try again.";
  return look.textFrom ? TEXT_FROM({ expression: "a prop", component: "another component", elsewhere: "somewhere else" }[look.textFrom]) : null;
}
const TEXT_FROM = (where: string) => `This text comes from ${where} — edit it in code / send to editor`;

/** Where a change's element is now, as a data-pe-id. */
export const peIdAt = (change: ChangeRecord, line: number, column: number) =>
  `${change.file}:${line}:${column}:${change.component ?? ""}`;

// ── Verification ─────────────────────────────────────────────────────────────

type Expected = { add: Set<string>; remove: Set<string>; styles: Map<string, string>; text?: string };

/** What an element should look like once these changes are in source, folding ops in order. */
function expectationFor(changes: ChangeRecord[], change: ChangeRecord): Expected {
  const e: Expected = { add: new Set(), remove: new Set(), styles: new Map() };
  for (const c of changes) {
    if (c.peId !== change.peId || c.at > change.at) continue;
    for (const op of c.patch.ops) {
      if (op.op === "addClass") op.classes.forEach((x) => (e.add.add(x), e.remove.delete(x)));
      else if (op.op === "removeClass") op.classes.forEach((x) => (e.remove.add(x), e.add.delete(x)));
      else if (op.op === "setStyle") e.styles.set(op.property, op.value);
      else if (op.op === "setText") e.text = op.text;
    }
  }
  return e;
}

const textOf = (el: Element) =>
  drawnBy(el)
    ? (ownText(el)?.data ?? "").trim()
    : Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim();

/** What a property comes to, and what it would with this value: tried on the element and taken off again before anything is drawn. */
export function comesTo(el: Element, property: string, value: string): { is: string; wanted: string } {
  if (!(isStyled(el))) return { is: "", wanted: "" };
  const { style } = el;
  const before = el.getAttribute("style");
  const now = () => getComputedStyle(el).getPropertyValue(property);
  style.setProperty("transition", "none", "important");
  const is = now();
  style.setProperty(property, value, "important");
  const wanted = now();
  // Back to its own value before transitions are on again, so it doesn't animate there.
  if (before === null) el.removeAttribute("style");
  else el.setAttribute("style", before);
  style.setProperty("transition", "none", "important");
  now();
  if (before === null) el.removeAttribute("style");
  else el.setAttribute("style", before);
  return { is, wanted };
}

function differences(el: Element, e: Expected): string[] {
  return [
    ...[...e.add].filter((c) => !el.classList.contains(c)).map((c) => `+${c}`),
    ...[...e.remove].filter((c) => el.classList.contains(c)).map((c) => `−${c}`),
    ...[...e.styles].filter(([p, v]) => {
        const { is, wanted } = comesTo(el, p, v);
        return is !== wanted;
      }).map(([p, v]) => `${p}: ${v}`),
    ...(e.text !== undefined && textOf(el) !== e.text.trim() ? [`text "${e.text}"`] : []),
  ];
}

export type PageCheck = { ok: boolean; missing: string[]; extra: string[] };

/**
 * Does the page show this change? For an instance-scoped change, the other
 * instances must not have it (a common agent slip: editing the shared component).
 * `batch` is every change made together, so later ops on the same element count.
 */
export function checkChange(change: ChangeRecord, batch: ChangeRecord[] = [change]): PageCheck {
  const elements = locate(change);
  if (elements.length === 0) return { ok: false, missing: [`the element (${change.target}) isn't on the page`], extra: [] };
  const expected = expectationFor(batch, change);
  const one = change.scope === "instance" && change.instances > 1;
  const targets = one ? [elements[Math.min(change.instanceIndex, elements.length - 1)]] : elements;
  const missing = [
    ...new Set(
      targets.flatMap((el) =>
        differences(el, expected).map((d) => (targets.length > 1 ? `${d} on ${elements.length > 1 ? `instance ${elements.indexOf(el) + 1}` : change.target}` : d)),
      ),
    ),
  ];
  const extra = one
    ? elements
        .filter((el) => !targets.includes(el) && [...expected.add].some((c) => el.classList.contains(c)) && expected.add.size > 0)
        .map((el) => `instance ${elements.indexOf(el) + 1} of ${elements.length}`)
    : [];
  return { ok: missing.length === 0 && extra.length === 0, missing, extra };
}

/** Waits for the hot reload until every change shows, or the timeout. Returns each change's last check. */
export async function waitForChecks(changes: ChangeRecord[], batch = changes, timeoutMs = 5000): Promise<Map<string, PageCheck>> {
  const deadline = Date.now() + timeoutMs;
  let checks = new Map<string, PageCheck>();
  for (;;) {
    checks = new Map(changes.map((c) => [c.id, checkChange(c, batch)]));
    if ([...checks.values()].every((c) => c.ok) || Date.now() >= deadline) return checks;
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** Apply to code's check: true per change when the reloaded page shows it. */
export async function verifyApplied(changes: ChangeRecord[], timeoutMs = 5000): Promise<Map<string, boolean>> {
  const checks = await waitForChecks(changes, changes, timeoutMs);
  return new Map([...checks].map(([id, c]) => [id, c.ok]));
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
