import fs from "node:fs";
import path from "node:path";
import { STYLE_NAME, STYLE_NAME_RULE, type DesignChange, type StyleKind } from "@point-edit/core";
import { parseCode } from "../code/checks.js";
import { whyKeep } from "../compose/users.js";
import { createScanner, readFacts, styleOfVariable } from "./scan.js";
import { isColor, opensClass, parseClass, spacingStep, styleOf, toPx, type Found } from "./styles.js";
import { MAX_FILES, projectFiles, readAppTheme, withoutComments, type AppTheme, type Definition } from "./theme.js";

/**
 * Works out a change to the design system as new file contents, writing
 * nothing. A value is replaced only where that's certain to mean the same;
 * the rest is listed. Deleting is stricter: if anything would be left without
 * its value, nothing is planned at all.
 */

export type Planned = {
  summary: string;
  files: { file: string; before: string; after: string | null }[];
  /** Worth knowing before writing. */
  notes: string[];
};

class Refused extends Error {}
const refuse = (message: string): never => {
  throw new Refused(message);
};

const VARIABLE: Record<StyleKind, string> = {
  color: "--color-",
  text: "--text-",
  weight: "--font-weight-",
  font: "--font-",
  spacing: "--spacing-",
  radius: "--radius-",
};
const CALLED: Record<StyleKind, string> = { color: "color", text: "text size", weight: "font weight", font: "font", spacing: "spacing", radius: "corner" };

/** Names Tailwind already gives a meaning of their own. */
const TAKEN: Partial<Record<StyleKind, RegExp>> = {
  color: /^(?:transparent|current|inherit|left|right|center|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|none|auto|solid|dashed|dotted|double|hidden|collapse|separate|fixed|local|scroll|cover|contain|top|bottom|repeat|[xytrblse]|inset|offset)$/,
  radius: /^(?:none|full|default|[trblse]|tl|tr|bl|br|ss|se|es|ee)$/,
  spacing: /^(?:auto|full|screen|px|min|max|fit|reverse|none|\d+(?:\.\d+)?)$/,
};

const variableOf = (kind: StyleKind, name: string) => `${VARIABLE[kind]}${name}`;
const places = (n: number) => (n === 1 ? "1 place" : `${n} places`);
const at = (use: { file: string; line: number }) => `${use.file}:${use.line}`;
const list = (items: string[], most = 5) =>
  `${items.slice(0, most).join(", ")}${items.length > most ? ` and ${items.length - most} more` : ""}`;

