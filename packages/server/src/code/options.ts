import type * as t from "@babel/types";
import type * as TS from "typescript";
import type { CodeCheck, OptionChange } from "@point-edit/core";
import { projectGraph } from "../graph/graph.js";
import { fileOpener, parseCode, projectRequire, walk } from "./checks.js";

/**
 * Style changes to a component that a library draws. Its styles aren't in the
 * project, but the component takes options that set them. Which ones is read
 * from the library's own types and from how the project already uses it, so
 * nothing here knows any library.
 */

export const OPTION_RULES = `This request is a style change the user already made and kept on the running page, on one component that a library draws. Write it with that component's own options.
A. Change only attributes in that one opening tag. No other line, no import, no children. Keep every attribute that is there; you may change the value of one that sets the look.
B. Afterwards the element must come to exactly the wanted values. The page is measured after writing.
C. Choose in this order: an option with a named choice that is said here to come to exactly the wanted value; an option that takes the exact value, written as given; the library's style object, if it lists one; React's \`style\` only when nothing else can.
D. An option that also changes looks nobody asked about is wrong. For more padding, \`size="lg"\` is wrong when it also makes the text bigger; an option for the padding alone is right.
E. Use only options listed for the component, spelled as listed. Never guess one from another library, and never guess what a name such as \`teal.600\` comes to: when its value isn't given here, write the exact value.`;

const camel = (property: string) => property.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());

type Tag = { node: t.JSXOpeningElement; name: string };

const nameOf = (name: t.JSXOpeningElement["name"]): string =>
  name.type === "JSXIdentifier" ? name.name : name.type === "JSXMemberExpression" ? `${nameOf(name.object)}.${name.property.name}` : `${name.namespace.name}:${name.name.name}`;

function tagsIn(code: string, file: string): Tag[] {
  const tags: Tag[] = [];
  walk(parseCode(code, file).program, (node) => {
    if (node.type === "JSXOpeningElement") tags.push({ node, name: nameOf(node.name) });
  });
  return tags;
}

type Spot = { file: string; line: number; column: number };

/** The opening tag at a place, when it's still the component the change was made to. */
export function tagAt(code: string, { file, line, column }: Spot, tag: string): Tag | undefined {
  return tagsIn(code, file).find(({ node, name }) => name === tag && node.loc?.start.line === line && node.loc.start.column + 1 === column);
}

/** Values that are only a look: written out, or an object or list of such. */
function isLook(value: t.Node | null | undefined): boolean {
  if (!value) return true;
  if (value.type === "JSXExpressionContainer") return isLook(value.expression);
  if (value.type === "UnaryExpression") return isLook(value.argument);
  return ["StringLiteral", "NumericLiteral", "BooleanLiteral", "ObjectExpression", "ArrayExpression", "TemplateLiteral"].includes(value.type);
}

const keyOf = (a: t.JSXAttribute) => (a.name.type === "JSXIdentifier" ? a.name.name : `${a.name.namespace.name}:${a.name.name.name}`);

