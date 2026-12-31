import type * as t from "@babel/types";
import type { CodeCheck } from "@point-edit/core";
import { BLOCKS, projectKits, readKit } from "../design/kits.js";
import { sharedPackages } from "../design/shared.js";
import { exportKind } from "../compose/place.js";
import { partsFor, patternsFor } from "./patterns.js";
import { perFile, projectGraph, type SourceFile } from "../graph/graph.js";
import { parseCode, walk } from "./checks.js";

/**
 * Whether new code writes out something the project has a component for. Which
 * component does which job is read from how the project itself does it: a
 * library or a component is never known by where it's from, only by a general
 * word such as "Button". Without a clear habit there is no rule.
 */

type Job = {
  /** As said to the AI: "a plain <button>". */
  what: string;
  /** For the rule: "buttons". */
  many: string;
  /** Names a component for it has, the likeliest first. */
  is: RegExp[];
  /** Put together from several elements with ARIA. Then a library that has it counts, though the project hasn't used that part yet. */
  built?: true;
};
const JOBS = {
  button: { what: "<button>", many: "buttons", is: [/^Button$/, /^IconButton$/] },
  input: { what: "<input>", many: "text fields", is: [/^Input$/, /^Text(?:Input|Field)$/] },
  textarea: { what: "<textarea>", many: "long text fields", is: [/^Text[Aa]rea$/] },
  select: { what: "<select>", many: "selects", is: [/^Select$/, /^NativeSelect$/], built: true },
  dialog: { what: "dialog", many: "dialogs", is: [/^Dialog$/, /^Modal$/, /^AlertDialog$/, /^Drawer$/, /^Sheet$/], built: true },
  menu: { what: "menu", many: "menus", is: [/^DropdownMenu$/, /^Dropdown$/, /^Menu$/], built: true },
  switch: { what: "switch", many: "switches", is: [/^Switch$/], built: true },
  tabs: { what: "tab list", many: "tabs", is: [/^Tabs$/], built: true },
  accordion: { what: "accordion", many: "sections that open and close", is: [/^Accordion$/, /^Collapsible$/, /^Collapse$/, /^Disclosure$/], built: true },
  tooltip: { what: "tooltip", many: "tooltips", is: [/^Tooltip$/], built: true },
  slider: { what: "slider", many: "sliders", is: [/^Slider$/, /^RangeSlider$/], built: true },
  progress: { what: "progress bar", many: "progress bars", is: [/^Progress(?:Bar)?$/, /^LinearProgress$/], built: true },
  checkbox: { what: "checkbox", many: "checkboxes", is: [/^Checkbox$/], built: true },
  radio: { what: "radio group", many: "radio choices", is: [/^RadioGroup$/, /^Radio$/], built: true },
  combobox: { what: "search with suggestions", many: "searches with suggestions", is: [/^Combobox$/, /^Command$/, /^Autocomplete$/], built: true },
  carousel: { what: "carousel", many: "carousels", is: [/^Carousel$/], built: true },
  breadcrumb: { what: "breadcrumb", many: "breadcrumbs", is: [/^Breadcrumbs?$/], built: true },
  pagination: { what: "pagination", many: "page numbers", is: [/^Pagination$/], built: true },
  skeleton: { what: "loading placeholder", many: "loading placeholders", is: [/^Skeleton$/], built: true },
  date: { what: "date picker", many: "dates", is: [/^DatePicker$/, /^Calendar$/, /^DateInput$/], built: true },
  table: { what: "<table>", many: "tables", is: [/^Table$/] },
  // A `FormLabel` often works only inside its own field.
  label: { what: "<label>", many: "labels", is: [/^Label$/] },
} satisfies Record<string, Job>;
type JobName = keyof typeof JOBS;
const NAMES = Object.keys(JOBS) as JobName[];
const jobOf = (component: string) => NAMES.find((j) => JOBS[j].is.some((r) => r.test(component)));

const ROLES: Record<string, JobName> = { dialog: "dialog", alertdialog: "dialog", menu: "menu", switch: "switch", tablist: "tabs", tooltip: "tooltip", slider: "slider", progressbar: "progress", radiogroup: "radio", combobox: "combobox", listbox: "select", grid: "date" };
const TYPES: Record<string, JobName> = { checkbox: "checkbox", radio: "radio", range: "slider", date: "date" };
const TAGS: Record<string, JobName> = { textarea: "textarea", select: "select", table: "table", dialog: "dialog", details: "accordion", progress: "progress" };
/** What a `<nav>` or a `<section>` says it is. */
const SAID: [RegExp, JobName][] = [[/^breadcrumbs?$/i, "breadcrumb"], [/^(?:pagination|pages)$/i, "pagination"], [/^carousel$/i, "carousel"]];
const TYPED = /^(?:text|search|email|password|tel|url|number)$/;
/** A button around these is an area to click, such as a card. */
const AREA = /^(?:div|img|picture|video|h[1-6]|p|ul|ol|section|article)$/;
/** How much of a project has to go one way before it's a habit, and how often it has to have been done at all. */
const HABIT = 0.8;
const LEAST = 3;

