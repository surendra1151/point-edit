import { attribute } from "./literals.js";
import { ELEMENT_KINDS, isLayoutKind, type ElementKind, type ElementSpec } from "@point-edit/core";

/**
 * New elements from the canvas palette, written as JSX with no AI. The class
 * list comes from a similar element on the page when the overlay found one
 * (so a new button looks like your buttons), else from these defaults.
 */

type Template = {
  tag: string;
  className: string;
  text?: string;
  attrs?: string;
  children?: string;
  /** The same layout where the project has no Tailwind. */
  style?: string;
};

const PLACEHOLDER_IMAGE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='180'%3E%3Crect width='100%25' height='100%25' fill='%23e2e8f0'/%3E%3C/svg%3E";

export const ELEMENT_TEMPLATES: Record<ElementKind, Template> = {
  heading: { tag: "h2", className: "text-xl font-semibold text-slate-900", text: "New heading" },
  text: { tag: "p", className: "text-sm text-slate-600", text: "New text. Say what this part is about." },
  button: {
    tag: "button",
    attrs: 'type="button"',
    className: "rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700",
    text: "New button",
  },
  link: { tag: "a", attrs: 'href="#"', className: "text-sm font-medium text-indigo-600 hover:underline", text: "New link" },
  input: {
    tag: "input",
    attrs: 'type="text" aria-label="New field" placeholder="Type here"',
    className: "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm",
  },
  select: {
    tag: "select",
    attrs: 'aria-label="New dropdown"',
    className: "w-48 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm",
    text: "First option\nSecond option\nThird option",
  },
  image: {
    tag: "img",
    attrs: `src="${PLACEHOLDER_IMAGE}" alt="Placeholder image" width={320} height={180}`,
    className: "h-auto max-w-full rounded-lg",
  },
  badge: {
    tag: "span",
    className: "inline-flex w-fit items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700",
    text: "New",
  },
  divider: { tag: "hr", className: "border-slate-200" },
  list: {
    tag: "ul",
    className: "list-disc space-y-1 pl-5 text-sm text-slate-600",
    children: "<li>First item</li><li>Second item</li>",
  },
  box: { tag: "div", className: "min-h-16 rounded-lg border border-dashed border-slate-300 p-4", text: "New box" },
  // Tall enough to drop into while they're empty.
  row: {
    tag: "div",
    className: "flex min-h-16 flex-wrap items-center gap-4",
    style: '{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16, minHeight: 64 }',
  },
  column: {
    tag: "div",
    className: "flex min-h-16 flex-col gap-4",
    style: '{ display: "flex", flexDirection: "column", gap: 16, minHeight: 64 }',
  },
  grid: {
    tag: "div",
    className: "grid min-h-16 gap-4 sm:grid-cols-2",
    style: '{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap: 16, minHeight: 64 }',
  },
  section: {
    tag: "section",
    className: "flex min-h-32 flex-col gap-4 px-4 py-8",
    style: '{ display: "flex", flexDirection: "column", gap: 16, minHeight: 128, padding: "32px 16px" }',
  },
  // Written by blocks.ts.
  card: { tag: "div", className: "" },
  accordion: { tag: "div", className: "" },
  tabs: { tag: "div", className: "" },
  modal: { tag: "div", className: "" },
  tooltip: { tag: "span", className: "" },
};

const LABEL: Record<ElementKind, string> = {
  heading: "heading",
  text: "text",
  button: "button",
  link: "link",
  input: "field",
  select: "dropdown",
  image: "image",
  badge: "badge",
  divider: "divider",
  list: "list",
  box: "box",
  row: "row",
  column: "column",
  grid: "grid",
  section: "section",
  card: "card",
  accordion: "accordion",
  tabs: "tabs",
  modal: "modal",
  tooltip: "tooltip",
};
export const elementLabel = (kind: ElementKind) => LABEL[kind];

