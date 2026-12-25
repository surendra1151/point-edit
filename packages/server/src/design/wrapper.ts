import fs from "node:fs";
import path from "node:path";
import type * as t from "@babel/types";
import { aliased, readAliases } from "../code/aliases.js";
import { fileAt, parseCode, walk } from "../code/checks.js";
import { packageOf } from "./kits.js";

/**
 * What the app wraps itself in to look the way it does: a library's theme
 * provider with the project's settings, its global styles and stylesheets.
 * Found in the files the app starts from and taken over as written, with only
 * the code it needs, so a component can be drawn inside the same.
 */
export type Wrapper = {
  /** One module for each file that wraps the app, outermost first. */
  modules: { code: string; dir: string }[];
  /** The settings as the project wrote them, for a prompt. */
  theme: string;
  file?: string;
  /** Settings that couldn't be taken over, since they come from somewhere this can't follow. */
  missing: string[];
};

const STARTS = ["src/main", "src/index", "main", "index", "src/app/layout", "app/layout", "src/pages/_app", "pages/_app", "src/routes/__root", "app/root", "src/App", "App"];
const SETTINGS = /^(?:theme|value|config|system|colorScheme|defaultColorScheme|forceColorScheme|defaultMode|mode)$/;
const MOST_FILES = 40;

type Def = { node: t.Statement; names: string[] };
type Parsed = { file: string; code: string; ast: t.File; imports: Map<string, { decl: t.ImportDeclaration; spec: t.ImportDeclaration["specifiers"][number] }>; top: Def[] };

