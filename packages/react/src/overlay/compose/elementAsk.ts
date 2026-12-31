import { isBlockKind, type ElementKind, type PlacePosition } from "@point-edit/core";
import { sourceOf } from "../../inspect/componentInfo";
import { COMPONENT, element, LEAD, START } from "../creates";
import { LEAF, tagged } from "./elements";

/** One element, which goes in as it is: what's said before it, and its kind. "A text shadow" and "a list of users" aren't. */
const ELEMENT = new RegExp(
  `${START}(?:an? new|an?|another|one|new) ((?:[^\\s,.:]+ ){0,5}?)((?:text|input|search) ?(?:field|box)|input|field|drop-?down(?: (?:list|field|box))?|select(?: (?:field|box))?|button|link|heading|headline|title|image|picture|photo|badge|tag|chip|divider|separator|list|text|paragraph|card|accordion|tabs|modal|dialog|pop-?up|tooltip)` +
    `(?=$|[,:.!?]|\\s+(?:that|which|with|saying|reading|called|named|label+ed|for|to|below|under|underneath|above|after|before|next|beside|left|right|inside|into|in|on|at|here)(?![\\w-])|\\s+["“'])`,
  "i",
);

/** Whether a request asks for one element. Something in every card, say, is a change to the code there. */
export const asksElement = (text: string) => {
  const ask = text.trim().replace(/\s+/g, " ");
  if (COMPONENT.test(ask) || /\b(?:each|every|all) /i.test(ask)) return false;
  // "A card with our prices" is more than a ready-made one: that's a component to design.
  return ELEMENT.test(ask) && elementAsk(ask) !== null;
};
element.asked = asksElement;

/**
 * "Add a Save button below the table", read without the AI: what it is, what
 * it says, and where it goes. What's left over is for the AI.
 */
export type Where = { position: PlacePosition; side?: "row" | "column"; near: string };
export type ElementAsk = {
  kind: ElementKind;
  text?: string;
  /** More than its words: the AI writes it, from this. */
  request?: string;
  where?: Where;
};

