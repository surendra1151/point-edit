import { aliased, readAliases } from "./aliases.js";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "@babel/parser";
import type * as t from "@babel/types";
import type * as TS from "typescript";

/**
 * Strict checks on an AI code change, run before you ever see the diff:
 * it parses, it type-checks with the project's own TypeScript and tsconfig,
 * it passes the project's ESLint (when it has one), it follows the rules of
 * React, it adds nothing unsafe, and it stays accessible. Only problems the
 * change introduces count: what was already in the file isn't blamed on it.
 */

export type CheckId = "parse" | "types" | "lint" | "react" | "safety" | "a11y";
export type Check = { id: CheckId; label: string; status: "pass" | "fail" | "skipped"; problems: string[]; note?: string };

export type CheckInput = {
  root: string;
  /** Project-relative path. */
  file: string;
  absolute: string;
  before: string;
  after: string;
  /** Package names the project can import. */
  packages: Set<string>;
  /** Files that will exist once this change is written (absolute path → code), such as a new component it imports. */
  extraFiles?: Map<string, string>;
  /** Typed by the user, not generated: any amount may change. */
  byHand?: boolean;
};

const LABELS: Record<CheckId, string> = {
  parse: "Parses",
  types: "Types",
  lint: "Lint",
  react: "React rules",
  safety: "Safety",
  a11y: "Accessibility",
};

const MAX_CHANGED_LINES = 250;

const check = (id: CheckId, problems: string[], note?: string): Check => ({
  id,
  label: LABELS[id],
  status: problems.length ? "fail" : "pass",
  problems: problems.slice(0, 12),
  note,
});
const skipped = (id: CheckId, note: string): Check => ({ id, label: LABELS[id], status: "skipped", problems: [], note });

// ── AST helpers ──────────────────────────────────────────────────────────────

export function parseCode(code: string, file: string): t.File {
  return parse(code, {
    sourceType: "module",
    errorRecovery: false,
    plugins: /\.tsx?$/.test(file) ? ["jsx", "typescript"] : ["jsx"],
  });
}

type Visitor = (node: t.Node, ancestors: t.Node[]) => void;

export function walk(node: unknown, visit: Visitor, ancestors: t.Node[] = []) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit, ancestors);
    return;
  }
  const n = node as t.Node;
  if (typeof n.type !== "string") return;
  visit(n, ancestors);
  const next = [...ancestors, n];
  for (const key of Object.keys(n)) {
    if (key === "loc" || key === "start" || key === "end" || key.endsWith("Comments") || key === "extra") continue;
    walk((n as unknown as Record<string, unknown>)[key], visit, next);
  }
}

/** Findings keyed by message; a change fails only on messages that occur more often after it than before. */
type Findings = Map<string, number[]>;
const add = (findings: Findings, message: string, node: t.Node) => {
  const lines = findings.get(message) ?? [];
  lines.push(node.loc?.start.line ?? 0);
  findings.set(message, lines);
};
function introduced(before: Findings, after: Findings): string[] {
  const out: string[] = [];
  for (const [message, lines] of after) {
    const had = before.get(message)?.length ?? 0;
    if (lines.length > had) out.push(`${message} (line ${lines.slice(had).join(", ")})`);
  }
  return out;
}

const jsxName = (el: t.JSXOpeningElement) => (el.name.type === "JSXIdentifier" ? el.name.name : null);
const attr = (el: t.JSXOpeningElement, name: string) =>
  el.attributes.find(
    (a): a is t.JSXAttribute => a.type === "JSXAttribute" && a.name.type === "JSXIdentifier" && a.name.name === name,
  );
const attrText = (el: t.JSXOpeningElement, name: string) => {
  const value = attr(el, name)?.value;
  return value?.type === "StringLiteral" ? value.value : null;
};
const hasSpread = (el: t.JSXOpeningElement) => el.attributes.some((a) => a.type === "JSXSpreadAttribute");

