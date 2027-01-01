import type { SettingValue } from "@point-edit/core";

/** The style that was copied, kept for the tab: it can be pasted on another page. */
export type Clip = {
  /** What it's from, in words. */
  from: string;
  classes: string[];
  /** What it came to, at the width it was looked at. */
  looks: string[];
  width: number;
  /** From a component: what it was set to, for another use of the same one. */
  of?: { file: string; component: string; settings: Record<string, SettingValue | null> };
};
const KEY = "pe:style";
let clip: Clip | null | undefined;
export function copied(): Clip | null {
  if (clip !== undefined) return clip;
  try {
    clip = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Clip | null;
  } catch {
    clip = null;
  }
  return clip ?? null;
}
export function copyClip(next: Clip) {
  clip = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Kept until the page reloads.
  }
}

const LOOKS: [property: string, said: string][] = [
  ["color", "text color"],
  ["background-color", "background"],
  ["background-image", "background"],
  ["border-top-width", "border"],
  ["border-top-left-radius", "corners"],
  ["font-size", "text size"],
  ["font-weight", "weight"],
  ["padding-left", "padding"],
];
export const looksOf = (el: Element) => {
  const style = getComputedStyle(el);
  return LOOKS.map(([p]) => style.getPropertyValue(p));
};
/** What isn't the same, in words. */
export const unlike = (a: string[], b: string[]) => [...new Set(LOOKS.flatMap(([, said], i) => (a[i] === b[i] ? [] : [said])))];