type Plain = { job: JobName; line: number; tag: string; whole: string };

/** The plain elements in a file that a component could stand for. */
function plainIn(ast: t.File, code: string): Plain[] {
  const out: Plain[] = [];
  const loading = /skeleton|placeholder|loading/i.test(code);
  walk(ast, (node) => {
    if (node.type !== "JSXElement" || node.openingElement.name.type !== "JSXIdentifier") return;
    const { openingElement: open } = node;
    const name = (open.name as t.JSXIdentifier).name;
    if (!/^[a-z]/.test(name)) return;
    // What it gets from elsewhere can be anything, its role too.
    if (open.attributes.some((a) => a.type === "JSXSpreadAttribute")) return;
    const given = new Map(open.attributes.flatMap((a): [string, string | undefined][] =>
      a.type === "JSXAttribute" ? [[String(a.name.name), a.value?.type === "StringLiteral" ? a.value.value : undefined]] : []));
    const inside = (test: (tag: string) => boolean) => {
      let found = false;
      walk(node.children, (n) => {
        if (n.type === "JSXOpeningElement" && test(n.name.type === "JSXIdentifier" ? n.name.name : "X")) found = true;
      });
      return found;
    };
    let job: JobName | undefined;
    const said = given.get("aria-roledescription") ?? (name === "nav" ? given.get("aria-label") : undefined);
    if (given.has("role") && ROLES[given.get("role") ?? ""]) job = ROLES[given.get("role") ?? ""];
    else if (said && SAID.some(([is]) => is.test(said))) job = SAID.find(([is]) => is.test(said))![1];
    else if (given.has("role")) job = undefined;
    else if (name === "button") job = inside((tag) => AREA.test(tag)) ? undefined : "button";
    else if (name === "input") job = !given.has("type") || TYPED.test(given.get("type") ?? "") ? "input" : TYPES[given.get("type") ?? ""];
    // Around a control it's that control's own text, not a field's label.
    else if (name === "label") job = inside((tag) => /^[A-Z]|^(?:input|select|textarea|button)$/.test(tag)) ? undefined : "label";
    else job = TAGS[name];
    // A dot that pulses to say "live" isn't a placeholder.
    if (!job && loading && /\banimate-pulse\b/.test(code.slice(open.start!, open.end!))) job = "skeleton";
    if (job) out.push({ job, line: node.loc!.start.line, tag: code.slice(open.start!, open.end!), whole: code.slice(node.start!, node.end!) });
  });
  return out;
}

/** A file with such a component of its own, or in the folder for them, is where plain elements belong. */
const makesThem = (file: string, defines: Iterable<string>) => BLOCKS.test(file) || [...defines].some((d) => jobOf(d));

const plainOf = perFile(({ file, code, facts }: SourceFile) =>
  /\.[jt]sx$/.test(file) && !makesThem(file, facts.defines.keys()) ? plainIn(parseCode(code, file), code) : []);

export type Habit = { names: string[]; from?: string; uses: number; /** From the project, not from a library. */ own?: true };