/** Not one line outside the tag may change, and what the component does has to stay. */
export function optionCheck(before: string, after: string, spot: Spot, tag: string): CodeCheck {
  const problems: string[] = [];
  const was = tagAt(before, spot, tag);
  const now = tagAt(after, spot, tag);
  if (!was || !now) problems.push(`<${tag}> at line ${spot.line} must stay where it is, with the same name.`);
  else {
    const text = (code: string, node: t.Node) => code.slice(node.start!, node.end!);
    if (before.slice(0, was.node.start!) !== after.slice(0, now.node.start!) || before.slice(was.node.end!) !== after.slice(now.node.end!))
      problems.push(`Something outside the opening <${tag}> tag on line ${spot.line} changed. Only attributes inside that tag may.`);
    const attributes = (list: Tag) => list.node.attributes.filter((a) => a.type === "JSXAttribute");
    const spreads = (code: string, list: Tag) => list.node.attributes.filter((a) => a.type === "JSXSpreadAttribute").map((a) => text(code, a)).join();
    if (spreads(before, was) !== spreads(after, now)) problems.push("A {...spread} in the tag was added, changed or removed. Leave those as they are.");
    const kept = new Map(attributes(now).map((a) => [keyOf(a), a]));
    if (kept.size !== attributes(now).length) problems.push("An attribute is there twice. Change the one that's there.");
    const had = new Map(attributes(was).map((a) => [keyOf(a), a]));
    for (const [name, a] of had) {
      const next = kept.get(name);
      if (!next) problems.push(`\`${name}\` was removed. Keep every attribute.`);
      else if (text(before, a) !== text(after, next) && !(isLook(a.value) && isLook(next.value)))
        problems.push(`\`${name}\` is worked out in code, so leave it as it is.`);
    }
    for (const [name, a] of kept)
      if (!had.has(name) && /^(?:on[A-Z]|aria-|data-|key$|ref$|id$|children$|dangerously)/.test(name)) problems.push(`\`${text(after, a)}\` isn't about the look. Leave it out.`);
  }
  return { id: "options", label: "Only its options", status: problems.length ? "fail" : "pass", problems };
}

/** What the page has to show, in words. Used for the AI, the reviewer and the log. */
export function wantedText({ tag, styles, addClasses, removeClasses }: OptionChange): string {
  const rows = styles.map(({ property, value, from, to, same }) =>
    [
      // "24px; now 0px" was read as "make it 0px now".
      !from ? `${property}: ${value}` : from === (to ?? value) ? `${property}: ${value}, as it is now` : `${property}: from ${from} to ${value}`,
      to && to !== value ? ` (which is ${to})` : "",
      same?.length ? `. In this app's theme, ${same.join(" and ")} ${same.length > 1 ? "come" : "comes"} to ${value} too` : "",
    ].join(""),
  );
  if (addClasses?.length) rows.push(`has the classes ${addClasses.join(" ")}`);
  if (removeClasses?.length) rows.push(`doesn't have the classes ${removeClasses.join(" ")}`);
  return `Give this <${tag}> exactly this look, and change nothing else:\n${rows.map((r) => `- ${r}`).join("\n")}`;
}

const EVERY_PROPERTY = new Set(["inherit", "initial", "unset", "revert", "revert-layer", "-moz-initial"]);
/** What a library calls the option that takes any CSS. */
const ANY_STYLE = /^(?:style|styles|sx|css|className|classNames)$/;
const MOST_OPTIONS = 40;
/** Ones that may have nothing to do with it. */
const MOST_DISTANT = 14;
const MOST_CHOICES = 24;

/** A prop's type, short: its named choices, and whether it takes any number or text. */
function choicesOf(ts: typeof TS, checker: TS.TypeChecker, type: TS.Type): string {
  const named = new Set<string>();
  const open = new Set<string>();
  const look = (one: TS.Type, depth: number) => {
    if (one.isUnion()) return one.types.forEach((x) => look(x, depth));
    if (one.isStringLiteral()) return void (EVERY_PROPERTY.has(one.value) || named.add(JSON.stringify(one.value)));
    if (one.isNumberLiteral()) return void named.add(String(one.value));
    if (one.flags & ts.TypeFlags.BooleanLike) return void open.add("true or false");
    if (one.flags & ts.TypeFlags.NumberLike) return void open.add("any number");
    if (one.flags & ts.TypeFlags.StringLike) return void open.add("any text");
    if (one.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) return;
    // `string & {}` keeps an editor's suggestions: it's any text.
    if (one.isIntersection() && one.types.some((x) => x.flags & ts.TypeFlags.StringLike)) return void open.add("any text");
    open.add(checker.typeToString(one, undefined, ts.TypeFormatFlags.None).slice(0, 70));
  };
  look(type, 0);
  const choices = [...named].slice(0, MOST_CHOICES);
  const simple = [...open].filter((o) => /^(?:any|true or)/.test(o));
  // An object as well (a value for each screen size, say) is only worth its words when there's nothing simpler.
  return [...choices, ...(named.size > choices.length ? ["…"] : []), ...(choices.length || simple.length ? simple : [...open].slice(0, 2))].join(" | ");
}

