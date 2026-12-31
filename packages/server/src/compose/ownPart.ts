import type * as t from "@babel/types";
import type { ElementKind } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { componentFiles, perFile, type SourceFile } from "../graph/graph.js";
import { optionJsx } from "./elements.js";
import { projectKits, readElements } from "../design/kits.js";
import { importFor } from "./ownImport.js";
import { exportKind, importLine } from "./place.js";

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
  select: ["Select", "NativeSelect", "Dropdown"],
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

type Use = { name: string; words: boolean; /** `<option>` tags go in it, as in a plain dropdown. */ options: boolean; props: Map<string, string | null> };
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
      options: n.children.some((c) => c.type === "JSXElement" && c.openingElement.name.type === "JSXIdentifier" && c.openingElement.name.name === "option"),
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
  let found: string[] | undefined;
  const kits = () => (found ??= projectKits(root));
  for (const name of NAMES[kind] ?? []) {
    if (here?.facts.defines.has(name)) continue;
    const users = files.filter((f) => f.facts.imports.has(name));
    const uses = users.flatMap((f) => parsed(() => usesIn(f), []).filter((u) => u.name === name));
    const own = files.filter((f) => f.facts.defines.get(name)?.kind === "component" && exportKind(f.code, f.file, name));
    // Two of the same name: which one is meant isn't ours to guess.
    if (own.length > 1) continue;
    const tells = TELLS[kind];
    const fits = uses.filter((u) => (kind === "select" ? u.options : WORDED.has(kind) ? u.words || u.props.has("label") : !tells || [...u.props.keys()].some((p) => tells.test(p))));
    // One that's never used yet has to be the project's, and say it takes words.
    // One that's made of parts of its own can't be written from here, so it has to be known to take options.
    // Only the component itself: what else its file has, such as an option of its own, says nothing about it.
    const its = own[0]?.facts.defines.get(name);
    const written = its ? own[0].code.slice(its.start, its.end) : "";
    const takesOptions = kind === "select" && /<select\b/.test(written) && !/<option\b/.test(written) && /\bchildren\b|\{\s*\.\.\./.test(written);
    const takesWords = own[0] && /\bchildren\b|\{\s*\.\.\.|\.\.\.\w+/.test(own[0].code);
    // A library the project is built with has it, though it wasn't needed before.
    const kit = !uses.length && !own.length ? kits().find((k) => {
      const types = readElements(root, k);
      return types?.names.includes(name) && !types.parts.get(name)?.parts.length;
    }) : undefined;
    if (!kit && (uses.length ? !fits.length : !(own.length && (kind === "select" ? takesOptions : takesWords || kind === "input" || kind === "divider")))) continue;

    let importText: string | undefined;
    if (!here?.facts.imports.has(name)) {
      const line = importFor(root, name, file) ?? (kit ? importLine(name, "named", kit) : null);
      if (line === null) continue;
      importText = line || undefined;
    }
    const props = commonProps(root, name);
    let jsx: string[];
    if (WORDED.has(kind)) {
      const between = !uses.length || fits.some((u) => u.words);
      jsx = between ? [`<${name}>${words}</${name}>`, `<${name}${props}>${words}</${name}>`] : [`<${name} label=${quoted(words)} />`, `<${name}${props} label=${quoted(words)} />`];
    } else if (kind === "input") {
      const labelled = fits.some((u) => u.props.has("label")) ? 'label="New field"' : 'aria-label="New field"';
      jsx = [`<${name} ${labelled} placeholder="Type here" />`, `<${name} ${labelled} />`, `<${name}${props} ${labelled} />`];
    } else if (kind === "select") {
      const options = words.split("\n").map((o) => optionJsx(o)).join("");
      jsx = [`<${name} aria-label="New dropdown">${options}</${name}>`, `<${name}${props} aria-label="New dropdown">${options}</${name}>`];
    } else if (kind === "image") jsx = [`<${name} alt="Placeholder image" />`, `<${name}${props} alt="Placeholder image" />`];
    else jsx = [`<${name} />`, `<${name}${props} />`];
    // Without types nothing says a prop is missing: how the project writes it comes first.
    if (!/\.tsx$/.test(file)) jsx.reverse();
    return { name, importText, jsx: [...new Set(jsx)] };
  }
  return null;
}
