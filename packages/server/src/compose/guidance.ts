import { controlPatterns } from "./controls.js";

export function formGuidance(topic: string): string {
  if (/quantit|qty/i.test(topic) && /per.item|row|multiple|reason/i.test(topic))
    return "Keep edits by stable row ID. Merge only the changed field, e.g. setRows(prev => prev.map(r => r.id === id ? { ...r, ...patch } : r)). Validate each selected row before confirming: require an integer quantity in its allowed range and any requested reason. Changing a reason must preserve quantity. Derive totals from current valid selections.";
  if (/wizard|checkout|multi.step/i.test(topic))
    return "On invalid Next, show one field error and return before advancing. Clear stale errors after correction and when navigating back. Preserve entered values.";
  return "";
}

// Select only constraints relevant to this request. Never splice user text into the system prompt.
export function draftGuidance(topic: string, file: string) {
  const rules = [
    file.endsWith(".tsx")
      ? "Strict TSX. Type state, event handlers and any CSSProperties. Preserve literal unions in updates. Narrow nullable values. No any."
      : "Plain JSX without type annotations.",
  ];
  if (/input|filter|search|select|picker|form|field|edit|checkbox|assign|quantity|prefere|role|sort|booking|schedule|grid|option|map|validat|poll|email|time zone|roster|queue|reply/i.test(topic))
    rules.push(`Reuse matching project controls. Otherwise adapt ${controlPatterns.select}. Label every field, including repeated row inputs and filters. Use ${controlPatterns.button} instead of clickable divs. Give icon buttons an aria-label.`);
  if (/form|edit|quantity|submit|wizard|cart|expense|undo|remov/i.test(topic))
    rules.push("Validate before submit, prevent navigation, derive totals.");
  if (/\bundo\b/i.test(topic))
    rules.push("Type undo snapshots. Undo puts back the prior row with its values, in its position.");
  if (/table|grid|matrix|chart|list|roster|board|column|tree/i.test(topic))
    rules.push("Use stable row IDs. Filter before paging. Scroll wide tables locally. Label charts.");
  if (/keyboard|focus|dialog|palette|tabs|accordion|escape/i.test(topic))
    rules.push("Verify keyboard operation, unique ARIA targets and focus return on dismissal.");
  const form = formGuidance(topic);
  if (form) rules.push(form);
  return rules.join("\n");
}

/** What a version that passes looks like, for each check. A failure alone says only what's wrong. */
const EXPECTED: Record<string, string> = {
  parse: "The file is complete, valid TSX: every bracket, tag and string is closed.",
  safety: "Only React, the project's own files and packages it has are imported. No network, storage, raw HTML or global changes.",
  types: "Strict TypeScript accepts it because the declared type, the first value, every update and the prop that receives it agree. Not because of any, a cast or ts-ignore.",
  react: "Hooks run at the top level, in the same order on every render, and lists have stable keys.",
  lint: "No unused or undeclared names are left, and hooks list what they use.",
  layout: "At 390, 720, 768 and 1440px everything is visible inside its container: rows wrap, wide tables scroll inside their own box, and nothing has a fixed width that is wider than a phone.",
  a11y: "Every control has a name of its own: a visible label tied to it, or an aria-label that says which row it belongs to.",
  design: "Where the project has a token, class or variable for a value, that is used instead of writing the value out.",
};
export const expectedOf = (ids: string[]) =>
  [...new Set(ids)].flatMap((id) => (EXPECTED[id] ? [EXPECTED[id]] : [])).join("\n");

export function repairGuidance(problem: string, repeated: boolean) {
  const hints = [];
  if (problem.includes("esModuleInterop"))
    hints.push('Remove the default React import. Use named imports or import * as React from "react".');
  if (/not assignable|no overload matches|does not exist on type|implicitly has an .any/i.test(problem))
    hints.push("Trace the failing value to its declaration. Align the declared type, initial value, every update and the receiving prop. Do not use any, type assertions or ts-ignore to bypass verification.");
  if (repeated && /not assignable|no overload matches/i.test(problem))
    hints.push("For keyed selections, use a typed mapping with an explicit empty value. Convert event strings by looking up the matching typed option. Give map callbacks an explicit return type so invalid branches are caught locally.");
  if (/changes \d+ lines/.test(problem))
    hints.push("Keep the component under 180 lines. Share repetitive markup using data arrays and move repeated styling into a single typed style object.");
  if (/without a label|accessible name/i.test(problem))
    hints.push("Check every control, including search and repeated row fields. Provide a visible label or a contextual aria-label.");
  if (repeated)
    hints.push("This exact problem came back, so the last fix didn't work. Write that part a different, simpler way and keep the required behavior.");
  return [problem, ...hints].join("\n");
}

// Derived from the task, never a model name. Keep free-form request text in user messages.
export function taskSteps(topic: string): string[] {
  const steps: string[] = [];
  if (/filter|search|sort|pagin/i.test(topic)) steps.push("Keep source rows intact. Derive visible rows from filter, then sort, then paginate. Handle zero matches.");
  if (/form|validat|submit|checkout|wizard|confirm/i.test(topic)) steps.push("Separate invalid, corrected and successful paths. Stop before invalid transitions. Success must be visible, never console-only.");
  if (/quantity|quantities|subtotal|total|amount|refund/i.test(topic)) steps.push("Identify units, limits and selected rows. Derive amounts on every change. Test boundaries.");
  if (/undo|restore|back navigation|preserv/i.test(topic)) steps.push("Identify what must survive navigation or be restored. Check a round trip after editing.");
  if (/tab[s]?\b|keyboard|dialog|modal|accordion/i.test(topic)) steps.push("Map each control to its panel, keyboard action and focus destination.");
  return steps;
}

export function repairStrategy(stuck: number, attempts: number) {
  if (stuck < 2 && attempts < 2) return "";
  return "Compare the last failed change with the requested postcondition. Trace one concrete input through the handler and next render. Fix the first divergence with a different minimal edit. Preserve passing paths.";
}