function calleeName(node: t.CallExpression | t.NewExpression): string | null {
  const c = node.callee;
  if (c.type === "Identifier") return c.name;
  if (c.type === "MemberExpression" && c.property.type === "Identifier") {
    const object = c.object.type === "Identifier" ? c.object.name : c.object.type === "ThisExpression" ? "this" : "?";
    return `${object}.${c.property.name}`;
  }
  return null;
}

function memberText(node: t.Node): string | null {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && node.property.type === "Identifier") {
    const object = memberText(node.object);
    return object ? `${object}.${node.property.name}` : null;
  }
  return null;
}

// ── React rules ──────────────────────────────────────────────────────────────

const FUNCTION = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod"]);
const CONDITIONAL = new Set([
  "IfStatement",
  "ConditionalExpression",
  "LogicalExpression",
  "SwitchCase",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
  "TryStatement",
]);

function functionName(fn: t.Node, parent: t.Node | undefined): string | null {
  if ((fn.type === "FunctionDeclaration" || fn.type === "FunctionExpression") && fn.id) return fn.id.name;
  if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") return parent.id.name;
  // React.memo(function …) / forwardRef((props, ref) => …): the name sits on the declarator further up.
  return null;
}

function reactFindings(ast: t.File): Findings {
  const findings: Findings = new Map();
  walk(ast, (node, ancestors) => {
    if (node.type === "CallExpression") {
      const name = calleeName(node);
      const hook = name?.replace(/^React\./, "");
      if (hook && /^use[A-Z0-9]/.test(hook)) {
        // The nearest function must be a component or a custom hook, reached without conditions or loops.
        let fnIndex = -1;
        for (let i = ancestors.length - 1; i >= 0; i--) {
          if (FUNCTION.has(ancestors[i].type)) {
            fnIndex = i;
            break;
          }
        }
        if (fnIndex === -1) {
          add(findings, `${hook}() is called outside a component`, node);
          return;
        }
        const fn = ancestors[fnIndex];
        let owner = functionName(fn, ancestors[fnIndex - 1]);
        if (!owner && ancestors[fnIndex - 1]?.type === "CallExpression") {
          const declarator = ancestors
            .slice(0, fnIndex)
            .reverse()
            .find((a) => a.type === "VariableDeclarator") as t.VariableDeclarator | undefined;
          owner = declarator?.id.type === "Identifier" ? declarator.id.name : null;
        }
        if (!owner || !/^(use[A-Z0-9]|[A-Z])/.test(owner)) {
          add(findings, `${hook}() is called inside a nested function or callback, not at the top of a component`, node);
          return;
        }
        if (ancestors.slice(fnIndex + 1).some((a) => CONDITIONAL.has(a.type))) {
          add(findings, `${hook}() is called conditionally or in a loop (hooks must run in the same order every render)`, node);
        }
      }
      // Event listeners added in an effect must be removed in its cleanup.
      if (hook === "useEffect" || hook === "useLayoutEffect") {
        const effect = node.arguments[0];
        if (effect && (effect.type === "ArrowFunctionExpression" || effect.type === "FunctionExpression")) {
          let adds = 0;
          let removes = 0;
          walk(effect.body, (inner) => {
            if (inner.type !== "CallExpression") return;
            const called = calleeName(inner) ?? "";
            if (/addEventListener$/.test(called)) adds++;
            if (/removeEventListener$/.test(called)) removes++;
          });
          if (adds > removes) add(findings, `${hook} adds an event listener but its cleanup never removes it`, node);
        }
      }
      // A list rendered with .map needs a key on each element.
      if (
        node.callee.type === "MemberExpression" &&
        node.callee.property.type === "Identifier" &&
        node.callee.property.name === "map"
      ) {
        const fn = node.arguments[0];
        if (fn && (fn.type === "ArrowFunctionExpression" || fn.type === "FunctionExpression")) {
          const returned: t.Node[] = [];
          if (fn.body.type === "BlockStatement") {
            walk(fn.body, (inner, path) => {
              if (inner.type === "ReturnStatement" && inner.argument && !path.slice(1).some((p) => FUNCTION.has(p.type)))
                returned.push(inner.argument);
            });
          } else returned.push(fn.body);
          for (const value of returned) {
            const el = value.type === "ParenthesizedExpression" ? value.expression : value;
            if (el.type === "JSXElement" && !attr(el.openingElement, "key") && !hasSpread(el.openingElement)) {
              add(findings, "list items rendered with .map() need a key prop", el);
            }
          }
        }
      }
    }
  });
  return findings;
}

