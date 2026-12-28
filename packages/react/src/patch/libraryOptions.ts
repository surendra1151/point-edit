import type { CodeChangeRequest, CodeChangeResponse, OptionChange } from "@point-edit/core";
import { can, runtimeConfig } from "../config";
import { instancesOf } from "../inspect/componentInfo";
import { drawnBy } from "../inspect/notes";
import { comesTo, writeIssueOf } from "./applyToCode";
import type { ChangeRecord } from "./changes";
import { locate } from "./locate";

/**
 * Style changes to a component a library draws. They can't be written exactly:
 * the library makes the element, and only its own options reach it. So the AI
 * writes them with those options, from what was measured here, and the page is
 * measured again once it's written.
 */

/** Whether the AI can write this change with the component's own options. */
export function fitsOptions(change: ChangeRecord): boolean {
  if (!change.writeIssue || writeIssueOf(change) || !runtimeConfig().codeEndpoint || !can("code") || change.kind === "request") return false;
  const { ops } = change.patch;
  if (!ops.some((op) => op.op === "setStyle") || ops.some((op) => op.op === "setText")) return false;
  const el = locate(change)[0];
  return !!el && !!drawnBy(el);
}

/** Every kept change to the same component, which are written together. */
export const togetherWith = (change: ChangeRecord, all: ChangeRecord[]) =>
  all.filter((c) => c.id === change.id || (c.status === "kept" && c.peId === change.peId && fitsOptions(c)));

const MOST_VARIABLES = 1500;
const MOST_SAME = 3;
/** What a property's variables tend to be called. A font size that happens to be as wide as the padding says nothing. */
const KIN: [RegExp, RegExp][] = [
  [/^(?:padding|margin|gap)/, /spac|pad|gap|margin/i],
  [/^border-radius/, /radi|round/i],
  [/^font-size/, /font|text/i],
  [/^line-height/, /line|leading/i],
  [/^font-weight/, /weight/i],
  [/shadow/, /shadow|elevation/i],
  [/color$/, /color|bg|text|fill/i],
];

/** The app's own CSS variables that come to a value, so the AI can name a theme's step instead of repeating the number. */
function variablesFor(el: Element): (property: string, to: string) => string[] {
  const found: [string, string][] = [];
  try {
    for (const [name, values] of el.computedStyleMap() as unknown as Iterable<[string, { toString(): string }[]]>) {
      if (!name.startsWith("--") || name.startsWith("--tw-") || found.length >= MOST_VARIABLES) continue;
      const text = String(values[0] ?? "").trim();
      if (text && text.length <= 200) found.push([name, text]);
    }
  } catch {
    // Not in every browser. The values themselves are enough.
  }
  return (property, to) => {
    const kin = KIN.find(([p]) => p.test(property))?.[1];
    if (!kin) return [];
    const page = el.ownerDocument;
    const probe = page.createElement("i");
    probe.style.display = "none";
    page.body.append(probe);
    const now = () => getComputedStyle(probe).getPropertyValue(property);
    const unset = now();
    const comes = new Map<string, string>();
    const same = to === unset ? [] : found.filter(([name, text]) => {
      if (!kin.test(name)) return false;
      if (!comes.has(text)) {
        probe.style.removeProperty(property);
        probe.style.setProperty(property, text);
        comes.set(text, now());
      }
      return comes.get(text) === to;
    });
    probe.remove();
    // The shortest is the theme's own step, not one component's.
    return same.map(([name]) => name).sort((a, b) => a.length - b.length).slice(0, MOST_SAME);
  };
}

/** What the changes ask of the component, measured on the page. */
export function optionChangeOf(changes: ChangeRecord[]): OptionChange | null {
  const el = changes[0] && locate(changes[0])[0];
  const tag = el && drawnBy(el);
  if (!tag) return null;
  const wanted = new Map<string, string>();
  const add = new Set<string>();
  const remove = new Set<string>();
  for (const op of [...changes].sort((a, b) => a.at - b.at).flatMap((c) => c.patch.ops)) {
    if (op.op === "setStyle") {
      wanted.delete(op.property);
      wanted.set(op.property, op.value);
    } else if (op.op === "addClass") op.classes.forEach((c) => (add.add(c), remove.delete(c)));
    else if (op.op === "removeClass") op.classes.forEach((c) => (remove.add(c), add.delete(c)));
  }
  const on = changes.filter((c) => c.applied.applied);
  [...on].reverse().forEach((c) => c.applied.revert());
  const variables = variablesFor(el);
  const styles = [...wanted].map(([property, value]) => {
    const { is, wanted: to } = comesTo(el, property, value);
    return { property, value, from: is, to, same: variables(property, to) };
  });
  on.forEach((c) => c.applied.reapply());
  return { tag, styles, addClasses: [...add], removeClasses: [...remove] };
}

/** What the page shows of it now, where that isn't what was asked. */
export function notShown(change: ChangeRecord, { styles, addClasses, removeClasses }: OptionChange): string[] {
  // Only its options changed, so its tag is where it was. Anything else nearby isn't it.
  const elements = instancesOf(change.peId!);
  if (!elements.length) return [`the ${change.target} isn't on the page`];
  return [
    ...new Set(
      elements.flatMap((el) => [
        ...styles.flatMap(({ property, value }) => {
          const { is, wanted } = comesTo(el, property, value);
          return is === wanted ? [] : [`${property} is ${is || "not set"}, not ${wanted}`];
        }),
        ...(addClasses ?? []).filter((c) => !el.classList.contains(c)).map((c) => `it doesn't have the class ${c}`),
        ...(removeClasses ?? []).filter((c) => el.classList.contains(c)).map((c) => `it still has the class ${c}`),
      ]),
    ),
  ];
}

/** Measures until the page shows it all, or the time is up. */
export async function measure(change: ChangeRecord, options: OptionChange, timeoutMs = 4000): Promise<string[]> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const off = notShown(change, options);
    if (!off.length || Date.now() >= until) return off;
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** After an undo: until the element is as it was before, so a preview put back on isn't wiped by the page catching up. */
export async function asBefore(change: ChangeRecord, { styles }: OptionChange, timeoutMs = 2000): Promise<void> {
  const until = Date.now() + timeoutMs;
  const is = () => {
    const el = locate(change)[0];
    return !!el && styles.every((s) => comesTo(el, s.property, s.value).is === s.from);
  };
  while (!is() && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
}

export async function askForOptions(change: ChangeRecord, options: OptionChange): Promise<CodeChangeResponse> {
  const request: CodeChangeRequest = {
    request: change.patch.summary,
    file: change.file!,
    line: change.line!,
    column: change.column!,
    component: change.component,
    options,
  };
  try {
    const res = await fetch(runtimeConfig().codeEndpoint!, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    return ((await res.json().catch(() => null)) as CodeChangeResponse | null) ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}
