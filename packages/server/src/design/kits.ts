import fs from "node:fs";
import path from "node:path";
import type * as TS from "typescript";
import { projectRequire } from "../code/checks.js";
import { projectGraph } from "../graph/graph.js";
import { findPackage, sharedPackages } from "./shared.js";

/**
 * Component libraries a project is built with, whichever they are. Nothing here
 * knows a library by name: which one it is, and which parts of it matter, is
 * read from the project's own imports, and what a part accepts from its types.
 */
export type Kit = {
  /** The package, such as `antd`. */
  name: string;
  /** Its parts the project uses → how it imports them. */
  parts: Map<string, string>;
};

/** Parts nearly every library for whole interfaces has. One for icons, charts or routes has at most one. */
const COMMON = /^(?:(?:Icon|Text|Search|Number|Password)?(?:Button|Input|Field|Area)|Select|Checkbox|Radio|Switch|Card|Table|Dialog|Modal|Drawer|Tabs?|Alert|Badge|Chip|Tag|Menu|Paper|Stack|Flex|Grid|Typography|Heading|Avatar|Tooltip)$/;
/** Where a project keeps its own building blocks. */
export const BLOCKS = /(?:^|\/)(?:ui|common|shared|primitives|elements|atoms|base)\/[^/]+$/;
const IMPORT = /^import\s+(?!type\b)([\w$]+)?\s*,?\s*(?:\{([^}]*)\})?\s*from\s*["']([^"'.][^"']*)["']/gm;
/** Sets things up for others, so it isn't something to build with. */
export const SETUP = /Provider$|Context$|Baseline$|^Global|^Theme$|ColorScheme/;

export const packageOf = (source: string) => source.split("/").slice(0, source.startsWith("@") ? 2 : 1).join("/");

/** The components a file takes from packages: name → import source and line. */
export function packageImports(code: string): { name: string; source: string; line: string }[] {
  return [...code.matchAll(IMPORT)].flatMap(([, whole, list, source]) => [
    ...(whole && /^[A-Z]/.test(whole) ? [{ name: whole, source, line: `import ${whole} from "${source}";` }] : []),
    // One under another name is there to be wrapped: the project's own part is the one to use.
    ...(list ?? "").split(",").map((i) => i.trim()).filter((i) => /^[A-Z]\w*$/.test(i)).map((name) => ({ name, source, line: `import { ${name} } from "${source}";` })),
  ]);
}

/** `own`: names the project defines itself. Its own `Button` comes before a library's. */
export function findKits(root: string, files: { file: string; code: string }[], own: Set<string>): Kit[] {
  const shared = new Set(sharedPackages(root).map((p) => p.name));
  const kits = new Map<string, Kit & { users: Map<string, number> }>();
  for (const { code } of files) {
    for (const { name, source, line } of packageImports(code)) {
      const pkg = packageOf(source);
      if (own.has(name) || SETUP.test(name) || shared.has(pkg) || !new RegExp(`<${name}[\\s/>.]`).test(code)) continue;
      const kit = kits.get(pkg) ?? { name: pkg, parts: new Map(), users: new Map() };
      if (!kit.parts.has(name)) kit.parts.set(name, line);
      kit.users.set(name, (kit.users.get(name) ?? 0) + 1);
      kits.set(pkg, kit);
    }
  }
  return [...kits.values()].filter((k) => {
    const common = [...k.users].filter(([name]) => COMMON.test(name));
    return (common.length > 1 || common.some(([, n]) => n > 1)) && findPackage(root, k.name);
  }).map(({ name, parts }) => ({ name, parts }));
}

/** The libraries a project is built with, by name. */
export function projectKits(root: string): string[] {
  const files = [...projectGraph(root).files.values()].filter((f) => /\.[jt]sx$/.test(f.file));
  const own = new Set(files.flatMap((f) => [...f.code.matchAll(/\b(?:function|const|class)\s+([A-Z]\w*)/g)].map(([, name]) => name)));
  return findKits(root, files.filter((f) => !BLOCKS.test(f.file)), own).map((k) => k.name);
}

/** What a part accepts: the choices of its props, the ones it can't do without, and the parts it has (`Dialog.Root`). */
export type PartTypes = { options: string; required: string[]; parts: string[] };
type KitTypes = { names: string[]; parts: Map<string, PartTypes> };

const forRequests = new Map<string, KitTypes>();
const forElements = new Map<string, KitTypes>();
/** What new elements are made with, by the names such parts have everywhere. All at once: reading the types takes a while. */
const ELEMENTS = new Set(["Heading", "Title", "Text", "Button", "Link", "TextLink", "Anchor", "Input", "TextInput", "TextField", "Select", "NativeSelect", "Dropdown", "Image", "Badge", "Tag", "Chip", "Divider", "Separator", "Card", "Accordion", "Collapse", "Tabs", "Dialog", "Modal", "Tooltip"]);
/** The same for adding an element without a request, where only names and parts matter. */
export const readElements = (root: string, kit: string) => readKit(root, kit, (names) => names.filter((n) => ELEMENTS.has(n)), () => "", forElements);
const MOST_CHOICES = 24;
/** Only a CSS property's type has these. Such a prop says nothing about the part. */
const ANY_CSS = new Set(["-moz-initial", "revert-layer"]);

/**
 * Reads a library's types with the project's own TypeScript. `wanted` are the
 * parts to look at closely. Null when there is no TypeScript or no types: then
 * the project's own uses have to do.
 */
export function readKit(root: string, kit: string, wanted: (names: string[]) => string[], usedProps: (part: string) => string, known = forRequests): KitTypes | null {
  const dir = findPackage(root, kit);
  if (!dir) return null;
  const real = fs.realpathSync(dir);
  const key = `${real} ${fs.statSync(path.join(real, "package.json")).mtimeMs}`;
  const kept = known.get(key);
  if (kept && wanted(kept.names).every((n) => kept.parts.has(n))) return kept;
  try {
    const ts = projectRequire(root)("typescript") as typeof TS;
    if (typeof ts.createProgram !== "function") return null;
    const file = path.join(root, "point-edit-kit.ts");
    const code = `import * as Kit from ${JSON.stringify(kit)};\nexport default Kit;\nimport type { CSSProperties } from "react";\nexport type Css = CSSProperties;`;
    const options: TS.CompilerOptions = {
      jsx: ts.JsxEmit.ReactJSX, strict: true, skipLibCheck: true, noEmit: true, types: [],
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    };
    const host = ts.createCompilerHost(options);
    const [read, exists] = [host.getSourceFile.bind(host), host.fileExists.bind(host)];
    host.getSourceFile = (name, ...rest) => (path.normalize(name) === file ? ts.createSourceFile(name, code, options.target!) : read(name, ...rest));
    host.fileExists = (name) => path.normalize(name) === file || exists(name);
    const program = ts.createProgram([file], options, host);
    const checker = program.getTypeChecker();
    const source = program.getSourceFile(file)!;
    const module = checker.getSymbolAtLocation((source.statements[0] as TS.ImportDeclaration).moduleSpecifier);
    if (!module) return null;
    // Empty without React's types.
    const css = new Set(checker.getTypeAtLocation(source.statements[3]).getProperties().map((p) => p.name));
    const outdated = (s: TS.Symbol) => s.getJsDocTags(checker).some((t) => t.name === "deprecated");
    const target = (s: TS.Symbol) => (s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);

    /** The type of a component's props, or undefined when it isn't one. */
    const propsOf = (type: TS.Type): TS.Type | undefined => {
      const drawn = type.getCallSignatures().at(-1);
      const made = drawn ?? type.getConstructSignatures().at(-1);
      const first = made?.getParameters()[0];
      if (!made || (drawn && drawn.getParameters().length > 2)) return;
      const result = checker.typeToString(made.getReturnType());
      if (!/Element|ReactNode|ReactPortal|Component|JSX/.test(result)) return;
      return first && checker.getTypeOfSymbolAtLocation(first, source);
    };
    const partsOf = (symbol: TS.Symbol): [string, TS.Type][] => {
      const members = symbol.flags & ts.SymbolFlags.ValueModule ? checker.getExportsOfModule(symbol) : checker.getTypeOfSymbolAtLocation(symbol, source).getProperties();
      return members.filter((m) => /^[A-Z][a-z]\w*$/.test(m.name) && !SETUP.test(m.name) && !outdated(m)).flatMap((m): [string, TS.Type][] => {
        const type = checker.getTypeOfSymbolAtLocation(target(m), source);
        return propsOf(type) ? [[m.name, type]] : [];
      });
    };
    type Row = { name: string; said: string; mine: boolean };
    const describe = (type: TS.Type, used: string): { rows: Row[]; required: string[]; others: string[] } => {
      const props = propsOf(type);
      const rows: { name: string; said: string }[] = [];
      const required: string[] = [];
      const others: string[] = [];
      for (const prop of props ? checker.getPropertiesOfType(checker.getApparentType(props)) : []) {
        const decl = prop.declarations?.[0];
        const from = decl?.getSourceFile().fileName ?? "";
        // What every element accepts says nothing, and neither do a library's hundreds of style props.
        if (/@types\/react|\/typescript\/lib\/|\/csstype\//.test(from) || !/^[a-z]\w*$/.test(prop.name)) continue;
        const holder = decl?.parent as { members?: { length: number } } | undefined;
        if ((holder?.members?.length ?? 0) > 80 || outdated(prop)) continue;
        if (!(prop.flags & ts.SymbolFlags.Optional) && prop.name !== "children") required.push(prop.name);
        const its = checker.getTypeOfSymbolAtLocation(prop, source);
        const choices = (its.isUnion() ? its.types : [its]).flatMap((t) => (t.isStringLiteral() ? [t.value] : []));
        if (choices.some((c) => ANY_CSS.has(c))) continue;
        if (choices.length > 1 && choices.length <= MOST_CHOICES) rows.push({ name: prop.name, said: `${prop.name}: ${choices.join(" | ")}` });
        else if (!css.has(prop.name) && !/^(?:children|className|style|id|key|ref|css|sx|as|name|value|tabIndex|html[A-Z].*|on[A-Z].*)$/.test(prop.name)) others.push(prop.name);
      }
      const mine = (r: { name: string }) => Number(new RegExp(`\\b${r.name}=`).test(used));
      rows.sort((a, b) => mine(b) - mine(a));
      return { rows: rows.map((row) => ({ ...row, mine: !!mine(row) })), required: required.slice(0, 8), others: others.sort((a, b) => mine({ name: b }) - mine({ name: a })) };
    };

    const found = new Map<string, TS.Symbol>();
    for (const s of checker.getExportsOfModule(module)) {
      if (!/^[A-Z][a-z]\w*$/.test(s.name) || SETUP.test(s.name)) continue;
      const symbol = target(s);
      if (!(symbol.flags & ts.SymbolFlags.Value) || outdated(symbol)) continue;
      if (propsOf(checker.getTypeOfSymbolAtLocation(symbol, source)) || partsOf(symbol).length) found.set(s.name, symbol);
    }
    const result: KitTypes = { names: [...found.keys()], parts: new Map(kept?.parts) };
    const looked: { name: string; on: string; rows: Row[]; required: string[]; others: string[]; parts: string[] }[] = [];
    const asked = wanted(result.names);
    const uses = asked.map(usedProps).join(" ");
    for (const name of asked) {
      const symbol = found.get(name);
      if (!symbol) {
        result.parts.set(name, { options: "", required: [], parts: [] });
        continue;
      }
      const inner = partsOf(symbol).slice(0, 14);
      const own = describe(checker.getTypeOfSymbolAtLocation(symbol, source), usedProps(name));
      // Without one of its own, what it accepts is on its outer part.
      const outer = own.rows.length || !inner.length ? undefined : inner.find(([n]) => n === "Root") ?? inner[0];
      const more = outer && describe(outer[1], usedProps(name));
      looked.push({ name, on: more?.rows.length ? `on ${name}.${outer![0]}: ` : "", rows: more?.rows ?? own.rows, others: more?.others ?? own.others, required: own.required, parts: inner.map(([n]) => `${name}.${n}`) });
    }
    // What nearly every part accepts with the same choices, and this project never sets, tells nothing about any of them.
    const count = new Map<string, number>();
    const choicesOf = (r: Row) => `${r.name}: ${r.said.slice(r.name.length + 2).split(" | ").sort().join()}`;
    for (const p of looked) for (const key of [...p.rows.map(choicesOf), ...p.others]) count.set(key, (count.get(key) ?? 0) + 1);
    const common = (key: string, name: string) => looked.length > 6 && count.get(key)! > looked.length * 0.6 && !new RegExp(`\\b${name}=`).test(uses);
    for (const p of looked) {
      const telling = p.rows.filter((r) => !common(choicesOf(r), r.name) && !/: (?:yes \| no|ltr \| rtl)$/.test(r.said)).slice(0, 6).map((r) => r.said);
      // Some types only say "a string". Then at least which props there are.
      const others = p.others.filter((name) => !common(name, name));
      if (telling.length < 3 && others.length) telling.push(`takes: ${others.slice(0, 12).join(", ")}`);
      result.parts.set(p.name, { options: telling.length ? (p.on + telling.join("; ")).slice(0, 420) : "", required: p.required, parts: p.parts });
    }
    known.set(key, result);
    return result;
  } catch {
    return null;
  }
}