// ── Safety ───────────────────────────────────────────────────────────────────

const NETWORK = new Set(["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "navigator.sendBeacon", "window.fetch"]);
const NAVIGATION = /^(window\.|document\.)?location(\.href)?$/;

function safetyFindings(ast: t.File): Findings {
  const findings: Findings = new Map();
  walk(ast, (node) => {
    if (node.type === "JSXAttribute" && node.name.type === "JSXIdentifier" && node.name.name === "dangerouslySetInnerHTML") {
      add(findings, "dangerouslySetInnerHTML (injects raw HTML)", node);
    }
    if (node.type === "JSXOpeningElement") {
      const name = jsxName(node);
      if (name === "script" || name === "iframe") add(findings, `<${name}> element`, node);
      if (attrText(node, "target") === "_blank" && !/noopener|noreferrer/.test(attrText(node, "rel") ?? "")) {
        add(findings, 'target="_blank" without rel="noopener noreferrer"', node);
      }
    }
    if (node.type === "CallExpression" || node.type === "NewExpression") {
      const name = calleeName(node) ?? (node.callee.type === "Identifier" ? node.callee.name : "");
      if (name === "eval" || name === "Function" || name === "window.eval")
        add(findings, `${name}() (runs code from strings)`, node);
      if (NETWORK.has(name)) add(findings, `network call (${name}); a UI change shouldn't add one`, node);
      if (/^(window\.)?location\.(assign|replace|reload)$/.test(name) || name === "location.assign")
        add(findings, `navigation (${name})`, node);
      if (/\.insertAdjacentHTML$|^document\.write/.test(name)) add(findings, `${name} (injects raw HTML)`, node);
      if (node.type === "CallExpression" && (node.callee.type === "Import" || name === "require"))
        add(findings, "dynamic import or require()", node);
      if (name === "setTimeout" || name === "setInterval") {
        const first = node.arguments[0];
        if (first?.type === "StringLiteral") add(findings, `${name} with a string (runs code from strings)`, node);
      }
    }
    if (node.type === "AssignmentExpression") {
      const target = memberText(node.left);
      if (target && NAVIGATION.test(target)) add(findings, `navigation (assigns ${target})`, node);
      if (target && /\.(innerHTML|outerHTML)$/.test(target)) add(findings, `${target} assignment (injects raw HTML)`, node);
      if (target === "document.cookie") add(findings, "writes document.cookie", node);
    }
  });
  return findings;
}

function importsOf(ast: t.File): { source: string; line: number }[] {
  return ast.program.body
    .filter((s): s is t.ImportDeclaration => s.type === "ImportDeclaration")
    .map((s) => ({ source: s.source.value, line: s.loc?.start.line ?? 0 }));
}

function exportsOf(ast: t.File): Set<string> {
  const names = new Set<string>();
  for (const s of ast.program.body) {
    if (s.type === "ExportDefaultDeclaration") names.add("default");
    if (s.type === "ExportNamedDeclaration") {
      if (s.declaration?.type === "FunctionDeclaration" && s.declaration.id) names.add(s.declaration.id.name);
      if (s.declaration?.type === "ClassDeclaration" && s.declaration.id) names.add(s.declaration.id.name);
      if (s.declaration?.type === "VariableDeclaration") {
        for (const d of s.declaration.declarations) if (d.id.type === "Identifier") names.add(d.id.name);
      }
      if (s.declaration?.type === "TSTypeAliasDeclaration" || s.declaration?.type === "TSInterfaceDeclaration")
        names.add(s.declaration.id.name);
      for (const spec of s.specifiers) {
        if (spec.exported.type === "Identifier") names.add(spec.exported.name);
        else names.add(spec.exported.value);
      }
    }
  }
  return names;
}

const packageName = (source: string) => (source.startsWith("@") ? source.split("/").slice(0, 2).join("/") : source.split("/")[0]);

const resolvesLocally = (fromFile: string, source: string, extra?: Map<string, string>) => !!fileAt(path.resolve(path.dirname(fromFile), source), extra);

/** The file an import without its extension leads to. */
export function fileAt(base: string, extra?: Map<string, string>): string | undefined {
  const candidates = [base, ...[".ts", ".tsx", ".js", ".jsx", ".mjs", ".css", ".json", ".svg", ".png"].map((e) => base + e)];
  candidates.push(...[".ts", ".tsx", ".js", ".jsx"].map((e) => path.join(base, `index${e}`)));
  return candidates.map((c) => path.normalize(c)).find((c) => extra?.has(c) || (fs.existsSync(c) && fs.statSync(c).isFile()));
}

function changedLines(before: string, after: string): number {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) (endA--, endB--);
  return Math.max(endA - start, endB - start);
}

// ── Accessibility ────────────────────────────────────────────────────────────

const NON_INTERACTIVE = new Set([
  "div",
  "span",
  "li",
  "p",
  "section",
  "article",
  "img",
  "td",
  "tr",
  "ul",
  "header",
  "footer",
  "main",
  "nav",
]);
const FIELDS = new Set(["input", "select", "textarea"]);

function a11yFindings(ast: t.File): Findings {
  const findings: Findings = new Map();
  walk(ast, (node, ancestors) => {
    if (node.type !== "JSXOpeningElement" || hasSpread(node)) return;
    const name = jsxName(node);
    if (!name || name[0] !== name[0].toLowerCase()) return;
    if (name === "button" && !attr(node, "type")) add(findings, '<button> without type="button" (or "submit")', node);
    if (NON_INTERACTIVE.has(name) && attr(node, "onClick") && !attr(node, "role")) {
      add(findings, `<${name}> with onClick (use a <button>, or add role, tabIndex and keyboard handling)`, node);
    }
    if (name === "a" && attr(node, "onClick") && !attr(node, "href"))
      add(findings, "<a> with onClick but no href (use a <button>)", node);
    if (attr(node, "aria-haspopup") && !attr(node, "aria-expanded"))
      add(findings, "aria-haspopup without aria-expanded on the trigger", node);
    if (name === "img" && !attr(node, "alt")) add(findings, "<img> without alt", node);
    const role = attrText(node, "role");
    if ((name === "dialog" || role === "dialog") && !attr(node, "aria-label") && !attr(node, "aria-labelledby")) {
      add(findings, "dialog without aria-label or aria-labelledby", node);
    }
    if (FIELDS.has(name) && attrText(node, "type") !== "hidden") {
      const labelled = attr(node, "aria-label") || attr(node, "aria-labelledby") || attr(node, "id");
      const insideLabel = ancestors.some((a) => a.type === "JSXElement" && jsxName(a.openingElement) === "label");
      if (!labelled && !insideLabel)
        add(findings, `<${name}> without a label (wrap it in <label>, or give it id + <label htmlFor> or aria-label)`, node);
    }
    if (role === "menu") {
      const element = ancestors[ancestors.length - 1];
      let items = 0;
      walk(element, (inner) => {
        if (inner.type === "JSXOpeningElement" && /^menuitem/.test(attrText(inner, "role") ?? "")) items++;
      });
      if (!items) add(findings, 'role="menu" without role="menuitem" items', node);
    }
  });
  return findings;
}

// ── TypeScript and ESLint from the project ───────────────────────────────────

export function projectRequire(root: string) {
  return createRequire(path.join(root, "package.json"));
}

/**
 * Parsed files kept between type checks. Nearly all of a check's files are the
 * same each time (TypeScript's and React's own types), and parsing them again
 * would hold up the dev server on every save. A file is parsed again when it
 * changes on disk or the compiler options do.
 */
const parsedFiles = new Map<string, { stamp: string; file: TS.SourceFile }>();

/** Parsed project settings: the compiler options, and the files that declare global types. */
type Project = { path: string; options: TS.CompilerOptions; declarations: string[] };

/**
 * The tsconfig that covers `target`. Vite's own template has a tsconfig.json
 * with no settings, only references to tsconfig.app.json and
 * tsconfig.node.json, so those are looked through too.
 */
function projectOf(ts: typeof TS, target: string): Project | null {
  const seen = new Set<string>();
  const open = (configPath: string): { project: Project; covers: boolean } | null => {
    if (seen.has(configPath) || !ts.sys.fileExists(configPath)) return null;
    seen.add(configPath);
    const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(configPath), undefined, configPath);
    const names = parsed.fileNames.map((f) => path.normalize(f));
    const project = { path: configPath, options: parsed.options, declarations: names.filter((f) => /\.d\.[cm]?ts$/.test(f)) };
    if (names.includes(target)) return { project, covers: true };
    for (const reference of parsed.projectReferences ?? []) {
      const found = open(ts.resolveProjectReferencePath(reference));
      if (found?.covers) return found;
    }
    return { project, covers: false };
  };
  const nearest = ts.findConfigFile(path.dirname(target), ts.sys.fileExists, "tsconfig.json");
  return (nearest && open(nearest)?.project) || null;
}

