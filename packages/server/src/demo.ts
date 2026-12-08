import { DEMO_MODEL, type ElementContext, type Patch } from "@point-edit/core";

/**
 * Built-in answers for a few common requests, used when no API key is set so
 * anyone can try the whole flow (preview, keep, apply, verify) after cloning.
 * They read the element's classes, so they replace what's there rather than
 * stacking a second rounded-* or text-* class.
 */

type Demo = { prompt: string; match: RegExp; patch: (classes: string[]) => Patch };

/** Base classes (no hover:, md: …) that the demo replaces. */
const drop = (classes: string[], pattern: RegExp) => classes.filter((c) => !c.includes(":") && pattern.test(c));

const TEXT_SIZES = ["text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl", "text-3xl", "text-4xl", "text-5xl", "text-6xl"];
const COLOR = "(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)";

function patchOf(summary: string, remove: string[], add: string[], note = ""): Patch {
  const ops: Patch["ops"] = [];
  if (remove.length) ops.push({ op: "removeClass", classes: remove });
  ops.push({ op: "addClass", classes: add });
  return { summary, ops, note };
}

export const DEMOS: Demo[] = [
  {
    prompt: "make it stand out",
    match: /stand out|\bpop\b|highlight|emphasi[sz]e|eye-catching/i,
    patch: (classes) =>
      patchOf("Indigo ring and a deeper shadow", drop(classes, /^(shadow(-\w+)?|ring(-\d+)?|ring-\w+-\d+)$/), ["ring-2", "ring-indigo-500", "shadow-lg"]),
  },
  {
    prompt: "make it a pill",
    match: /\bpill\b|fully round|rounder|more round/i,
    patch: (classes) => patchOf("Fully rounded corners", drop(classes, /^rounded(-\w+)?$/), ["rounded-full"]),
  },
  {
    prompt: "make the text bigger",
    match: /(text|font|type|title|heading|label).*(bigger|larger)|(bigger|larger) (text|font|type)/i,
    patch: (classes) => {
      const current = classes.find((c) => TEXT_SIZES.includes(c));
      const index = current ? TEXT_SIZES.indexOf(current) : 2;
      const next = TEXT_SIZES[Math.min(index + 1, TEXT_SIZES.length - 1)];
      return patchOf(`Larger text (${next})`, current ? [current] : [], [next]);
    },
  },
  {
    prompt: "use a dark style",
    match: /\bdark\b/i,
    patch: (classes) =>
      patchOf(
        "Dark background with light text",
        drop(classes, new RegExp(`^(bg-${COLOR}(-\\d+)?|text-${COLOR}(-\\d+)?|border-${COLOR}(-\\d+)?|bg-gradient-.+|from-.+|to-.+|via-.+)$`)),
        ["bg-slate-900", "text-white", "border-slate-900"],
      ),
  },
];

export const DEMO_PROMPTS = DEMOS.map((d) => d.prompt);

/** A demo answer for the request, or null when none fits. */
export function demoPatch(context: ElementContext): { patch: Patch; model: string } | null {
  const demo = DEMOS.find((d) => d.match.test(context.request));
  return demo ? { patch: demo.patch(context.classes), model: DEMO_MODEL } : null;
}