/** For each job, the project's component for it. Only where it has a clear habit. */
export function reuseHabits(root: string): Map<JobName, Habit> {
  const graph = projectGraph(root);
  const plain = new Map<JobName, number>();
  const used = new Map<JobName, Map<string, { name: string; uses: number }>>();
  for (const file of graph.files.values()) {
    try {
      for (const p of plainOf(file)) plain.set(p.job, (plain.get(p.job) ?? 0) + 1);
    } catch { /* a file being edited may be incomplete */ }
  }
  const kits = projectKits(root);
  const packages = new Set([...kits, ...sharedPackages(root).map((p) => p.name)]);
  for (const e of graph.edges) {
    if (e.kind !== "renders" || !e.to || makesThem(e.file, graph.files.get(e.file)!.facts.defines.keys())) continue;
    const name = e.name.split(".")[0];
    const job = jobOf(name);
    // An icon can be called Menu too.
    if (e.to.startsWith("pkg:") && !packages.has(e.to.slice(4).split("#")[0])) continue;
    // Its parts, `Menu.Item`, aren't more menus.
    if (!job || (e.name.includes(".") && !/\.Root$/.test(e.name))) continue;
    const place = e.to.replace(/^(pkg:[^#]*)#.*/, `$1#${name}`);
    const all = used.get(job) ?? new Map<string, { name: string; uses: number }>();
    all.set(place, { name, uses: (all.get(place)?.uses ?? 0) + 1 });
    used.set(job, all);
  }
  const habits = new Map<JobName, Habit>();
  for (const [job, all] of used) {
    const uses = [...all.values()].reduce((sum, u) => sum + u.uses, 0);
    if (uses < LEAST || uses / (uses + (plain.get(job) ?? 0)) < HABIT) continue;
    const [place, { name }] = [...all].sort(([, a], [, b]) => b.uses - a.uses)[0];
    habits.set(job, { names: [name], uses, from: place.startsWith("pkg:") ? place.slice(4).split("#")[0] : place.split("#")[0] });
  }
  // What a library the project is built with has, for what's laborious to build. Not if the project does it by hand.
  const open = NAMES.filter((j) => (JOBS[j] as Job).built && !habits.has(j) && !plain.get(j) && !used.has(j));
  if (!open.length) return habits;
  const own = new Set([...graph.nodes.values()].filter((n) => n.kind === "component").map((n) => n.name));
  // What's in the project's own folder for building blocks counts as well, used before or not.
  const blocks = [...graph.files.values()].filter((f) => BLOCKS.test(f.file));
  for (const job of open)
    for (const is of JOBS[job].is)
      for (const f of blocks)
        for (const name of f.facts.defines.keys()) {
          if (!is.test(name) || !exportKind(f.code, f.file, name)) continue;
          const names = habits.get(job)?.names ?? [];
          if (!names.includes(name)) habits.set(job, { names: [...names, name], uses: 0, from: f.file, own: true });
        }
  for (const kit of kits) {
    const has = readKit(root, kit, () => [], () => "")?.names ?? [];
    for (const job of open) {
      const names = JOBS[job].is.flatMap((r) => has.filter((n) => r.test(n) && !own.has(n)));
      if (names.length && !habits.has(job)) habits.set(job, { names, uses: 0, from: kit });
    }
  }
  return habits;
}

/** For the prompt, so it's right the first time. */
export function reuseRule(root: string): string {
  const said = [...reuseHabits(root)].filter(([, h]) => h.uses).map(([job, h]) => `${h.names[0]} for ${JOBS[job].many}`);
  return said.length ? `This project has its own way for these, so don't write plain elements for them: ${said.join(", ")}.` : "";
}

/** What's in `after` and wasn't in `before`. An element whose look or text changed isn't a new one. */
function added(before: Plain[], after: Plain[]): Plain[] {
  const extra = NAMES.flatMap((job) => {
    let old = before.filter((p) => p.job === job);
    let now = after.filter((p) => p.job === job);
    const text = (p: Plain) => p.whole.slice(p.tag.length);
    for (const same of [(a: Plain, b: Plain) => a.whole === b.whole, (a: Plain, b: Plain) => a.tag === b.tag, (a: Plain, b: Plain) => text(a) === text(b)]) {
      now = now.filter((p) => {
        const i = old.findIndex((o) => same(o, p));
        if (i < 0) return true;
        old = old.filter((_, n) => n !== i);
        return false;
      });
    }
    return now.slice(old.length);
  });
  return extra.sort((a, b) => a.line - b.line);
}

const ASKED = /\b(?:plain|native|raw|unstyled)\b|\bHTML\b|<\/?[a-z]+>/;

/** Plain elements a change adds where the project has a component, each with what to use instead. `importOf`: how this file would import it. */
export function reuseFindings(root: string, { file, before, after, request }: { file: string; before: string; after: string; request: string }, importOf: (name: string) => string | undefined = () => undefined): string[] | null {
  // Asked for by name.
  if (ASKED.test(request)) return null;
  let news: Plain[];
  try {
    const defines = [...after.matchAll(/\b(?:function|const|class)\s+([A-Z]\w*)/g)].map(([, name]) => name);
    if (makesThem(file, defines)) return null;
    news = added(before ? plainIn(parseCode(before, file), before) : [], plainIn(parseCode(after, file), after));
  } catch {
    return null;
  }
  const habits = reuseHabits(root);
  if (!habits.size) return null;
  return news.flatMap(({ job, line }) => {
    const habit = habits.get(job);
    if (!habit) return [];
    const { what } = JOBS[job];
    // A drawer that was asked for is a Drawer, before it's a Dialog.
    const meant = patternsFor(request).flatMap((p) => partsFor(p, habit.names));
    const names = [...new Set([...meant, ...habit.names])].slice(0, 3).map((n) => `\`${n}\``).join(" or ");
    const line1 = habit.names.length === 1 ? importOf(habit.names[0]) : undefined;
    const how = line1 ? ` (${line1.replace(/;$/, "")})` : habit.from ? ` from "${habit.from}"` : "";
    const why = habit.uses ? `The project uses ${names}${how} for ${JOBS[job].many}, ${habit.uses} times.` : habit.own ? `The project has its own ${names}${line1 ? how : ""}.` : `The project's component library has ${names}${how}.`;
    return [`Line ${line} adds a ${what.startsWith("<") ? `plain ${what}` : `hand-built ${what}`}. ${why}`];
  }).slice(0, 8);
}

/** What the AI is asked, once. It may be right that what the project has can't do it. */
export const reuseRequest = (found: string[]) =>
  `It works, but it does things its own way where the project has one:\n${found.map((f) => `- ${f}`).join("\n")}\nUse what the project has. Keep your own way only where that can't do what the request needs.`;

export const reuseCheck = (found: string[]): CodeCheck => ({
  id: "reuse", label: "Fits your project", status: found.length ? "skipped" : "pass", problems: [], ...(found.length && { advice: found }),
});

/** Import lines by component, out of the catalog's `Name(props) — import …`. */
export const importsIn = (catalog: string[]) => (name: string) => catalog.find((l) => l.startsWith(`${name}(`))?.split("\n")[0].split(" — ").at(-1);
