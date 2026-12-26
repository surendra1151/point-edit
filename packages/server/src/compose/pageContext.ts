import fs from "node:fs";
import path from "node:path";
import type { ComposeSpot } from "@point-edit/core";
import { resolveProjectFile } from "../apply.js";
import { projectKits } from "../design/kits.js";
import { contextFiles, gatherCodeContext } from "../code/context.js";
import { createScanner } from "../design/scan.js";
import { projectFiles } from "../design/theme.js";

/**
 * What the AI knows about the page and the project during a conversation.
 * Each part is kept until what it was made from changes, and a part that's
 * kept is the same text to the letter: providers that cache prompts by how
 * they start can then reuse it too.
 */

const MAX_SPOTS = 60;
const MAX_PAGES = 8;
const MAX_CODE_LINES = 120;
const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The spots a browser sent, without what can't be used. Their order is what places refer to. */
export const usableSpots = (given: unknown): ComposeSpot[] =>
  (Array.isArray(given) ? (given as ComposeSpot[]) : [])
    .slice(0, MAX_SPOTS)
    .map((s) => ({ ...s, label: oneLine(s?.label, 60), places: Array.isArray(s?.places) ? s.places : [] }));

function describePage(spots: ComposeSpot[]): string {
  const lines = spots.map((s, i) => {
    const shows = oneLine(s.text, 120);
    const inside = oneLine(s.inside, 60);
    return `${i + 1}. ${s.label}${inside ? ` (in ${inside})` : ""}${shows ? `: shows "${shows}"` : ""}. Allowed: ${s.places.join(", ") || "nothing"}`;
  });
  return `Components on the page, top to bottom:\n${lines.join("\n") || "(none)"}`;
}

/** The same page still: a number or time that ticks over doesn't make it another one. Nor does selecting something. */
const pageKey = (spots: ComposeSpot[]) =>
  JSON.stringify(spots.map((s) => [s.label, s.inside, s.file, s.places, oneLine(s.text, 120).replace(/\d+(?:[.,:]\d+)*/g, "#")]));

export function createPageContext(root: string, reusable: () => string[]) {
  const pages = new Map<string, string>();
  const scan = createScanner(root);
  let project = { stamp: "", text: "" };
  const code = new Map<string, { stamp: string; text: string }>();

  const stampOf = (file: string) => {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    return stat ? `${file}:${stat.mtimeMs}:${stat.size}` : "";
  };

  function page(spots: ComposeSpot[]): string {
    const key = pageKey(spots);
    const text = pages.get(key) ?? describePage(spots);
    // Last used goes last, so the page seen longest ago is dropped first.
    pages.delete(key);
    pages.set(key, text);
    if (pages.size > MAX_PAGES) pages.delete(pages.keys().next().value as string);
    return text;
  }

  /** The team's rules, what's installed, the design system and the components that can be reused. */
  function projectText(): string {
    const files = projectFiles(root, /\.(?:[cm]?[jt]sx?|css|json)$/).map((f) => path.join(root, f));
    const stamp = [...files, ...contextFiles(root)].map(stampOf).join("|");
    if (stamp === project.stamp) return project.text;
    const styles = new Map<string, string[]>();
    for (const s of scan().styles) styles.set(s.kind, [...(styles.get(s.kind) ?? []), s.name]);
    const design = [...styles].map(([kind, names]) => `- ${kind}: ${names.sort().slice(0, 30).join(", ")}`);
    const components = reusable();
    const kits = projectKits(root);
    project = {
      stamp,
      text: [
        gatherCodeContext(root, path.join(root, "src", "New.tsx"), "").text,
        design.length ? `Styles the project uses:\n${design.join("\n")}` : "",
        kits.length ? `Component library: ${kits.join(", ")}` : "",
        components.length ? `Components in the project:\n${components.join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    };
    return project.text;
  }

  /** The start of a component's file, read again only once it changed. */
  function codeOf(file: string | undefined): string | null {
    const absolute = typeof file === "string" ? resolveProjectFile(root, file) : null;
    const stamp = absolute && stampOf(absolute);
    if (!absolute || !stamp) return null;
    let hit = code.get(absolute);
    if (hit?.stamp !== stamp) {
      const lines = fs.readFileSync(absolute, "utf8").split("\n");
      hit = { stamp, text: lines.slice(0, MAX_CODE_LINES).join("\n") + (lines.length > MAX_CODE_LINES ? "\n…" : "") };
      code.set(absolute, hit);
    }
    return hit.text;
  }

  return { text: (spots: ComposeSpot[]) => `${projectText()}\n\n${page(spots)}`, codeOf };
}