const patternNames = (node: t.Node): string[] => {
  if (node.type === "Identifier") return [node.name];
  if (node.type === "ArrayPattern") return node.elements.flatMap((e) => (e ? patternNames(e) : []));
  if (node.type === "ObjectPattern") return node.properties.flatMap((p) => patternNames(p.type === "RestElement" ? p.argument : p.value));
  if (node.type === "AssignmentPattern") return patternNames(node.left);
  return node.type === "RestElement" ? patternNames(node.argument) : [];
};
function defined(statement: t.Statement): string[] {
  const s = (statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration") && statement.declaration ? statement.declaration : statement;
  if (s.type === "VariableDeclaration") return s.declarations.flatMap((d) => patternNames(d.id));
  return (s.type === "FunctionDeclaration" || s.type === "ClassDeclaration") && s.id ? [s.id.name] : [];
}

/** Names a piece of code refers to. A few too many do no harm. */
function mentions(node: t.Node): Set<string> {
  const out = new Set<string>();
  walk(node, (n, up) => {
    const parent = up.at(-1);
    if (n.type === "JSXIdentifier" && parent?.type !== "JSXAttribute") out.add(n.name);
    if (n.type !== "Identifier") return;
    if (parent?.type === "MemberExpression" && parent.property === n && !parent.computed) return;
    if (parent?.type === "ObjectProperty" && parent.key === n && !parent.computed && !parent.shorthand) return;
    out.add(n.name);
  });
  return out;
}

function parse(file: string): Parsed | undefined {
  try {
    const code = fs.readFileSync(file, "utf8");
    if (code.length > 200_000) return;
    const ast = parseCode(code, file);
    const imports: Parsed["imports"] = new Map();
    const top: Def[] = [];
    for (const node of ast.program.body) {
      if (node.type === "ImportDeclaration") {
        if (node.importKind !== "type") for (const spec of node.specifiers) imports.set(spec.local.name, { decl: node, spec });
      } else top.push({ node, names: defined(node) });
    }
    return { file, code, ast, imports, top };
  } catch {
    return;
  }
}

export function findWrapper(root: string, kits: string[]): Wrapper {
  const aliases = readAliases(root);
  const files = new Map<string, Parsed | undefined>();
  const load = (file: string) => {
    if (!files.has(file)) files.set(file, parse(file));
    return files.get(file);
  };
  const localFile = (from: string, source: string) =>
    source.startsWith(".") ? fileAt(path.resolve(path.dirname(from), source)) : aliased(aliases, source).map((b) => fileAt(b)).find(Boolean);

  const starts = STARTS.map((s) => [".tsx", ".jsx", ".ts", ".js"].map((e) => path.join(root, s + e)).find((f) => fs.existsSync(f))).filter((f) => f !== undefined);
  const html = path.join(root, "index.html");
  const script = fs.existsSync(html) && /<script[^>]+type=["']module["'][^>]*src=["']\/?([^"']+)["']/.exec(fs.readFileSync(html, "utf8"))?.[1];
  if (script && fs.existsSync(path.join(root, script))) starts.unshift(path.join(root, script));
  const queue = [...new Set(starts)].map((file) => ({ file, depth: 0 }));
  const seen = new Set(queue.map((q) => q.file));
  const wrapper: Wrapper = { modules: [], theme: "", missing: [] };
  const used = new Set<string>();
  const theme: string[] = [];

  /** The project's own words for a setting, followed through its files. */
  const explain = (p: Parsed, node: t.Node, done: Set<string>, depth = 0) => {
    for (const name of mentions(node)) {
      const def = p.top.find((d) => d.names.includes(name));
      const key = `${p.file} ${name}`;
      if (done.has(key) || depth > 3) continue;
      done.add(key);
      if (def) {
        const text = p.code.slice(def.node.start!, def.node.end!);
        // A component that uses the theme isn't the theme.
        if (text.length > 6000 || /<[A-Z]\w*[\s/>]/.test(text.replace(/<[\w\s,."'|[\]]*>\(/g, "("))) continue;
        explain(p, def.node, done, depth + 1);
        theme.push(`// ${path.relative(root, p.file).split(path.sep).join("/")}\n${text}`);
        continue;
      }
      const from = p.imports.get(name);
      const file = from && localFile(p.file, from.decl.source.value);
      const next = file && /\.[jt]sx?$/.test(file) && !path.relative(root, file).startsWith("..") ? load(file) : undefined;
      if (!next || !from) continue;
      const original = from.spec.type === "ImportSpecifier" ? (from.spec.imported.type === "Identifier" ? from.spec.imported.name : from.spec.imported.value) : "";
      const there = next.top.find((d) => (original ? d.names.includes(original) : d.node.type === "ExportDefaultDeclaration"));
      if (!there || done.has(`${next.file} ${original || "default"}`)) continue;
      done.add(`${next.file} ${original || "default"}`);
      explain(next, there.node, done, depth + 1);
      const text = next.code.slice(there.node.start!, there.node.end!);
      if (text.length <= 6000) theme.push(`// ${path.relative(root, next.file).split(path.sep).join("/")}\n${text}`);
    }
  };

  while (queue.length && seen.size <= MOST_FILES) {
    const { file, depth } = queue.shift()!;
    const p = load(file);
    if (!p) continue;
    const sheets: string[] = [];
    for (const node of p.ast.program.body) {
      if (node.type !== "ImportDeclaration") continue;
      const source = node.source.value;
      if (!node.specifiers.length && source.endsWith(".css") && !source.startsWith(".") && !aliased(aliases, source).length) sheets.push(`import ${JSON.stringify(source)};`);
      const next = localFile(file, source);
      if (next && depth < 3 && /\.[jt]sx$/.test(next) && !seen.has(next) && !path.relative(root, next).startsWith("..")) {
        seen.add(next);
        queue.push({ file: next, depth: depth + 1 });
      }
    }

    // Elements that set the look of what's in them.
    const found: { node: t.JSXElement; up: t.Node[] }[] = [];
    walk(p.ast, (node, up) => {
      if (node.type !== "JSXElement" || node.openingElement.name.type !== "JSXIdentifier") return;
      const name = node.openingElement.name.name;
      const from = p.imports.get(name)?.decl.source.value;
      if (!from || from.startsWith(".") || used.has(name)) return;
      const settings = node.openingElement.attributes.some((a) => a.type === "JSXAttribute" && typeof a.name.name === "string" && SETTINGS.test(a.name.name));
      const kit = kits.some((k) => packageOf(from) === k || (k.startsWith("@") && from.startsWith(`${k.split("/")[0]}/`)));
      if (kit ? /Provider$|^Theme$/.test(name) || (settings && node.children.some((c) => c.type === "JSXElement") && /theme/.test(p.code.slice(node.openingElement.start!, node.openingElement.end!))) : /ThemeProvider$/.test(name) && settings) {
        used.add(name);
        found.push({ node, up });
      }
    });
    if (!found.length && !sheets.length) continue;

    const imports = new Set<string>();
    const top = new Set<Def>();
    const inner = new Map<t.Node, t.Statement[]>();
    /** Collects what a piece needs. False when part of it comes from a caller. */
    const need = (node: t.Node, up: t.Node[], done = new Set<string>()): boolean => {
      for (const name of mentions(node)) {
        if (done.has(name)) continue;
        done.add(name);
        const fn = up.filter((u) => u.type === "FunctionDeclaration" || u.type === "ArrowFunctionExpression" || u.type === "FunctionExpression").at(-1);
        const local = fn?.body.type === "BlockStatement" ? fn.body.body.find((s) => defined(s).includes(name)) : undefined;
        if (local) {
          if (!need(local, up, done)) return false;
          inner.set(local, []);
          continue;
        }
        if (fn && fn.params.some((q) => patternNames(q).includes(name))) {
          // A function inside the piece brings its own.
          let own = false;
          walk(node, (n) => { if ((n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression") && n.params.some((q) => patternNames(q).includes(name))) own = true; });
          if (!own) return false;
          continue;
        }
        if (p.imports.has(name)) imports.add(name);
        const def = p.top.find((d) => d.names.includes(name));
        if (def && !top.has(def)) {
          top.add(def);
          need(def.node, [], done);
        }
      }
      return true;
    };
    const tags = found.map(({ node, up }) => {
      const name = (node.openingElement.name as t.JSXIdentifier).name;
      imports.add(name);
      const attributes = node.openingElement.attributes.flatMap((a) => {
        const said = p.code.slice(a.start!, a.end!);
        if (a.type === "JSXAttribute" && a.value?.type === "JSXExpressionContainer") {
          const before = [new Set(imports), new Set(top), new Map(inner)] as const;
          if (!need(a.value.expression, up)) {
            imports.clear(); before[0].forEach((i) => imports.add(i));
            top.clear(); before[1].forEach((d) => top.add(d));
            inner.clear(); before[2].forEach((v, k) => inner.set(k, v));
            wrapper.missing.push(String(a.name.name));
            return [];
          }
          if (SETTINGS.test(String(a.name.name))) {
            const done = new Set<string>();
            for (const s of inner.keys()) explain(p, s, done);
            explain(p, a.value.expression, done);
            if (a.value.expression.type !== "Identifier") theme.push(`// ${path.relative(root, file).split(path.sep).join("/")}\n<${name} ${said}>`);
          }
          return [said];
        }
        return a.type === "JSXAttribute" ? [said] : [];
      });
      // Global styles beside the app, such as a reset: `<CssBaseline />`.
      const beside = node.children.flatMap((c) => {
        if (c.type !== "JSXElement" || !c.openingElement.selfClosing || c.openingElement.name.type !== "JSXIdentifier") return [];
        const n = c.openingElement.name.name;
        const from = p.imports.get(n)?.decl.source.value;
        if (!from || from.startsWith(".") || !/Baseline|^Global|Reset|Styles$/.test(n) || c.openingElement.attributes.length) return [];
        imports.add(n);
        return [`<${n} />`];
      });
      return { name, attributes, beside };
    });
    wrapper.file ??= found.length ? path.relative(root, file).split(path.sep).join("/") : undefined;
    const lines = [...imports].map((name) => {
      const { decl, spec } = p.imports.get(name)!;
      const from = JSON.stringify(decl.source.value);
      if (spec.type === "ImportDefaultSpecifier") return `import ${name} from ${from};`;
      if (spec.type === "ImportNamespaceSpecifier") return `import * as ${name} from ${from};`;
      return `import { ${p.code.slice(spec.start!, spec.end!)} } from ${from};`;
    });
    const statements = (list: t.Node[]) => list.sort((a, b) => a.start! - b.start!).map((n) => p.code.slice(n.start!, n.end!).replace(/^export\s+(?:default\s+)?/, ""));
    wrapper.modules.push({
      dir: path.dirname(file),
      code: [
        ...sheets, ...lines, ...statements([...top].map((d) => d.node)),
        "export default function PointEditWrapper({ children }: any) {",
        ...statements([...inner.keys()]),
        `return <>${tags.map((g) => `<${g.name} ${g.attributes.join(" ")}>${g.beside.join("")}`).join("")}{children}${tags.map((g) => `</${g.name}>`).reverse().join("")}</>;`,
        "}",
      ].join("\n"),
    });
  }
  wrapper.theme = [...new Set(theme)].join("\n\n").slice(0, 3500);
  return wrapper;
}
