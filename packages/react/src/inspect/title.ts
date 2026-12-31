import { sourceOf } from "./componentInfo";

const KINDS: Record<string, string> = {
  a: "Link", article: "Card", aside: "Side panel", button: "Button", canvas: "Drawing", footer: "Footer", form: "Form", header: "Header", hr: "Divider",
  img: "Image", input: "Field", label: "Label", li: "List item", main: "Main part", nav: "Menu", ol: "List", p: "Text", section: "Section", select: "Dropdown",
  span: "Text", strong: "Text", svg: "Icon", table: "Table", textarea: "Field", ul: "List", video: "Video",
};

/** What an element is, in a word anyone knows. */
export function kindName(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) return "Heading";
  if (KINDS[tag]) return KINDS[tag];
  const { display, flexDirection } = getComputedStyle(el);
  if (/grid/.test(display)) return "Grid";
  if (/flex/.test(display)) return flexDirection.startsWith("column") ? "Column" : "Row";
  return "Box";
}

export type Title = { name: string; text?: string; within?: string };

/** Nothing around it is written in the same component. */
function isOuter(el: Element, component: string): boolean {
  for (let at = el.parentElement; at; at = at.parentElement) if (sourceOf(at)?.component === component) return false;
  return true;
}

/** A component by its name; anything in it by what it is, what it says, and the component it's in. */
export function titleOf(el: Element, component?: string): Title {
  // A draft of one element is that element, not the component it's kept in.
  const root = el.getRootNode();
  if ("host" in root && (root.host as Element).matches("[data-draft-element]")) component = undefined;
  if (component && isOuter(el, component)) return { name: component };
  const says = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) || /^(?:a|button)$/i.test(el.tagName);
  const text = (says ? el.textContent! : (el.getAttribute("aria-label") ?? el.getAttribute("alt") ?? el.getAttribute("placeholder") ?? "")).replace(/\s+/g, " ").trim();
  return { name: kindName(el), text: text ? (text.length > 40 ? `${text.slice(0, 39)}…` : text) : undefined, within: component };
}
