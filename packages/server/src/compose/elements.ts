import { ELEMENT_KINDS, type ElementKind, type ElementSpec } from "@point-edit/core";

/**
 * New elements from the canvas palette, written as JSX with no AI. The class
 * list comes from a similar element on the page when the overlay found one
 * (so a new button looks like your buttons), else from these defaults.
 */

type Template = { tag: string; className: string; text?: string; attrs?: string; children?: string };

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
};

const LABEL: Record<ElementKind, string> = {
  heading: "heading",
  text: "text",
  button: "button",
  link: "link",
  input: "field",
  image: "image",
  badge: "badge",
  divider: "divider",
  list: "list",
  box: "box",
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

/** The words a new element starts with. */
export const elementText = (spec: ElementSpec) =>
  (spec.text != null && cleanText(spec.text)) || (ELEMENT_TEMPLATES[spec.kind].text ?? "");

export function isElementSpec(value: unknown): value is ElementSpec {
  const v = value as ElementSpec | null;
  return Boolean(v && typeof v === "object" && (ELEMENT_KINDS as readonly string[]).includes(v.kind));
}

/** The JSX for a new element. */
export function elementJsx(spec: ElementSpec): string {
  const t = ELEMENT_TEMPLATES[spec.kind];
  const tag = spec.kind === "heading" && /^h[1-6]$/.test(spec.tag ?? "") ? spec.tag! : t.tag;
  const className = spec.className != null ? written(spec.className) : t.className;
  const attrs = [t.attrs, className ? `className="${className}"` : ""].filter(Boolean).join(" ");
  const open = `<${tag}${attrs ? ` ${attrs}` : ""}`;
  if (tag === "input" || tag === "img" || tag === "hr") return `${open} />`;
  if (t.children) return `${open}>${t.children}</${tag}>`;
  return `${open}>${elementText(spec)}</${tag}>`;
}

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