function checkValue(kind: StyleKind, value: string): string {
  const v = value.trim();
  const ok = {
    color: () => isColor(v),
    text: () => Boolean(toPx(v)),
    spacing: () => Boolean(toPx(v)),
    radius: () => toPx(v) !== undefined,
    weight: () => /^\d{1,4}$/.test(v) && Number(v) >= 1 && Number(v) <= 1000,
    font: () => /^[\w\s"',-]+$/.test(v) && (v.match(/"/g)?.length ?? 0) % 2 === 0 && (v.match(/'/g)?.length ?? 0) % 2 === 0,
  }[kind]();
  const example = { color: "#4f46e5 or oklch(51% 0.26 277)", text: "0.875rem or 14px", spacing: "1rem or 16px", radius: "0.5rem or 8px", weight: "600", font: '"Inter", sans-serif' }[kind];
  if (!ok || /[;{}\n]/.test(v)) refuse(`That isn't a ${CALLED[kind]} this can write. Use a value like ${example}.`);
  return v;
}

/** The style as the theme has it, whether anything uses it or not. */
function named(kind: StyleKind, name: string, theme: AppTheme): Found | null {
  if (kind === "spacing" && /^[\d.]+$/.test(name)) return spacingStep(name, theme);
  const sample = { color: "bg", text: "text", weight: "font", font: "font", spacing: "p", radius: "rounded" }[kind];
  const found = styleOf(kind === "radius" && name === "default" ? "rounded" : `${sample}-${name}`, theme);
  return found && found.kind === kind && found.name === name && found.from !== "code" ? found : null;
}

/** How to write a style where a class can't be: `var(--color-brand)`. */
function asCss(style: Found, theme: AppTheme): string {
  const variable = (name: string) => `var(${theme.prefix ? name.replace("--", `--${theme.prefix}-`) : name})`;
  if (style.kind === "spacing" && /^[\d.]+$/.test(style.name)) return `calc(${variable("--spacing")} * ${style.name})`;
  const name = variableOf(style.kind, style.name);
  return theme.values.has(name) ? variable(name) : style.value;
}

type Edit = { start: number; end: number; text: string };

/** The files being changed, each edited from the bottom up so positions stay right. */
class Drafting {
  private edits = new Map<string, Edit[]>();
  private texts = new Map<string, string>();
  constructor(private root: string) {}
  text(file: string): string {
    let text = this.texts.get(file);
    if (text === undefined) this.texts.set(file, (text = fs.readFileSync(path.join(this.root, file), "utf8")));
    return text;
  }
  edit(file: string, start: number, end: number, text: string) {
    this.edits.set(file, [...(this.edits.get(file) ?? []), { start, end, text }]);
  }
  /** Whatever was planned there gives way to this. */
  only(file: string, start: number, end: number, text: string) {
    this.edits.set(file, (this.edits.get(file) ?? []).filter((e) => e.end <= start || e.start >= end));
    this.edit(file, start, end, text);
  }
  files(): Planned["files"] {
    return [...this.edits].map(([file, edits]) => {
      const before = this.text(file);
      let after = before;
      for (const e of [...edits].sort((a, b) => b.start - a.start)) after = after.slice(0, e.start) + e.text + after.slice(e.end);
      if (!file.endsWith(".css")) {
        try {
          parseCode(after, file);
        } catch {
          refuse(`Changing ${file} would break its code, so nothing is planned.`);
        }
      }
      return { file, before, after };
    });
  }
}

/** Drafts on the canvas: they use styles and components too, but change on their own card. */
function drafts(root: string): { name: string; file: string; code: string }[] {
  const dir = path.join(root, ".point-edit", "drafts");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((f) => {
    if (!/\.[jt]sx$/.test(f)) return [];
    const code = fs.readFileSync(path.join(dir, f), "utf8");
    try {
      const details = JSON.parse(fs.readFileSync(path.join(dir, f.replace(/\.[jt]sx$/, ".json")), "utf8")) as { name?: string; file?: string };
      return [{ name: details.name ?? f, file: details.file ?? f, code }];
    } catch {
      return [{ name: f, file: f, code }];
    }
  });
}

const CODE = /\.(?:[cm]?[jt]sx?|css)$/;
/** Files that can name a class but aren't changed here. */
const OTHER = /\.(?:mdx?|html?|vue|svelte|astro|s[ac]ss|less|styl|svg|json)$/;
const WORD = /[^\s"'`<>{};,=]+/g;

/** Puts `to` (or nothing, to only look) wherever the project uses `kind` `name`. */
function swapUses(root: string, theme: AppTheme, drafting: Drafting, kind: StyleKind, name: string, to: Found | null) {
  const files = projectFiles(root, /./);
  if (files.length >= MAX_FILES) refuse(`This project has more than ${MAX_FILES.toLocaleString("en")} files, so not every use can be found.`);
  let changed = 0;
  /** Uses that stay, with why. */
  const left: string[] = [];
  /** Classes put together while the app runs, which may come to this one. */
  const built: string[] = [];
  const is = (f: Found | null | undefined) => f?.kind === kind && f.name === name;
  const mentions = (text: string) =>
    [...text.matchAll(WORD)].some((w) => is(styleOf(w[0], theme))) || [...text.matchAll(/--[\w-]+/g)].some((v) => is(styleOfVariable(v[0], theme)));

  for (const file of files) {
    const full = path.join(root, file);
    if (!CODE.test(file)) {
      if (OTHER.test(file) && !/(?:^|\/)(?:package(?:-lock)?|tsconfig[\w.-]*)\.json$/.test(file) && fs.statSync(full).size < 1_000_000 && mentions(fs.readFileSync(full, "utf8")))
        left.push(`${file} (this kind of file isn't changed from here)`);
      continue;
    }
    if (fs.statSync(full).size > 1_000_000) continue;
    const text = drafting.text(file);
    const facts = readFacts(file, text);
    if (!facts) {
      if (mentions(text)) left.push(`${file} (it doesn't parse right now)`);
      continue;
    }
    for (const c of facts.classes) {
      const parsed = parseClass(c.token, theme);
      if (!is(parsed?.found)) continue;
      if (to) drafting.edit(file, c.at, c.at + c.token.length, parsed!.swap(to));
      changed++;
    }
    for (const w of facts.written) {
      if (!is(w.found)) continue;
      // Tailwind only puts a variable in the page for stylesheets it compiles.
      const fixed = w.fixed ?? (file.endsWith(".css") && !theme.files.includes(file) ? "Tailwind doesn't process that stylesheet" : undefined);
      if (fixed) left.push(`${at(w.use)} (${fixed})`);
      else {
        if (to) drafting.edit(file, w.at, w.at + w.length, asCss(to, theme));
        changed++;
      }
    }
    for (const v of facts.variables) {
      // `--text-sm--line-height` goes with `--text-sm`, and only it knows its own.
      const extra = v.name.startsWith(`${variableOf(kind, name)}--`);
      if (!extra && !is(styleOfVariable(v.name, theme))) continue;
      const target = to && !extra ? /^var\((--[\w-]+)\)$/.exec(asCss(to, theme))?.[1] : undefined;
      if (to && !target) {
        left.push(`${at(v.use)} (it uses the variable ${v.name})`);
        continue;
      }
      if (target && v.inside === target) refuse(`${to!.name} is defined from ${name}, so it can't take its place.`);
      if (target) drafting.edit(file, v.at, v.at + v.name.length, target);
      changed++;
    }
    for (const b of facts.built) if (opensClass(b.text).includes(kind)) built.push(at(b.use));
  }
  for (const d of drafts(root)) if (mentions(d.code)) left.push(`the draft ${d.name} (change it on its card)`);
  return { changed, left, built };
}

const builtNote = (built: string[]) =>
  built.length ? [`Some class names are put together while the app runs, so check that they don't need it: ${list(built, 3)}.`] : [];

/** The definition that counts: the last one. */
const definitionOf = (theme: AppTheme, variable: string): Definition | undefined => theme.defined.filter((d) => d.name === variable).pop();

/** Writes a new variable into the theme. */
function define(theme: AppTheme, drafting: Drafting, variable: string, value: string) {
  const spot = theme.insert;
  if (!spot) return refuse('This needs Tailwind v4: no stylesheet here has @import "tailwindcss" or a @theme block.');
  const text = drafting.text(spot.file);
  if (!spot.block) {
    const end = text[spot.at] === ";" ? spot.at + 1 : spot.at;
    return drafting.edit(spot.file, end, end, `${end === spot.at ? ";" : ""}\n\n@theme {\n  ${variable}: ${value};\n}`);
  }
  const defined = theme.defined.filter((d) => d.file === spot.file && d.end <= spot.at).pop();
  const indent = (defined && /\n([ \t]*)$/.exec(text.slice(0, defined.start))?.[1]) ?? "  ";
  // After what's there (comments too); the last declaration may have no semicolon.
  const bodyEnd = text.slice(0, spot.at).trimEnd().length;
  const open = defined !== undefined && !withoutComments(text).slice(defined.end, bodyEnd).includes(";");
  if (open) drafting.edit(spot.file, defined!.end, defined!.end, ";");
  drafting.edit(spot.file, bodyEnd, spot.at, `\n${indent}${variable}: ${value};\n${/([ \t]*)$/.exec(text.slice(0, spot.at))?.[1] ?? ""}`);
}

/** Where a value can be changed in one place, or why it can't. */
export function editTarget(kind: StyleKind, name: string, theme: AppTheme): { at?: Definition; other: string[] } | string {
  const variable = variableOf(kind, name);
  if (!theme.values.has(variable)) {
    return kind === "spacing" ? "It's a multiple of Tailwind's spacing unit, so it can't be changed on its own. Replace it instead." : "It has no value in the theme to change. Replace it instead.";
  }
  const own = definitionOf(theme, variable);
  if (!own) return { other: [] };
  if (!own.raw.includes("var(")) return { at: own, other: [] };
  // `--color-primary: var(--primary)`: the value is where `--primary` is, and may differ in dark mode.
  const base = /^var\(\s*(--[\w-]+)\s*\)$/.exec(own.raw.trim())?.[1];
  const found = theme.variables.filter((d) => d.name === base);
  const main = found.filter((d) => /(?:^|,)\s*(?::root|html)\s*(?:,|$)/.test(d.under)).pop();
  if (!main || main.raw.includes("var(")) return `Its value is worked out from other variables in ${own.file}. Change it there.`;
  return { at: main, other: [...new Set(found.filter((d) => d !== main).map((d) => d.under.replace(/\s+/g, " ")))] };
}

export function planChange(root: string, change: DesignChange): Planned | { error: string } {
  try {
    return plan(root, change);
  } catch (err) {
    if (err instanceof Refused) return { error: err.message };
    throw err;
  }
}

function plan(root: string, change: DesignChange): Planned {
  if (change.do === "delete" && change.kind === "component") return deleteComponent(root, change);
  const { kind, name } = change as Exclude<DesignChange, { kind: "component" }>;
  if (!Object.hasOwn(VARIABLE, kind)) refuse("Unknown kind.");
  const theme = readAppTheme(root);
  const drafting = new Drafting(root);
  const variable = variableOf(kind, name);

  if (change.do === "create") {
    const value = checkValue(kind, change.value);
    if (!STYLE_NAME.test(name)) refuse(STYLE_NAME_RULE);
    const twin = { color: "text", text: "color", weight: "font", font: "weight" }[kind as string] as StyleKind | undefined;
    if (TAKEN[kind]?.test(name) || (twin && theme.values.has(variableOf(twin, name)))) refuse(`${name} already means something else to Tailwind. Pick another name.`);
    if (theme.values.has(variable)) refuse(`There's already a ${CALLED[kind]} called ${name}. Edit that one, or pick another name.`);
    define(theme, drafting, variable, value);
    const added: Found = { kind, name, value, px: toPx(value), from: "app" };
    if (!change.instead) return { summary: `Add the ${CALLED[kind]} ${name}`, files: drafting.files(), notes: ["Nothing uses it yet."] };
    const next = { ...theme, values: new Map(theme.values).set(variable, value), own: new Set(theme.own).add(variable) };
    const { changed, left } = swapUses(root, next, drafting, kind, change.instead, added);
    return {
      summary: `Add the ${CALLED[kind]} ${name} and use it instead of ${change.instead} in ${places(changed)}`,
      files: drafting.files(),
      notes: left.length ? [`These stay as they are: ${list(left)}.`] : [],
    };
  }

  if (change.do === "edit") {
    const value = checkValue(kind, change.value);
    const target = editTarget(kind, name, theme);
    if (typeof target === "string") return refuse(target);
    if (theme.values.get(variable) === value) refuse("That's its value already.");
    if (target.at) drafting.edit(target.at.file, target.at.valueStart, target.at.valueEnd, value);
    else define(theme, drafting, variable, value);
    const { changed, left } = swapUses(root, theme, new Drafting(root), kind, name, null);
    const total = changed + left.length;
    return {
      summary: `Change ${name} from ${theme.values.get(variable)} to ${value}`,
      files: drafting.files(),
      notes: [
        total ? `It changes ${places(total)} at once.` : "Nothing uses it yet.",
        ...(target.at ? [] : [`It's one of Tailwind's own, so your theme will override it.`]),
        ...(target.other.length ? [`Its value under ${list(target.other)} stays as it is.`] : []),
      ],
    };
  }

  // Replacing or deleting: something else of the same kind takes its place.
  const withName = change.with;
  const to = withName === undefined ? null : named(kind, withName, theme);
  if (withName !== undefined && !to) refuse(`There's no ${CALLED[kind]} called ${withName} in the theme.`);
  if (withName === name) refuse("That's the same one.");
  const lineHeight = (n: string) => kind === "text" && theme.values.has(`${variableOf(kind, n)}--line-height`);
  const notes = withName !== undefined && lineHeight(withName) && !lineHeight(name) ? [`text-${withName} also sets a line height.`] : [];

  if (change.do === "replace") {
    if (!to) return refuse("Pick what to use instead.");
    const names = [...new Set([name, ...(change.also ?? [])])];
    if (names.includes(to.name)) refuse("That's the same one.");
    const swaps = names.map((n) => swapUses(root, theme, drafting, kind, n, to));
    const changed = swaps.reduce((sum, s) => sum + s.changed, 0);
    const left = [...new Set(swaps.flatMap((s) => s.left))];
    const { built } = swaps[0];
    if (!changed) refuse(left.length ? `Nothing can be changed from here: ${list(left)}.` : `Nothing uses ${list(names)}.`);
    if (left.length) notes.push(`These stay as they are: ${list(left)}.`);
    let becomes = "";
    if (change.value !== undefined && change.value.trim() !== to.value) {
      const value = checkValue(kind, change.value);
      const target = editTarget(kind, to.name, theme);
      if (typeof target === "string") return refuse(target);
      const own = swapUses(root, theme, new Drafting(root), kind, to.name, null);
      const total = own.changed + own.left.length;
      if (target.at) drafting.only(target.at.file, target.at.valueStart, target.at.valueEnd, value);
      else define(theme, drafting, variableOf(kind, to.name), value);
      becomes = `Change ${to.name} to ${value} and use`;
      if (total) notes.push(`${to.name} changes in the ${places(total)} that already ${total === 1 ? "uses" : "use"} it.`);
      if (target.other.length) notes.push(`Its value under ${list(target.other)} stays as it is.`);
    }
    return { summary: `${becomes ? `${becomes} it` : `Use ${withName}`} instead of ${list(names)} in ${places(changed)}`, files: drafting.files(), notes: [...notes, ...builtNote(built)] };
  }

  if (change.do !== "delete") return refuse("Unknown change.");
  const own = theme.defined.filter((d) => d.name === variable || d.name.startsWith(`${variable}--`));
  if (!own.length) refuse(`${name} isn't defined in your theme, so there's nothing to delete. Replace it instead.`);
  const before = theme.defaults.get(variable);
  const { changed, left, built } = swapUses(root, theme, drafting, kind, name, to);
  // Tailwind's own value takes over, so nothing is left without one.
  const falls = before !== undefined && !to;
  if (!falls) {
    if (changed && !to) refuse(`${name} is used in ${places(changed)}. Pick what to use instead.`);
    if (left.length) refuse(`${name} is still used where it can't be changed from here: ${list(left)}. Change that first.`);
  }
  for (const d of own) {
    // With its line, when it has one to itself.
    const text = drafting.text(d.file);
    const end = text[d.end] === ";" ? d.end + 1 : d.end;
    const lead = /\n[ \t]*$/.exec(text.slice(0, d.start))?.[0].length ?? 0;
    const alone = lead > 0 && /^[ \t]*(?:\r?\n|$)/.test(text.slice(end));
    drafting.edit(d.file, alone ? d.start - lead : d.start, end, "");
  }
  return {
    summary: falls ? `Put ${name} back to Tailwind's ${before}` : `Delete ${name}${changed ? ` and use ${withName} in ${places(changed)}` : ""}`,
    files: drafting.files(),
    notes: [...notes, ...(falls ? [] : builtNote(built))],
  };
}

function deleteComponent(root: string, { name, file }: { name: string; file: string }): Planned {
  const found = createScanner(root)().components.find((c) => c.name === name && c.file === file);
  if (!found) return refuse(`${name} isn't in ${file} any more.`);
  if (found.count) refuse(`${name} is used in ${places(found.count)}: ${list(found.uses.map(at))}. Take it off the page first.`);
  const before = fs.readFileSync(path.join(root, file), "utf8");
  const keep = whyKeep(root, { file, name }, before, { file: "", code: "" }, drafts(root));
  if (keep) refuse(`${name} can't be deleted with its file: ${keep}.`);
  return { summary: `Delete ${name} and its file`, files: [{ file, before, after: null }], notes: [] };
}
