import { readAppTheme } from "../design/theme.js";
import { perFile, projectGraph, type SourceFile } from "../graph/graph.js";
import { ELEMENT_TEMPLATES } from "./elements.js";
import type { ElementKind } from "@point-edit/core";
import { readUi } from "./brief.js";

/**
 * What a new element looks like when there's nothing like it to copy: our
 * default classes, in the colors the project's own theme has for the same job.
 * Colors are known by general words such as "primary" or "border".
 */
const ROLES = {
  text: ["foreground", "text", "content", "ink", "fg", "on-background", "on-surface", "base-content", "text-primary", "text-default"],
  muted: ["muted-foreground", "foreground-muted", "text-muted", "text-secondary", "fg-muted", "content-muted", "ink-muted", "on-surface-variant"],
  surface: ["card", "surface", "background", "bg", "base-100"],
  soft: ["muted", "secondary", "surface-muted", "surface-variant", "background-muted", "subtle", "base-200"],
  border: ["border", "line", "outline-variant", "divider", "base-300"],
  primary: ["primary", "brand", "accent"],
  onPrimary: ["primary-foreground", "on-primary", "primary-content", "brand-foreground", "on-brand", "accent-foreground"],
};
type Role = keyof typeof ROLES;

/** Colors the project's classes use by name. A theme can be in a config file or a package, where it isn't read. */
const usedIn = perFile(({ file, code }: SourceFile) => (/\.[jt]sx$/.test(file) ? [...code.matchAll(/[\s"'`:](?:bg|text|border)-([a-z][a-z-]*(?:-\d{3})?)(?=[\s"'`/])/g)].map(([, name]) => name) : []));

/** The theme's names for these jobs. A color with steps counts by a strong one: `brand-600`. */
function rolesOf(root: string): Partial<Record<Role, string>> {
  const { own } = readAppTheme(root);
  const used = new Set([...projectGraph(root).files.values()].flatMap((f) => usedIn(f)));
  const find = (names: string[]) => {
    for (const n of names) for (const name of [n, `${n}-600`, `${n}-500`]) if (own.has(`--color-${name}`) || used.has(name)) return name;
  };
  return Object.fromEntries((Object.keys(ROLES) as Role[]).flatMap((r) => {
    const name = find(ROLES[r]);
    return name ? [[r, name]] : [];
  }));
}

/** Our default classes, in the project's own colors where it has them. */
export function inTheme(root: string, classes: string): string {
  const has = rolesOf(root);
  // White words belong on the color they were written for.
  const filled = /(?:^|\s)bg-slate-900(?:\s|$)/.test(classes) && has.primary && has.onPrimary;
  const swap = (c: string): string => {
    if (c === "bg-slate-900") return filled ? `bg-${has.primary}` : c;
    if (c === "text-white") return filled ? `text-${has.onPrimary}` : c;
    if (c === "hover:bg-slate-700") return filled ? "hover:opacity-90" : c;
    if (/^text-slate-(?:9|8|7)00$/.test(c)) return has.text ? `text-${has.text}` : c;
    if (/^text-slate-[56]00$/.test(c)) return has.muted ? `text-${has.muted}` : c;
    if (c === "text-indigo-600") return has.primary ? `text-${has.primary}` : c;
    if (c === "bg-white") return has.surface ? `bg-${has.surface}` : c;
    if (c === "bg-slate-100") return has.soft && has.text ? `bg-${has.soft}` : c;
    if (/^(?:border|divide)-slate-[23]00$/.test(c)) return has.border ? `${c.split("-")[0]}-${has.border}` : c;
    return c;
  };
  return classes.split(/\s+/).filter(Boolean).map(swap).join(" ");
}

const COLORED = /(?:slate|indigo|white)/;
/** Whether these are our defaults, maybe with a place of their own, and not a look the project has. */
export const isDefaultLook = (kind: ElementKind, classes: string) => {
  const own = classes.split(/\s+/);
  const colors = ELEMENT_TEMPLATES[kind].className.split(" ").filter((c) => COLORED.test(c));
  return colors.length > 0 && colors.every((c) => own.includes(c));
};

/** Classes that say how something looks, not where it is, how wide, or how what's in it is laid out. */
const LOOK = /^(?:(?:dark|hover|focus|focus-visible|active|disabled):)*(?:bg|border|rounded|shadow|ring|text(?!-(?:left|right|center|justify|start|end)$)|font|tracking|leading|p|px|py|opacity|transition|duration|from|via|to|backdrop-blur|outline)(?:-|$)/;
export const lookOnly = (classes: string) => classes.split(/\s+/).filter((c) => LOOK.test(c)).join(" ");

/** The look most of the project's cards share: a box with corners, an edge or a shadow, and room inside. */
function cardOf(root: string): string | undefined {
  const seen = new Map<string, number>();
  for (const { file, code } of projectGraph(root).files.values()) {
    if (!/\.[jt]sx$/.test(file)) continue;
    for (const [, classes] of code.matchAll(/<(?:section|article|div|li)\b[^<>]*?\bclassName="([^"]{1,300})"/g)) {
      const own = classes.split(/\s+/);
      const is = (r: RegExp) => own.some((c) => r.test(c));
      if (!is(/^rounded/) || !is(/^(?:border|shadow|ring)(?:-|$)/) || !is(/^p-(?:[4-9]|1\d|\[)/) || is(/^(?:absolute|fixed|hidden|sticky|border-dashed)$/)) continue;
      // One with a color of its own says something, such as a warning.
      if (own.some((c) => /^(?:bg|border)-(?:red|rose|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink)-/.test(c))) continue;
      const look = lookOnly(classes);
      seen.set(look, (seen.get(look) ?? 0) + 1);
    }
  }
  return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export type Tone = { card: string; heading: string; text: string; muted: string; button: string; edge: string; divide: string };
/** What a block of several elements is made to look like here. */
export function toneOf(root: string): Tone {
  const { controls } = readUi(root);
  const button = controls.get("button");
  const filled = button && /(?:^|\s)(?:bg|border)/.test(button) ? lookOnly(button) : undefined;
  return {
    card: cardOf(root) ?? inTheme(root, "rounded-xl border border-slate-200 bg-white p-5"),
    heading: inTheme(root, "font-semibold text-slate-900"),
    text: inTheme(root, "text-slate-900"),
    muted: inTheme(root, "text-sm text-slate-600"),
    button: filled ?? inTheme(root, ELEMENT_TEMPLATES.button.className),
    edge: inTheme(root, "border border-slate-200"),
    divide: inTheme(root, "divide-y divide-slate-200"),
  };
}