/** New TypeScript errors in the changed file, checked with the project's own compiler and tsconfig. */
async function typeCheck(input: CheckInput): Promise<Check> {
  if (!/\.tsx?$/.test(input.file)) return skipped("types", "not a TypeScript file");
  let ts: typeof TS;
  try {
    ts = projectRequire(input.root)("typescript") as typeof TS;
  } catch {
    return skipped("types", "no TypeScript in this project");
  }
  try {
    // From version 7 the package holds only its version; the compiler is a program of its own.
    return typeof ts.createProgram === "function" ? checkWithCompiler(ts, input) : await checkWithNative(ts.version, input);
  } catch (err) {
    return skipped("types", `TypeScript couldn't run: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** The part of TypeScript 7's API used here. */
type NativeDiagnostic = { category: number; text: string; startPosition?: { line: number } };
type NativeProgram = {
  getConfigFileNames(): Promise<readonly string[]>;
  getSyntacticDiagnostics(file: string): Promise<readonly NativeDiagnostic[]>;
  getSemanticDiagnostics(file: string): Promise<readonly NativeDiagnostic[]>;
};
type NativeApi = {
  createSnapshot(options: { openFiles: string[]; fileSystem: unknown }): Promise<{
    operation: { openedFiles: { project: { program: NativeProgram } }[] };
    dispose(): Promise<void>;
  }>;
  close(): Promise<void>;
};
const NATIVE_ERROR = 1;
const NATIVE_TIMEOUT_MS = 20_000;

/** TypeScript 7.1 and newer. It finds the right tsconfig itself, references included. */
async function checkWithNative(version: string, input: CheckInput): Promise<Check> {
  const load = (name: string) => import(pathToFileURL(projectRequire(input.root).resolve(name)).href);
  let API: new (options: { cwd: string }) => NativeApi;
  let layer: (files: [string, string][]) => unknown;
  try {
    ({ API } = await load("typescript/async"));
    ({ createFileSystemLayer: layer } = await load("typescript/fs"));
  } catch {
    return skipped("types", `types can't be checked with TypeScript ${version}; 7.1 or newer can`);
  }
  const api = new API({ cwd: input.root });
  let config: string | undefined;
  const diagnose = async (content: string): Promise<Findings> => {
    const snapshot = await api.createSnapshot({
      openFiles: [input.absolute],
      fileSystem: layer([...(input.extraFiles ?? []), [input.absolute, content]]),
    });
    try {
      const { program } = snapshot.operation.openedFiles[0].project;
      [config] = await program.getConfigFileNames();
      const findings: Findings = new Map();
      for (const d of [...(await program.getSyntacticDiagnostics(input.absolute)), ...(await program.getSemanticDiagnostics(input.absolute))]) {
        if (d.category !== NATIVE_ERROR) continue;
        findings.set(d.text, [...(findings.get(d.text) ?? []), (d.startPosition?.line ?? -1) + 1]);
      }
      return findings;
    } finally {
      await snapshot.dispose();
    }
  };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("it took too long")), NATIVE_TIMEOUT_MS);
  });
  try {
    const problems = await Promise.race([
      (async () => introduced(await diagnose(input.before), await diagnose(input.after)))(),
      late,
    ]);
    return check("types", problems, config ? path.relative(input.root, config) : "default options");
  } finally {
    clearTimeout(timer);
    // Its program would otherwise stay open; a failure to close it doesn't change the result.
    await api.close().catch(() => {});
  }
}