const KIND: [RegExp, ElementKind][] = [
  [/^card/i, "card"],
  [/^accordion/i, "accordion"],
  [/^tabs/i, "tabs"],
  [/^(?:modal|dialog|pop)/i, "modal"],
  [/^tooltip/i, "tooltip"],
  [/^(?:drop|select)/i, "select"],
  [/field|input|box$/i, "input"],
  [/head|title/i, "heading"],
  [/button/i, "button"],
  [/link/i, "link"],
  [/image|picture|photo/i, "image"],
  [/badge|tag|chip/i, "badge"],
  [/divider|separator/i, "divider"],
  [/list/i, "list"],
  [/text|paragraph/i, "text"],
];
const WORDED = /^(?:heading|text|button|link|badge)$/;
const SAYS = /^[,:]?\s*(?:(?:that|which) (?:says|reads)|saying|reading|called|named|label+ed|with (?:the )?(?:text|label|words?)|(?=["“'\u0001]))\s*:?\s*/i;
const BESIDE = "below|under|underneath|above|beside|next to|(?:to|on) the (?:right|left) (?:side )?of|right of|left of|after|before";
const INTO = "inside(?: of)?|into|in|to|at the (?:end|bottom) of|at the (?:start|top) of|on";
const PLACE = (words: string) => new RegExp(`^(.*?)(?:^|\\s)(${words}) (?:the |my |this )?(.+)$`, "i");
/** After "called Add to cart", only what can't be part of the words is a place. */
const INTO_NAMED = "inside(?: of)?|into|in(?= (?:the|my|this) )|at the (?:end|bottom|start|top) of";
/** Words in quotes, kept whole while the rest is read. */
const QUOTED = /["“]([^"“”]+)["”]|(?<!\w)[‘']([^‘’']+)[’'](?!\w)/;
const HELD = "\u0001";
/** What's selected, or the page as a whole: no place of its own. */
const HERE = /^(?:it|this|that|here|there|page|this page|app|canvas|screen|selection|selected.*)$/i;

function placeFrom(words: string, near: string): Where {
  const w = words.toLowerCase();
  if (/left/.test(w)) return { position: "before", side: "row", near };
  if (/right|beside|next/.test(w)) return { position: "after", side: "row", near };
  if (/below|under/.test(w)) return { position: "after", side: "column", near };
  if (/above/.test(w)) return { position: "before", side: "column", near };
  if (w === "after" || w === "before") return { position: w, near };
  return { position: /start|top/.test(w) ? "inside-start" : "inside-end", near };
}

/** "with Red, Green and Blue", "with options small, medium, large": what a dropdown lists. "With icons and a search" is for the AI. */
function optionsSaid(rest: string): string[] | null {
  const [, named, list] = /^(?:with|for|of|to (?:pick|choose|select))?\s*(?:the |these )?((?:options?|choices|items|values)\b)?\s*:?\s*(.+)$/i.exec(rest) ?? [];
  if (!list) return null;
  const items = list.split(/\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+/i).map((o) => o.replace(/^["“'‘]|["”'’]$/g, "").trim()).filter(Boolean);
  const plain = items.every((o) => o.split(" ").length <= 5 && !/^(?:an?|the|its|some) /i.test(o));
  return items.length > 1 && plain && (named || items.every((o) => /^[A-Z\d]/.test(o))) ? items : null;
}

export function elementAsk(raw: string): ElementAsk | null {
  const all = raw.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  const found = ELEMENT.exec(all);
  if (!found) return null;
  const [, before, word] = found;
  const kind = KIND.find(([like]) => like.test(word))![1];
  let rest = all.slice(found[0].length).trim();
  // Only its own words, said first: a quoted place comes after "below".
  const quote = SAYS.test(rest) ? QUOTED.exec(rest) : null;
  if (quote && !new RegExp(`(?:^|\\s)(?:${BESIDE}|${INTO}) `, "i").test(rest.slice(0, quote.index))) rest = rest.replace(quote[0], HELD);
  let where: Where | undefined;
  const take = (words: string) => {
    const at = PLACE(words).exec(rest);
    // "a link to the docs" says what it opens.
    if (!at || (kind === "link" && /^to$/i.test(at[2]))) return;
    rest = at[1].trim();
    const near = at[3].replace(/^["“']|["”']$/g, "");
    if (!HERE.test(near)) where = placeFrom(at[2], near);
  };
  // "…that opens the menu in the header": only a clear "below" or "beside" is a place there.
  const does = /^(?:that|which|for)\b/i.test(rest) && !SAYS.test(rest);
  take(does ? BESIDE : SAYS.test(rest) ? `${BESIDE}|${INTO_NAMED}` : `${BESIDE}|${INTO}`);

  if (kind === "select" && !before.trim().replace(/^(?:new|simple|plain|basic|normal)$/i, "")) {
    const options = optionsSaid(rest.replace(HELD, () => quote![0]));
    if (options) return { kind, text: options.join("\n"), request: undefined, where };
  }
  const looks = before.trim().replace(/^(?:new|simple|plain|basic|normal)\b ?/i, "").replace(/ (?:new|simple|plain|basic|normal)$/i, "");
  const named = SAYS.exec(rest);
  let text = named ? rest.slice(named[0].length).replace(HELD, () => quote![1] ?? quote![2]).replace(/^["“']|["”']$/g, "").trim() : undefined;
  rest = rest.replace(HELD, () => quote![0]);
  let extra = named ? "" : rest;
  let look = looks;
  // "a Save button", but not "a blue button".
  if (!text && looks && /^(?:["“'].+["”']|[A-Z\d]\S*(?: \S+)*)$/.test(looks)) [text, look] = [looks.replace(/["“”']/g, ""), ""];
  const more = look || extra || (text && !WORDED.test(kind));
  if (isBlockKind(kind)) return more || text ? null : { kind, where };
  if (more) extra = `a ${[before.trim(), word, rest].filter(Boolean).join(" ")}`;
  return { kind, text: more ? undefined : text || undefined, request: more ? extra : undefined, where };
}

/** For what's typed in New element: its kind when it names one, and what's left for the AI. */
export const describedAs = (words: string) => elementAsk(LEAD.test(words) ? words : `add ${/^an? /i.test(words) ? "" : "a "}${words}`);

const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const joined = (s: string) => plain(s).replace(/[\s-]/g, "");
const NOUN = / (?:button|link|heading|title|field|input|text|image|badge|component|section|card|panel|list|table|part|box|area)$/i;

/** The parts of a page someone may mean with "Save changes", "the Settings section" or "the header". One, when it's clear. */
export function partsNamed(root: ParentNode, near: string): Element[] {
  const all = Array.from(root.querySelectorAll("*")).filter((e) => tagged(e) && (e as HTMLElement).getClientRects().length > 0);
  for (const name of [near, near.replace(NOUN, "")]) {
    const say = (e: Element) => [e.textContent, e.getAttribute("aria-label"), e.getAttribute("placeholder"), e.getAttribute("alt")].some((t) => plain(t) === plain(name));
    const leaf = (e: Element) => LEAF.has(e.tagName.toUpperCase());
    // The button, not the words in it or the box that only holds it.
    const says = all.filter(say).filter((e, _, same) => (leaf(e) ? !same.some((o) => o !== e && leaf(o) && o.contains(e)) : !same.some((o) => o !== e && e.contains(o))));
    const found = says.filter((e) => leaf(e) || !says.some((o) => leaf(o) && o.contains(e)));
    if (found.length) return found;
    const own = all.filter((e) => {
      const component = sourceOf(e)?.component;
      if (!component || joined(component) !== joined(name)) return false;
      for (let up = e.parentElement; up; up = up.parentElement) if (sourceOf(up)?.component === component) return false;
      return true;
    });
    if (own.length) return own;
    const tags = all.filter((e) => e.localName === plain(name) || e.getAttribute("role") === plain(name));
    if (tags.length) return tags;
  }
  return [];
}
