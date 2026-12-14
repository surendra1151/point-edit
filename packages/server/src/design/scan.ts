import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import type { DesignComponent, DesignStyle, DesignUse } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { names } from "../compose/users.js";
import { hashOf } from "../compose/share.js";
import { projectFiles, readAppTheme, statements, withoutComments, type AppTheme } from "./theme.js";
import { styleOf, writtenValue, type Found } from "./styles.js";

/** What the project's code uses: its components and where they're rendered, and every style value. */

const CODE = /\.(?:[cm]?[jt]sx?)$/;
const NOT_APP = /(?:\.(?:test|spec|stories|story|d)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|__mocks__|tests?|e2e)\/)/;
/** Files with more uses than this list the first ones; the count is always complete. */
const MAX_USES = 50;

type Declared = { name: string; line: number; column: number; code: string; exported?: string; required: string[]; alone: boolean };
type Facts = {
  components: Declared[];
  /** Local name → where it's imported from. */
  imports: Map<string, { from: string; name: string }>;
  rendered: { name: string; use: DesignUse }[];
  classes: { token: string; use: DesignUse }[];
  written: { found: Found; use: DesignUse }[];
  /** `var(--color-brand)` in CSS. */
  variables: { name: string; use: DesignUse }[];
};

const CLASS_HELPERS = /^(?:cn|cx|clsx|classnames|classNames|cva|tv|twMerge|twJoin)$/;

const place = (file: string, node: t.Node): DesignUse => ({
  file,
  line: node.loc?.start.line ?? 1,
  column: node.loc?.start.column ?? 0,
});

type Fn = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;
const isFn = (n: t.Node | null | undefined): n is Fn =>
  n?.type === "FunctionDeclaration" || n?.type === "FunctionExpression" || n?.type === "ArrowFunctionExpression";

/** The function in `memo(forwardRef(function Card() {…}))`. */
function innerFn(node: t.Node | null | undefined): Fn | null {
  if (isFn(node)) return node;
  if (node?.type === "CallExpression") {
    const callee = node.callee.type === "MemberExpression" ? node.callee.property : node.callee;
    if (callee.type === "Identifier" && /^(?:memo|forwardRef|observer)$/.test(callee.name)) return innerFn(node.arguments[0]);
  }
  return null;
}

function rendersJsx(fn: Fn): boolean {
  let found = false;
  walk(fn.body, (n) => void (found ||= n.type === "JSXElement" || n.type === "JSXFragment"));
  return found;
}

/** Props it can't do without. When the types aren't in this file, "props" stands for not knowing. */
function requiredProps(fn: Fn, types: Map<string, t.Node>, declared?: t.Node | null): string[] {
  const param = fn.params[0];
  if (!param) return [];
  const target = param.type === "AssignmentPattern" ? param.left : param;
  const optional = new Set<string>();
  const taken: string[] = [];
  if (target.type === "ObjectPattern") {
    for (const p of target.properties) {
      if (p.type !== "ObjectProperty" || p.key.type !== "Identifier") continue;
      taken.push(p.key.name);
      if (p.value.type === "AssignmentPattern") optional.add(p.key.name);
    }
  }
  const members = (type: t.Node | null | undefined, depth = 0): string[] => {
    if (!type || depth > 5) return ["props"];
    if (type.type === "TSTypeLiteral" || type.type === "TSInterfaceBody") {
      return (type.type === "TSTypeLiteral" ? type.members : type.body).flatMap((m) =>
        (m.type === "TSPropertySignature" || m.type === "TSMethodSignature") && !m.optional && m.key.type === "Identifier" ? [m.key.name] : [],
      );
    }
    if (type.type === "TSInterfaceDeclaration") {
      const parents = (type.extends ?? []).flatMap((e) => byName(e.expression as t.Node, depth));
      return [...parents, ...members(type.body, depth + 1)];
    }
    if (type.type === "TSIntersectionType") return type.types.flatMap((x) => members(x, depth + 1));
    if (type.type === "TSParenthesizedType") return members(type.typeAnnotation, depth + 1);
    if (type.type === "TSTypeReference") return byName(type.typeName, depth);
    return ["props"];
  };
  const byName = (id: t.Node, depth: number): string[] => {
    const name = id.type === "Identifier" ? id.name : id.type === "TSQualifiedName" ? id.right.name : "";
    const local = types.get(name);
    if (local) return members(local, depth + 1);
    // React's own prop types are all optional.
    return /^(?:ComponentProps|ComponentPropsWithoutRef|ComponentPropsWithRef|PropsWithChildren|\w*HTMLAttributes|SVGProps)$/.test(name) ? [] : ["props"];
  };
  const note = "typeAnnotation" in target && target.typeAnnotation?.type === "TSTypeAnnotation" ? target.typeAnnotation.typeAnnotation : declared;
  if (note) return [...new Set(members(note))].filter((p) => !optional.has(p));
  if (target.type === "ObjectPattern") return taken.filter((p) => !optional.has(p));
  return ["props"];
}