const SIDE = /^(?:Top|Right|Bottom|Left)$/;

/** How close an option is to what's wanted: named after the property, or its own words mention it. */
function closeness(name: string, said: string, wanted: string[]): number {
  let best = 0;
  for (const property of wanted) {
    const own = camel(property);
    const parts = own.split(/(?=[A-Z])/);
    const last = parts.at(-1)!;
    // `padding` sets padding-left and `border` sets border-color, but nothing named `border` sets a radius.
    const whole = parts.length > 1 && last !== "Radius" && name === parts[0];
    if (name === own) best = Math.max(best, 5);
    else if (whole || (name.length === 1 && own.startsWith(name))) best = Math.max(best, 4);
    else if (new RegExp(`(?<![\\w-])${property.replace(/-/g, "[- ]?")}(?![\\w-])`, "i").test(said)) best = Math.max(best, 4);
    // `bg`, told as "Background, …".
    else if (parts.length > 1 && last !== "Radius" && parts[0].length > 4 && said.toLowerCase().startsWith(parts[0])) best = Math.max(best, 4);
    else if (last.length > 3 && !SIDE.test(last) && name.toLowerCase().endsWith(last.toLowerCase())) best = Math.max(best, 2);
  }
  return best;
}

/**
 * The options the component takes at this very place, by the project's own
 * TypeScript. Empty when there is none, or no types: then the uses have to do.
 */
export function acceptedOptions(root: string, absolute: string, code: string, spot: Spot, wanted: string[]): string[] {
  try {
    const ts = projectRequire(root)("typescript") as typeof TS;
    if (typeof ts.createProgram !== "function") return [];
    const { program, source } = fileOpener(ts, absolute).open(code);
    if (!source) return [];
    const checker = program.getTypeChecker();
    const start = source.getPositionOfLineAndCharacter(spot.line - 1, spot.column - 1);
    let found: TS.JsxOpeningLikeElement | undefined;
    const find = (node: TS.Node): void => {
      if (found || node.end < start || node.pos > start) return;
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.getStart(source) === start) found = node;
      else ts.forEachChild(node, find);
    };
    find(source);
    const type = found && checker.getContextualType(found.attributes);
    if (!found || !type) return [];
    const set = new Set(found.attributes.properties.flatMap((p) => (p.name ? [p.name.getText(source)] : [])));
    const rows = checker.getPropertiesOfType(checker.getApparentType(type)).flatMap((prop) => {
      const decl = prop.declarations?.[0];
      const { name } = prop;
      if (!/^[a-z]\w*$/i.test(name) || /^(?:on[A-Z]|children$|key$|ref$|dangerously)/.test(name)) return [];
      if (prop.getJsDocTags(checker).some((tag) => tag.name === "deprecated")) return [];
      // What React lets every element take isn't the library's.
      const theirs = /@types\/react|\/typescript\/lib\//.test(decl?.getSourceFile().fileName ?? "");
      const said = ts.displayPartsToString(prop.getDocumentationComment(checker)).replace(/\s+/g, " ").trim();
      const near = closeness(name, said, wanted);
      const members = (decl?.parent as { members?: { length: number } } | undefined)?.members?.length ?? 0;
      const score = ANY_STYLE.test(name) ? 3.5 : theirs ? 0 : set.has(name) ? 3 : near || (members && members <= 60 ? 1 : 0);
      const choices = score ? choicesOf(ts, checker, checker.getTypeOfSymbolAtLocation(prop, found!)) : "";
      // Of the rest, only what has named choices can be about the look.
      if (!score || (score === 1 && !choices.startsWith('"'))) return [];
      return [{ score, members, line: `${name}: ${choices}${said ? ` — ${said.slice(0, 140)}` : ""}` }];
    });
    const near = rows.filter((r) => r.score > 2).sort((a, b) => b.score - a.score);
    const distant = rows.filter((r) => r.score <= 2).sort((a, b) => b.score - a.score || a.members - b.members).slice(0, MOST_DISTANT);
    return [...near, ...distant].slice(0, MOST_OPTIONS).map((r) => r.line);
  } catch {
    return [];
  }
}