/** Characters a class list can hold (Tailwind's arbitrary values included); quotes and braces can't sneak in. */
const cleanClass = (value: string) =>
  value
    .replace(/[^\w\s\-:/[\].%#(),!&>=~+*@']/g, "")
    .replace(/'/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);

/** Names a build makes up (CSS-in-JS, CSS modules): copied into code they'd mean nothing, or change with the next build. */
const GENERATED = /^(?:(?:css|sc|emotion|jsx|jss)-[\w-]+|_[\w-]+_[\da-z]{4,}(?:_\d+)?|(?=[a-z]+\d+[a-z])[a-z\d]{6,9})$/i;

const written = (value: string) =>
  cleanClass(value)
    .split(" ")
    .filter((c) => !GENERATED.test(c))
    .join(" ");

/** Text as a JSX child: no braces or angle brackets, so it stays text. */
const cleanText = (value: string) =>
  value
    .replace(/[{}<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

const optionsOf = (text: string) => text.split("\n").map(cleanText).filter(Boolean).slice(0, 50);
/** Words as a JSX child. What would mean something there goes in as a string. */
export const jsxText = (text: string) => (/[{}<>&]/.test(text) ? `{${JSON.stringify(text)}}` : text);
/** One of a dropdown's options. */
export const optionJsx = (text: string, value?: string) => `<option${value === undefined ? "" : ` ${attribute("value", value)}`}>${jsxText(text)}</option>`;

/** The words a new element starts with. */
export const elementText = (spec: ElementSpec) =>
  spec.kind === "select" ? (optionsOf(spec.text ?? "").length ? optionsOf(spec.text!) : optionsOf(ELEMENT_TEMPLATES.select.text!)).join("\n") :
  (spec.text != null && cleanText(spec.text)) || (ELEMENT_TEMPLATES[spec.kind].text ?? "");

export function isElementSpec(value: unknown): value is ElementSpec {
  const v = value as ElementSpec | null;
  return Boolean(v && typeof v === "object" && (ELEMENT_KINDS as readonly string[]).includes(v.kind));
}

/** The JSX for a new element. */
export function elementJsx(spec: ElementSpec, tailwind = true): string {
  const t = ELEMENT_TEMPLATES[spec.kind];
  const tag = spec.kind === "heading" && /^h[1-6]$/.test(spec.tag ?? "") ? spec.tag! : t.tag;
  const className = spec.className != null ? written(spec.className) : t.className;
  const style = !tailwind && t.style ? `style={${t.style}}` : "";
  const attrs = [t.attrs, className ? `className="${className}"` : "", style].filter(Boolean).join(" ");
  const open = `<${tag}${attrs ? ` ${attrs}` : ""}`;
  if (tag === "input" || tag === "img" || tag === "hr") return `${open} />`;
  // Closed apart from its opening tag, so what's dropped in has a line to go on.
  if (isLayoutKind(spec.kind)) return `${open}></${tag}>`;
  if (spec.kind === "select") return `${open}>${elementText(spec).split("\n").map((o) => optionJsx(o)).join("")}</${tag}>`;
  if (t.children) return `${open}>${t.children}</${tag}>`;
  return `${open}>${elementText(spec)}</${tag}>`;
}

/** A draft of one element: a component that shows only it. */
export const elementComponent = (name: string, jsx: string, importText?: string) => `${importText ? `${importText}\n\n` : ""}export default function ${name}() {
  return (
    ${jsx}
  );
}
`;

/** Code for a blank component: one empty container to drop elements into (it has a size, so you can see it and drop on it). */
export function blankComponent(name: string, tailwind = true): string {
  const look = tailwind
    ? 'className="flex min-h-40 flex-col gap-4 rounded-xl border border-dashed border-slate-300 bg-white p-6"'
    : 'style={{ display: "flex", flexDirection: "column", gap: 16, minHeight: 160, padding: 24, border: "1px dashed #cbd5e1" }}';
  return `export default function ${name}() {
  return (
    <section ${look}>
    </section>
  );
}
`;
}