/** Opens one file of the project the way its own compiler would, with `content` in place of what's on disk. */
export function fileOpener(ts: typeof TS, absolute: string, extraFiles?: Map<string, string>) {
  const target = path.normalize(absolute);
  const project = projectOf(ts, target);
  let options: TS.CompilerOptions = project?.options ?? { jsx: ts.JsxEmit.ReactJSX, strict: true };
  options = { ...options, noEmit: true, skipLibCheck: true, incremental: false, composite: false };
  const settings = `${ts.version} ${JSON.stringify(options)}`;

  const open = (content: string, old?: TS.Program): { program: TS.Program; source?: TS.SourceFile } => {
    const host = ts.createCompilerHost(options, true);
    const getSourceFile = host.getSourceFile.bind(host);
    const virtual = (name: string) => (path.normalize(name) === target ? content : extraFiles?.get(path.normalize(name)));
    host.getSourceFile = (name, language, onError, shouldCreate) => {
      const text = virtual(name);
      if (text !== undefined) return ts.createSourceFile(name, text, language, true);
      const stat = fs.statSync(name, { throwIfNoEntry: false });
      if (!stat) return getSourceFile(name, language, onError, shouldCreate);
      const stamp = `${stat.mtimeMs} ${stat.size} ${settings} ${JSON.stringify(language)}`;
      const kept = parsedFiles.get(name);
      if (kept?.stamp === stamp) return kept.file;
      const file = getSourceFile(name, language, onError, shouldCreate);
      if (file) parsedFiles.set(name, { stamp, file });
      return file;
    };
    const readFile = host.readFile.bind(host);
    host.readFile = (name) => virtual(name) ?? readFile(name);
    const fileExists = host.fileExists.bind(host);
    host.fileExists = (name) => virtual(name) !== undefined || fileExists(name);
    const program = ts.createProgram({ rootNames: [target, ...(project?.declarations ?? [])], options, host, oldProgram: old });
    return { program, source: program.getSourceFile(target) };
  };
  return { project, open };
}