function readCode(file: string, code: string): Facts {
  const facts: Facts = { components: [], imports: new Map(), rendered: [], classes: [], written: [], variables: [] };
  const ast = parseCode(code, file);
  const body = ast.program.body;

  // ── Components ──
  const types = new Map<string, t.Node>();
  const exported = new Map<string, string>();
  const locals: { name: string; node: t.Node; fn: Fn; note?: t.Node | null }[] = [];
  const declare = (d: t.Node | null | undefined) => {
    if (d?.type === "TSTypeAliasDeclaration") types.set(d.id.name, d.typeAnnotation);
    else if (d?.type === "TSInterfaceDeclaration") types.set(d.id.name, d);
    else if (d?.type === "FunctionDeclaration" && d.id) locals.push({ name: d.id.name, node: d, fn: d });
    else if (d?.type === "VariableDeclaration") {
      for (const v of d.declarations) {
        if (v.id.type !== "Identifier") continue;
        const fn = innerFn(v.init);
        // `const Card: React.FC<Props> = …`
        const note = v.id.typeAnnotation?.type === "TSTypeAnnotation" ? v.id.typeAnnotation.typeAnnotation : null;
        const args = note?.type === "TSTypeReference" ? (note.typeParameters?.params[0] ?? null) : null;
        if (fn) locals.push({ name: v.id.name, node: v, fn, note: args });
        // `const Card = lazy(() => import("./Card"))` renders that file's component.
        else if (v.init) {
          const local = v.id.name;
          let lazy = false;
          if (v.init.type === "CallExpression") {
            const callee = v.init.callee.type === "MemberExpression" ? v.init.callee.property : v.init.callee;
            lazy = callee.type === "Identifier" && callee.name === "lazy";
          }
          if (lazy)
            walk(v.init, (n) => {
              const from = n.type === "CallExpression" && n.callee.type === "Import" ? n.arguments[0] : n.type === "ImportExpression" ? n.source : null;
              if (from?.type === "StringLiteral") facts.imports.set(local, { from: from.value, name: "default" });
            });
        }
      }
    }
  };
  for (const s of body) {
    if (s.type === "ImportDeclaration") {
      for (const x of s.specifiers) {
        const name = x.type === "ImportDefaultSpecifier" ? "default" : x.type === "ImportSpecifier" ? (x.imported.type === "Identifier" ? x.imported.name : x.imported.value) : null;
        if (name) facts.imports.set(x.local.name, { from: s.source.value, name });
      }
    } else if (s.type === "ExportNamedDeclaration") {
      declare(s.declaration);
      if (s.declaration?.type === "FunctionDeclaration" && s.declaration.id) exported.set(s.declaration.id.name, s.declaration.id.name);
      if (s.declaration?.type === "VariableDeclaration")
        for (const v of s.declaration.declarations) if (v.id.type === "Identifier") exported.set(v.id.name, v.id.name);
      if (!s.source)
        for (const x of s.specifiers)
          if (x.type === "ExportSpecifier") exported.set(x.local.name, x.exported.type === "Identifier" ? x.exported.name : x.exported.value);
    } else if (s.type === "ExportDefaultDeclaration") {
      declare(s.declaration);
      const d = s.declaration;
      const wrapped = d.type === "CallExpression" ? d.arguments[0] : d;
      if (d.type === "FunctionDeclaration" && d.id) exported.set(d.id.name, "default");
      else if (wrapped?.type === "Identifier") exported.set(wrapped.name, "default");
    } else declare(s);
  }
  // Importing these starts something, or brings this tool along.
  const starts = /\b(?:createRoot|hydrateRoot)\s*\(|["']@point-edit\/react["']/.test(code);
  for (const { name, node, fn, note } of locals) {
    if (!/^[A-Z]/.test(name) || !rendersJsx(fn)) continue;
    const at = place(file, node);
    facts.components.push({
      name,
      line: at.line,
      column: at.column,
      code: code.slice(node.start!, node.end!),
      exported: exported.get(name),
      required: requiredProps(fn, types, note),
      alone: !starts && !fn.async,
    });
  }

  // ── Styles, and what's rendered ──
  const addWords = (text: string, node: t.Node, inClass: boolean) => {
    const at = place(file, node);
    let line = at.line;
    for (const part of text.split(/(\s+)/)) {
      if (/^\s*$/.test(part)) line += part.split("\n").length - 1;
      // Outside a class, a plain word like "rounded" is more likely text.
      else if (inClass || part.includes("-")) facts.classes.push({ token: part, use: { ...at, line } });
    }
  };
  walk(ast.program, (n, ancestors) => {
    if (n.type === "JSXOpeningElement" && n.name.type === "JSXIdentifier") {
      if (/^[A-Z]/.test(n.name.name)) facts.rendered.push({ name: n.name.name, use: place(file, n) });
      return;
    }
    const text = n.type === "StringLiteral" ? n.value : n.type === "TemplateElement" ? (n.value.cooked ?? "") : null;
    if (!text?.trim()) return;
    if (ancestors.some((a) => /^(?:Import|ExportNamed|ExportAll)/.test(a.type) && "source" in a && a.source === n)) return;
    const attribute = [...ancestors].reverse().find((a): a is t.JSXAttribute => a.type === "JSXAttribute");
    const name = typeof attribute?.name.name === "string" ? attribute.name.name : "";
    const inClass =
      /class(?:name)?$/i.test(name) ||
      ancestors.some((a) => a.type === "CallExpression" && a.callee.type === "Identifier" && CLASS_HELPERS.test(a.callee.name));
    if (/^#[\da-f]{3,8}$/i.test(text.trim()) && !/^(?:href|id|to)$/.test(name)) {
      const found = writtenValue("color", text);
      if (found) facts.written.push({ found, use: place(file, n) });
    } else addWords(text, n, inClass);
  });
  return facts;
}

function readCss(file: string, source: string): Facts {
  const facts: Facts = { components: [], imports: new Map(), rendered: [], classes: [], written: [], variables: [] };
  const css = withoutComments(source);
  const lineAt = (offset: number) => css.slice(0, offset).split("\n").length;
  const visit = (block: string, offset: number) => {
    for (const s of statements(block, offset)) {
      const use = { file, line: lineAt(s.offset), column: 0 };
      if (s.body !== null) {
        // The theme's definitions aren't uses of it.
        if (!s.prelude.startsWith("@theme")) visit(s.body, css.indexOf("{", s.offset + s.prelude.length - 1) + 1);
      } else if (s.prelude.startsWith("@apply")) {
        for (const token of s.prelude.slice(6).split(/\s+/)) if (token) facts.classes.push({ token, use });
      } else {
        const m = /^([\w-]+)\s*:\s*([\s\S]+)$/.exec(s.prelude);
        if (!m || m[1].startsWith("--")) continue;
        for (const v of m[2].matchAll(/var\(\s*(--[\w-]+)/g)) facts.variables.push({ name: v[1], use });
        for (const v of m[2].matchAll(/#[\da-f]{3,8}\b|(?:rgb|hsl|oklch|oklab)a?\([^()]+\)/gi)) {
          const found = writtenValue("color", v[0]);
          if (found) facts.written.push({ found, use });
        }
        const found = /font-size|radius/.test(m[1]) ? writtenValue(m[1], m[2]) : null;
        if (found) facts.written.push({ found, use });
      }
    }
  };
  visit(css, 0);
  return facts;
}

export type Scan = {
  components: (Omit<DesignComponent, "approved"> & { hash: string })[];
  styles: DesignStyle[];
};

/** Spacing doesn't matter: reformatting a component isn't changing it. */
const codeHash = (code: string) => hashOf(code.replace(/\s+/g, " "));

const VARIABLE_KINDS = [
  ["--color-", "color"],
  ["--font-weight-", "weight"],
  ["--font-", "font"],
  ["--text-", "text"],
  ["--radius-", "radius"],
  ["--spacing-", "spacing"],
] as const;

/** A theme variable as a style: `--color-brand` is the colour `brand`. */
export function styleOfVariable(variable: string, theme: Pick<AppTheme, "values" | "own">): Found | null {
  for (const [start, kind] of VARIABLE_KINDS) {
    // `--text-sm--line-height` belongs to `--text-sm`.
    if (!variable.startsWith(start) || variable.slice(2).includes("--") || variable.startsWith("--text-shadow-")) continue;
    const name = variable.slice(start.length);
    const sample = { color: "bg", weight: "font", font: "font", text: "text", radius: "rounded", spacing: "p" }[kind];
    const found = styleOf(`${sample}-${name}`, theme);
    return found?.kind === kind ? found : null;
  }
  return null;
}

export function createScanner(root: string) {
  const cache = new Map<string, { stamp: string; facts: Facts | null }>();

  function factsOf(file: string): Facts | null {
    const full = path.join(root, file);
    const stat = fs.statSync(full, { throwIfNoEntry: false });
    if (!stat || stat.size > 1_000_000) return null;
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    const hit = cache.get(file);
    if (hit?.stamp === stamp) return hit.facts;
    let facts: Facts | null = null;
    try {
      const text = fs.readFileSync(full, "utf8");
      facts = file.endsWith(".css") ? readCss(file, text) : readCode(file, text);
    } catch {
      // Doesn't parse right now (being edited): it's back once it does.
    }
    cache.set(file, { stamp, facts });
    return facts;
  }

  return function scan(): Scan {
    const theme = readAppTheme(root);
    const files = projectFiles(root, /\.(?:[cm]?[jt]sx?|css)$/).filter((f) => !NOT_APP.test(f));
    const all = files.flatMap((file) => {
      const facts = factsOf(file);
      return facts ? [{ file, facts }] : [];
    });
    for (const file of cache.keys()) if (!files.includes(file)) cache.delete(file);

    // ── Components and who renders them ──
    const components: Scan["components"] = all.flatMap(({ file, facts }) =>
      facts.components.map((c) => ({
        name: c.name,
        file,
        line: c.line,
        column: c.column,
        count: 0,
        uses: [],
        required: c.required,
        exported: c.exported,
        previewUrl: c.exported && c.alone && !c.required.length && CODE.test(file) ? `/${file}` : undefined,
        hash: codeHash(c.code),
      })),
    );
    const byFile = new Map<string, Scan["components"]>();
    const byName = new Map<string, Scan["components"]>();
    for (const c of components) {
      byFile.set(c.file, [...(byFile.get(c.file) ?? []), c]);
      byName.set(c.name, [...(byName.get(c.name) ?? []), c]);
    }
    for (const { file, facts } of all) {
      const resolved = new Map<string, Scan["components"][number] | undefined>();
      const find = (local: string) => {
        const from = facts.imports.get(local);
        if (!from) return byFile.get(file)?.find((c) => c.name === local);
        for (const [target, list] of byFile) {
          if (names(from.from, file, target)) return list.find((c) => c.exported === from.name);
        }
        // Through an index file that passes it on, if only one component has that name.
        const same = byName.get(from.name === "default" ? local : from.name) ?? [];
        return same.length === 1 && /^(?:\.|\/|[@~]\/|src\/)/.test(from.from) ? same[0] : undefined;
      };
      for (const { name, use } of facts.rendered) {
        if (!resolved.has(name)) resolved.set(name, find(name));
        const hit = resolved.get(name);
        if (!hit) continue;
        hit.count++;
        if (hit.uses.length < MAX_USES) hit.uses.push(use);
      }
    }

    // ── Styles ──
    const styles = new Map<string, DesignStyle>();
    const add = (found: Found | null, use?: DesignUse) => {
      if (!found) return;
      const key = `${found.kind}:${found.name}`;
      let style = styles.get(key);
      if (!style) styles.set(key, (style = { ...found, count: 0, uses: [] }));
      if (!use) return;
      style.count++;
      if (style.uses.length < MAX_USES) style.uses.push(use);
    };
    // The app's own theme is listed even where nothing uses it yet.
    for (const name of theme.own) add(styleOfVariable(name, theme));
    const known = new Map<string, Found | null>();
    for (const { facts } of all) {
      for (const { token, use } of facts.classes) {
        if (!known.has(token)) known.set(token, styleOf(token, theme));
        add(known.get(token)!, use);
      }
      for (const { found, use } of facts.written) add(found, use);
      for (const { name, use } of facts.variables) add(styleOfVariable(name, theme), use);
    }
    return {
      components: components.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      styles: [...styles.values()],
    };
  };
}
