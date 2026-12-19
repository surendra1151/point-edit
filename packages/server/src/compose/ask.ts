import type { ComposePlace, ComposeQuestion, ComposeSpot, PlacePosition } from "@point-edit/core";
import { chat, resolveProvider, type ProviderConfig } from "../handler.js";

/**
 * Before a component is drafted: what does the description leave open? The AI
 * reads it next to what's on the page and asks only what it can't tell. Where
 * the component goes is never guessed: it's either in the description, or a
 * question (and staying a draft is always one of its answers).
 */

export const ASK_SYSTEM_PROMPT = `You help someone add ONE new React component to a running web page. Before it is built, work out what their description leaves open.

You get the description and the numbered spots on the page: components that are there now, what they show, and which positions are allowed around each.

PLACE
- "place": {"spot": <number>, "position": "<allowed position>"} only when the description says where it goes and exactly one spot matches ("below the stats" → the stats component, "after").
- "place": "draft" when they say to keep it as a draft, not to place it, or to only try it out.
- "place": null otherwise, also when the place they name matches several spots or none.
- "suggestions": when place is null, the 2 or 3 spots that suit this component best, best first. When the place they named matches several spots, those spots.
- "placeQuestion": when place is null, one short question about placing this component, naming it. If their place was unclear, say what was unclear.

QUESTIONS
- "questions": at most 2 about what the component shows or does, only where different answers would give a clearly different component and the description and page don't answer it. Make them specific to this component and this page, never generic.
- When they don't say what the component is at all ("create a new component"), the first question is what it should be, with kinds this page is missing as options.
- Each has 2 to 4 short, concrete, different options.
- When the description lists what it shows ("with plan name, price and a button"), it's settled: ask nothing, [].
- Never ask which sample values, example names, wording or default item to show: the developer fills those in later.
- Never ask about placement here, nor about colors, styling, names, files, libraries or code: those follow the project.

Write questions and options in the language of the description.

Answer with a JSON object only: {"place": …, "placeQuestion": "…", "suggestions": [{"spot": 1, "position": "after"}], "questions": [{"question": "…", "options": ["…", "…"]}]}`;

const MAX_SPOTS = 60;
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** "After Stats", "Inside Welcome, at the end". */
export function placeLabel({ spot, position }: ComposePlace, spots: ComposeSpot[]): string {
  const name = spots[spot].label;
  if (position === "before") return `Before ${name}`;
  if (position === "after") return `After ${name}`;
  return `Inside ${name}, at the ${position === "inside-start" ? "top" : "end"}`;
}

/** A place the AI named, if it's really one of the spots and allowed there. They're numbered from 1. */
function readPlace(v: unknown, spots: ComposeSpot[]): ComposePlace | null {
  const { spot, position } = (v ?? {}) as { spot?: unknown; position?: unknown };
  if (typeof spot !== "number" || !Number.isInteger(spot)) return null;
  const at = spots[spot - 1];
  return at?.places.includes(position as PlacePosition) ? { spot: spot - 1, position: position as PlacePosition } : null;
}

/** What's still to ask, from the AI's answer. Anything that isn't usable is left out; the place is always settled or asked. */
export function readQuestions(content: string, spots: ComposeSpot[]): { place: ComposePlace | "draft" | null; questions: ComposeQuestion[] } {
  let answer: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(content);
    if (parsed && typeof parsed === "object") answer = parsed as Record<string, unknown>;
  } catch {
    // Unusable: where it goes is still asked.
  }
  const list = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
  const questions: ComposeQuestion[] = list(answer.questions)
    .flatMap((q) => {
      const { question, options } = (q ?? {}) as { question?: unknown; options?: unknown };
      const labels = [...new Set(list(options).map((o) => text(o, 80)).filter(Boolean))].slice(0, 4);
      const asked = text(question, 200);
      return asked && labels.length > 1 ? [{ question: asked, options: labels.map((label) => ({ label })) }] : [];
    })
    .slice(0, 2);

  // With nothing on the page to put it next to, a draft is all it can be.
  const place = answer.place === "draft" || !spots.length ? ("draft" as const) : readPlace(answer.place, spots);
  if (place) return { place, questions };

  const suggested = list(answer.suggestions).flatMap((s) => readPlace(s, spots) ?? []);
  // Next to what they have selected is likely what they mean.
  const selected = spots.findIndex((s) => s.selected);
  if (selected >= 0 && !suggested.some((s) => s.spot === selected)) {
    const { places } = spots[selected];
    const position = places.includes("after") ? "after" : places.at(-1);
    if (position) suggested.unshift({ spot: selected, position });
  }
  const options = new Map(suggested.map((p) => [placeLabel(p, spots), p]));
  questions.push({
    question: text(answer.placeQuestion, 200) || "Where should it go on the page, or should it stay a draft for now?",
    about: "place",
    options: [
      ...[...options].slice(0, 3).map(([label, place]) => ({ label, place })),
      { label: "Pick the place on the canvas", place: "pick" as const },
      { label: "Keep it as a draft for now", place: "draft" as const },
    ],
  });
  return { place: null, questions };
}

export async function askFirst(config: ProviderConfig, description: string, given: ComposeSpot[]) {
  const provider = resolveProvider(config, 30_000);
  if (!provider)
    return { ok: false as const, error: "Drafting needs an API key. Add one to .env.local and restart the dev server." };
  const spots = (Array.isArray(given) ? given : []).slice(0, MAX_SPOTS).filter((s) => s?.label && Array.isArray(s.places));
  const lines = spots.map((s, i) => {
    const shows = text(s.text, 120);
    return `${i + 1}. ${text(s.label, 60)}${s.inside ? ` (in ${text(s.inside, 60)})` : ""}${s.selected ? " [selected now]" : ""}${shows ? `: shows "${shows}"` : ""}. Allowed: ${s.places.join(", ")}`;
  });
  const reply = await chat(
    provider,
    [
      { role: "system", content: ASK_SYSTEM_PROMPT },
      {
        role: "user",
        content: `Spots on the page, top to bottom:\n${lines.join("\n") || "(none)"}\n\nDescription: ${description.trim().slice(0, 1000)}`,
      },
    ],
    false,
    2000,
  );
  if (!reply.ok) return { ok: false as const, error: reply.error };
  return { ok: true as const, action: "ask" as const, ...readQuestions(reply.content, spots) };
}