/** TypeScript 6 and older. */
function checkWithCompiler(ts: typeof TS, input: CheckInput): Check {
  const { project, open } = fileOpener(ts, input.absolute, input.extraFiles);
  const diagnose = (content: string, old?: TS.Program) => {
    const { program, source: sf } = open(content, old);
    const diags = sf ? [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)] : [];
    const findings: Findings = new Map();
    for (const d of diags) {
      if (d.category !== ts.DiagnosticCategory.Error) continue;
      const message = ts.flattenDiagnosticMessageText(d.messageText, " ");
      const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
      const lines = findings.get(message) ?? [];
      lines.push(line);
      findings.set(message, lines);
    }
    return { program, findings };
  };
  const before = diagnose(input.before);
  const after = diagnose(input.after, before.program);
  return check(
    "types",
    introduced(before.findings, after.findings),
    project ? path.relative(input.root, project.path) : "default options",
  );
}

type EslintMessage = { ruleId: string | null; message: string; severity: number; line: number };
type EslintApi = {
  ESLint: new (options: { cwd: string }) => {
    lintText(code: string, o: { filePath: string }): Promise<{ messages: EslintMessage[] }[]>;
  };
};

/** New ESLint errors, with the project's own config. */
async function lint(input: CheckInput): Promise<Check> {
  let api: EslintApi;
  try {
    api = projectRequire(input.root)("eslint") as EslintApi;
  } catch {
    return skipped("lint", "no ESLint in this project; React rules are checked built in");
  }
  try {
    const eslint = new api.ESLint({ cwd: input.root });
    const run = async (code: string) => {
      const [result] = await eslint.lintText(code, { filePath: input.absolute });
      const findings: Findings = new Map();
      for (const m of result?.messages ?? []) {
        if (m.severity < 2) continue;
        const key = `${m.message}${m.ruleId ? ` (${m.ruleId})` : ""}`;
        findings.set(key, [...(findings.get(key) ?? []), m.line]);
      }
      return findings;
    };
    return check("lint", introduced(await run(input.before), await run(input.after)));
  } catch (err) {
    return skipped("lint", `ESLint couldn't run: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ── All checks ───────────────────────────────────────────────────────────────

export async function runChecks(input: CheckInput): Promise<Check[]> {
  let beforeAst: t.File;
  let afterAst: t.File;
  try {
    beforeAst = parseCode(input.before, input.file);
  } catch {
    return [skipped("parse", "the original file doesn't parse")];
  }
  try {
    afterAst = parseCode(input.after, input.file);
  } catch (err) {
    const others = (["types", "lint", "react", "safety", "a11y"] as const).map((id) => skipped(id, "the code doesn't parse"));
    return [check("parse", [err instanceof Error ? err.message : String(err)]), ...others];
  }

  // Safety: no new unsafe calls, no unknown imports, nothing exported goes missing, no sprawling rewrite.
  const safety = introduced(safetyFindings(beforeAst), safetyFindings(afterAst));
  const known = new Set(importsOf(beforeAst).map((i) => i.source));
  const aliases = readAliases(input.root);
  for (const { source, line } of importsOf(afterAst)) {
    if (known.has(source)) continue;
    if (source.startsWith(".")) {
      if (!resolvesLocally(input.absolute, source, input.extraFiles))
        safety.push(`imports "${source}", which doesn't exist (line ${line})`);
    } else if (!input.packages.has(packageName(source))) {
      const own = aliased(aliases, source);
      if (own.some((base) => fileAt(base, input.extraFiles))) continue;
      if (own.length) {
        safety.push(`imports "${source}", which doesn't exist (line ${line})`);
        continue;
      }
      safety.push(`imports "${source}", which isn't installed in this project (line ${line})`);
    }
  }
  const exportedAfter = exportsOf(afterAst);
  for (const name of exportsOf(beforeAst)) {
    if (!exportedAfter.has(name)) safety.push(`removes the export "${name}", which other files may use`);
  }
  const changed = changedLines(input.before, input.after);
  if (changed > MAX_CHANGED_LINES && !input.byHand)
    safety.push(`changes ${changed} lines; keep it under ${MAX_CHANGED_LINES} so it stays reviewable`);

  return [
    check("parse", []),
    await typeCheck(input),
    await lint(input),
    check("react", introduced(reactFindings(beforeAst), reactFindings(afterAst))),
    check("safety", safety),
    check("a11y", introduced(a11yFindings(beforeAst), a11yFindings(afterAst))),
  ];
}

export const failed = <C extends { status: string }>(checks: C[]) => checks.filter((c) => c.status === "fail");
