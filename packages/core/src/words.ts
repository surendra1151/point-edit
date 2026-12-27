/**
 * Text kept in language files. The code only names it, as in `t("cart.title")`,
 * and each language has its own words for that key. Typing over it on the page
 * changes the entry of the language the page shows; the other languages are
 * listed, and change only when asked.
 */

/** Dev-server endpoint for finding, translating, writing and undoing. */
export const DEV_WORDS_ENDPOINT = "/__point-edit/words";

/** One entry of a language file. */
export type WordsPlace = {
  /** Project-relative. */
  file: string;
  /** Which object of the file, counted from the top. */
  table: number;
  path: string[];
};

export type WordsEntry = WordsPlace & {
  /** `German`, when the file or the entry's place in it says so. */
  language?: string;
  /** As written, with its placeholders: `{{count}} items`. */
  value: string;
};

export type WordsFound = {
  key: string;
  /** The words as the page shows them. */
  shown: string;
  /** The language the page shows. */
  entry: WordsEntry;
  others: WordsEntry[];
  /** Languages that don't have this text yet. */
  missing: string[];
  /** Other places in the code that show it too, as `file:line`. */
  alsoIn: string[];
  /** A model is set up that can translate. */
  canTranslate: boolean;
};

export type WordsChange = WordsPlace & { from: string; to: string };

export type WordsRequest =
  | {
      action: "find";
      file: string;
      line: number;
      column: number;
      shown: string;
      /** Files of the components around the element, nearest first: the text may be passed down from them. */
      around?: string[];
      /** Some of the page's other words, and its `lang`, which tell the languages apart. */
      page?: string[];
      lang?: string;
    }
  | { action: "translate"; key: string; from: { language?: string; was: string; now: string }; to: { language?: string; was: string }[] }
  | { action: "write"; changes: WordsChange[] }
  | { action: "undo" | "redo"; applyId: string };

export type WordsResponse =
  /** `why`: the text is a translation, but can't be changed here. Without it, no language file has it. */
  | { ok: true; action: "find"; found?: WordsFound; why?: string }
  /** In the order asked. Null where the model gave nothing usable. */
  | { ok: true; action: "translate"; texts: (string | null)[]; model: string }
  | { ok: true; action: "write"; applyId: string; files: string[] }
  | { ok: true; action: "undo" | "redo"; files: string[] }
  | { ok: false; error: string; again?: boolean };

/** What a language file leaves open for a value: `{{count}}`, `{name}`, `%{name}`, `%(name)s`, `%s`. */
const PLACEHOLDER = /\{\{[^{}]+\}\}|%?\{[\w.$ -]+\}|%\(\w+\)[sd]|%[sd]/g;

export const placeholdersOf = (template: string): string[] => template.match(PLACEHOLDER) ?? [];

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The values a page shows in a template's placeholders, or null when it isn't that text. */
export function valuesIn(template: string, shown: string): string[] | null {
  const wanted = squash(shown);
  if (squash(template) === wanted) return [];
  const holes = placeholdersOf(template);
  const pieces = template.split(PLACEHOLDER);
  // Next to nothing but placeholders fits any text.
  if (!holes.length || pieces.join("").replace(/[^\p{L}]/gu, "").length < 2) return null;
  // Spaces are squashed over the whole, so one next to a placeholder stays.
  const pattern = pieces.map((p) => escape(p.replace(/\s+/g, " "))).join("([\\s\\S]+?)").trim();
  return new RegExp(`^${pattern}$`, "u").exec(wanted)?.slice(1) ?? null;
}

/** What was typed on the page as the language file has it: the values shown become their placeholders again. */
export function typedInto(template: string, shown: string, typed: string): { text: string } | { error: string } {
  const text = squash(typed);
  const values = valuesIn(template, shown);
  if (!values) return { error: "The page doesn't show this text as the language file has it." };
  const holes = values.length ? placeholdersOf(template) : [];
  const spots: { at: number; length: number; hole: string }[] = [];
  for (const [i, value] of values.entries()) {
    const at = text.indexOf(value);
    if (at < 0 || text.indexOf(value, at + 1) >= 0 || values.indexOf(value) !== i || values.lastIndexOf(value) !== i)
      return { error: `Keep “${value}” in the text once: it's filled in while the app runs (${holes[i]}).` };
    spots.push({ at, length: value.length, hole: holes[i] });
  }
  spots.sort((a, b) => b.at - a.at);
  let out = text;
  for (const s of spots) out = out.slice(0, s.at) + s.hole + out.slice(s.at + s.length);
  return { text: out };
}

/** The placeholders a changed text lost or gained, as a sentence, or null when they're the same. */
export function placeholderIssue(before: string, after: string): string | null {
  const count = (list: string[]) => list.map((p) => p.replace(/\s/g, "")).sort();
  const was = count(placeholdersOf(before));
  const now = count(placeholdersOf(after));
  if (was.join() === now.join()) return null;
  const lost = was.filter((p) => !now.includes(p));
  if (lost.length) return `Keep ${lost.join(" and ")}: it's filled in while the app runs.`;
  const extra = now.filter((p) => !was.includes(p));
  return extra.length ? `The app has no value for ${extra.join(" and ")} here.` : `Use ${[...new Set(was)].join(" and ")} as often as before.`;
}
