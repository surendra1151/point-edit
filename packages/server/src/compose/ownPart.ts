import type * as t from "@babel/types";
import type { ElementKind } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { componentFiles, perFile, type SourceFile } from "../graph/graph.js";
import { exportKind, importLine, importPath } from "./place.js";

/**
 * A new button should be the project's own Button when it has one, not a
 * plain tag that copies its looks. Which component that is, where it comes
 * from and how it's written is read from the project: a component counts
 * when the project really uses it that way. Nothing here knows a library by
 * name, and whether what comes out is right is for the checks to say.
 */

/** What a component for each of these is commonly called, the most exact name first. */
const NAMES: Partial<Record<ElementKind, string[]>> = {
  heading: ["Heading", "Title"],
  text: ["Text"],
  button: ["Button"],
  link: ["Link", "TextLink", "Anchor"],
  input: ["Input", "TextInput", "TextField"],
  image: ["Image"],
  badge: ["Badge", "Tag", "Chip"],
  divider: ["Divider", "Separator"],
};
/** These have words between their tags. An icon of the same name never does. */
const WORDED = new Set<ElementKind>(["heading", "text", "button", "link", "badge"]);
/** What shows a component is a field, or a picture, and not an icon of one. */
const TELLS: Partial<Record<ElementKind, RegExp>> = {
  input: /^(?:value|defaultValue|onChange|placeholder|type|label|name)$/,
  image: /^src$/,
};

type Use = { name: string; words: boolean; props: Map<string, string | null> };
/** Written the same in every copy, so a new one can start with it too. */
const literal = (a: t.JSXAttribute, code: string): string | null => {
  if (!a.value) return "";
  const v = a.value.type === "JSXExpressionContainer" ? a.value.expression : a.value;
  return /^(?:String|Numeric|Boolean)Literal$/.test(v.type) ? code.slice(a.value.start!, a.value.end!) : null;
};
const usesIn = perFile(({ file, code }: SourceFile): Use[] => {
  const out: Use[] = [];
  walk(parseCode(code, file), (n) => {
    if (n.type !== "JSXElement" || n.openingElement.name.type !== "JSXIdentifier" || !/^[A-Z]/.test(n.openingElement.name.name)) return;
    const props: Use["props"] = new Map();
    for (const a of n.openingElement.attributes)
      if (a.type === "JSXAttribute" && a.name.type === "JSXIdentifier") props.set(a.name.name, literal(a, code));
    out.push({
      name: n.openingElement.name.name,
      words: n.children.some((c) => c.type === "JSXExpressionContainer" || (c.type === "JSXText" && c.value.trim())),
      props,
    });
  });
  return out;
});
const parsed = <T>(read: () => T, none: T): T => {
  try {
    return read();
  } catch {
    return none;
  }
};

/** Belongs to one copy, or does something: never copied to a new one. */
const PERSONAL = /^(?:id|name|key|ref|className|class|style|value|defaultValue|checked|disabled|loading|required|readOnly|type|autoComplete|autoFocus|children|alt|title|placeholder|label|text|on[A-Z]\w*|aria-.*|data-.*)$/;
const quoted = (words: string) => JSON.stringify(words);

/** The props every use of a component has, when they're plain values. */
export function commonProps(root: string, name: string): string {
  const uses = componentFiles(root).flatMap((f) => parsed(() => usesIn(f), []).filter((u) => u.name === name));
  if (!uses.length) return "";
  return [...uses[0].props]
    .filter(([prop, value]) => value !== null && !PERSONAL.test(prop) && uses.every((u) => u.props.get(prop) != null))
    .map(([prop, value]) => ` ${prop}${/^(?:href|to)$/.test(prop) ? '="#"' : value ? `=${value}` : ""}`)
    .join("");
}

export type OwnPart = { name: string; importText?: string; /** Ways to write it, the simplest first. */ jsx: string[] };

/** The project's own component for a new element in `file`, or null when it has none. */
export function ownPart(root: string, kind: ElementKind, file: string, words: string): OwnPart | null {
  const files = componentFiles(root);
  const here = files.find((f) => f.file === file);
  for (const name of NAMES[kind] ?? []) {
    if (here?.facts.defines.has(name)) continue;
    const users = files.filter((f) => f.facts.imports.has(name));
    const uses = users.flatMap((f) => parsed(() => usesIn(f), []).filter((u) => u.name === name));
    const own = files.filter((f) => f.facts.defines.get(name)?.kind === "component" && exportKind(f.code, f.file, name));
    // Two of the same name: which one is meant isn't ours to guess.
    if (own.length > 1) continue;
    const tells = TELLS[kind];
    const fits = uses.filter((u) => (WORDED.has(kind) ? u.words || u.props.has("label") : !tells || [...u.props.keys()].some((p) => tells.test(p))));
    // One that's never used yet has to be the project's, and say it takes words.
    const takesWords = own[0] && /\bchildren\b|\{\s*\.\.\.|\.\.\.\w+/.test(own[0].code);
    if (uses.length ? !fits.length : !(own.length && (takesWords || kind === "input" || kind === "divider"))) continue;

    let importText: string | undefined;
    if (!here?.facts.imports.has(name)) {
      const from = users.map((f) => f.facts.imports.get(name)!).find((i) => !i.from.startsWith(".") && (i.name === name || i.name === "default"));
      if (from) importText = importLine(name, from.name === "default" ? "default" : "named", from.from);
      else if (own[0]) importText = importLine(name, exportKind(own[0].code, own[0].file, name)!, importPath(file, own[0].file));
      else continue;
    }
    const props = commonProps(root, name);
    let jsx: string[];
    if (WORDED.has(kind)) {
      const between = !uses.length || fits.some((u) => u.words);
      jsx = between ? [`<${name}>${words}</${name}>`, `<${name}${props}>${words}</${name}>`] : [`<${name} label=${quoted(words)} />`, `<${name}${props} label=${quoted(words)} />`];
    } else if (kind === "input") {
      const labelled = fits.some((u) => u.props.has("label")) ? 'label="New field"' : 'aria-label="New field"';
      jsx = [`<${name} ${labelled} placeholder="Type here" />`, `<${name} ${labelled} />`, `<${name}${props} ${labelled} />`];
    } else if (kind === "image") jsx = [`<${name} alt="Placeholder image" />`, `<${name}${props} alt="Placeholder image" />`];
    else jsx = [`<${name} />`, `<${name}${props} />`];
    // Without types nothing says a prop is missing: how the project writes it comes first.
    if (!/\.tsx$/.test(file)) jsx.reverse();
    return { name, importText, jsx: [...new Set(jsx)] };
  }
  return null;
}