const MOST_USES = 8;

/** The same component elsewhere in the project, as opening tags: the project's own way of setting its look. */
export function usesOf(root: string, tag: string, here: Spot): string[] {
  const uses = new Map<string, number>();
  let looked = 0;
  for (const { file, code } of projectGraph(root).files.values()) {
    if (!/\.[jt]sx$/.test(file) || !code.includes(`<${tag}`) || looked >= 60) continue;
    looked++;
    let tags: Tag[];
    try {
      tags = tagsIn(code, file);
    } catch {
      continue;
    }
    for (const { node, name } of tags) {
      if (name !== tag || (file === here.file && node.loc?.start.line === here.line && node.loc.start.column + 1 === here.column)) continue;
      const looks = node.attributes.filter((a) => a.type === "JSXAttribute" && a.value && isLook(a.value)).map((a) => code.slice(a.start!, a.end!).replace(/\s+/g, " "));
      if (looks.length) uses.set(`<${tag} ${looks.join(" ")}>`.slice(0, 220), (uses.get(`<${tag} ${looks.join(" ")}>`.slice(0, 220)) ?? 0) + 1);
    }
  }
  return [...uses].sort((a, b) => b[1] - a[1]).slice(0, MOST_USES).map(([use]) => use);
}

/** Everything known about how this component's look can be set. */
export function optionsText(root: string, absolute: string, code: string, spot: Spot, change: OptionChange): string {
  const accepted = acceptedOptions(root, absolute, code, spot, change.styles.map((s) => s.property));
  const uses = usesOf(root, change.tag, spot);
  return [
    accepted.length ? `Options <${change.tag}> takes, read from the library's types (the closest first):\n${accepted.map((o) => `- ${o}`).join("\n")}` : "",
    uses.length ? `How this project sets <${change.tag}> elsewhere:\n${uses.map((u) => `- ${u}`).join("\n")}` : "",
    change.tried
      ? `This was written before, and the page didn't come to the wanted look:\n${change.tried.diff}\nMeasured afterwards:\n${change.tried.showed.map((s) => `- ${s}`).join("\n")}\nThe code is back as it was. Use another option, or the exact value.`
      : "",
  ].filter(Boolean).join("\n\n");
}

const text = (value: unknown, most: number) => (typeof value === "string" ? value.slice(0, most) : undefined);
const texts = (value: unknown, most: number, each: number) => (Array.isArray(value) ? value.flatMap((v) => text(v, each) ?? []).slice(0, most) : undefined);

/** What the page sent, cut to size. Undefined when it isn't a style change. */
export function readOptionChange(raw: unknown): OptionChange | undefined {
  const o = raw as Partial<OptionChange> | null | undefined;
  if (!o || typeof o.tag !== "string" || !/^[A-Za-z_$][\w$.:-]*$/.test(o.tag) || !Array.isArray(o.styles)) return;
  const styles = o.styles.slice(0, 24).flatMap((s) => {
    const [property, value] = [text(s?.property, 40), text(s?.value, 200)];
    return property && /^[a-z-]+$/.test(property) && value ? [{ property, value, from: text(s.from, 200), to: text(s.to, 200), same: texts(s.same, 6, 60) }] : [];
  });
  const change = { tag: o.tag, styles, addClasses: texts(o.addClasses, 20, 80), removeClasses: texts(o.removeClasses, 20, 80) };
  if (!styles.length && !change.addClasses?.length && !change.removeClasses?.length) return;
  const showed = texts(o.tried?.showed, 24, 300);
  return { ...change, ...(o.tried && showed?.length && { tried: { diff: text(o.tried.diff, 4000) ?? "", showed } }) };
}
