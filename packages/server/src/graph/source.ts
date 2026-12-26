import type * as t from "@babel/types";
import { parseCode, walk } from "../code/checks.js";

/** Another file's or a package's `name`: `default`, or `*` for all of it. */
export type From = { from: string; name: string };
export type Definition = {
  name: string;
  kind: "component" | "hook" | "other";
  line: number;
  start: number;
  end: number;
  /** `lazy(() => import("./Page"))` stands for that page. */
  lazy?: From;
};
/** `<Card.Root>` is `name: "Card", member: "Root"`. `in` is the definition it's written in, empty at the top of the file. */
export type Mention = { kind: "renders" | "uses"; in: string; name: string; member?: string; line: number; /** Named by something inside the function, such as a prop: which one it is shows only when it runs. */ inner?: true };
export type SourceFacts = {
  imports: Map<string, From>;
  exports: Map<string, From | { local: string }>;
  /** `export * from`. */
  stars: string[];
  defines: Map<string, Definition>;
  mentions: Mention[];
};

const nameOf = (n: t.Node) => (n.type === "Identifier" ? n.name : n.type === "StringLiteral" ? n.value : "");
const isFunction = (n: t.Node | null | undefined): n is t.Function => !!n && /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod)$/.test(n.type);

/** What a value is once casts are off. */
function bare(node: t.Node | null | undefined): t.Node | null | undefined {
  while (node && /^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ParenthesizedExpression)$/.test(node.type)) node = (node as t.TSAsExpression).expression;
  return node;
}

/** The name at the end of what is called: `create` in `create<State>()(…)`, `memo` in `React.memo(…)`. */
function calledName(node: t.Node | null | undefined): string {
  let at = bare(node);
  while (at?.type === "CallExpression") at = bare(at.callee);
  return at?.type === "Identifier" ? at.name : at?.type === "MemberExpression" && at.property.type === "Identifier" ? at.property.name : "";
}

function kindOf(name: string, value: t.Node | null | undefined): Definition["kind"] {
  if (/^use[A-Z\d]/.test(name)) return "hook";
  if (!/^[A-Z]/.test(name) || !value) return "other";
  if (isFunction(value) || value.type === "ClassDeclaration" || value.type === "ClassExpression" || value.type === "TaggedTemplateExpression") return "component";
  // `Dialog = Primitive.Root` is one too; `STEPS = config.steps` isn't.
  if (value.type === "MemberExpression") return value.property.type === "Identifier" && /^[A-Z]/.test(value.property.name) && /[a-z]/.test(name) ? "component" : "other";
  return value.type === "CallExpression" && /^(?:memo|forwardRef|lazy|styled|observer|dynamic|chakra|motion|create)$/.test(calledName(value)) ? "component" : "other";
}

/** `lazy(() => import("./Page"))`, also with `.then((m) => ({ default: m.Page }))`. */
function lazyOf(value: t.Node | null | undefined): From | undefined {
  if (value?.type !== "CallExpression" || !/^(?:lazy|dynamic)$/.test(calledName(value))) return;
  let from = "";
  let name = "default";
  walk(value, (n) => {
    if (n.type === "CallExpression" && n.callee.type === "Import" && n.arguments[0]?.type === "StringLiteral") from ||= n.arguments[0].value;
    if (n.type === "ImportExpression" && n.source.type === "StringLiteral") from ||= n.source.value;
    if (n.type === "ObjectProperty" && nameOf(n.key) === "default" && n.value.type === "MemberExpression") name = nameOf(n.value.property);
  });
  return from ? { from, name } : undefined;
}

function patternNames(node: t.Node | null | undefined): string[] {
  switch (node?.type) {
    case "Identifier": return [node.name];
    case "AssignmentPattern": return patternNames(node.left);
    case "RestElement": return patternNames(node.argument);
    case "ArrayPattern": return node.elements.flatMap(patternNames);
    case "ObjectPattern": return node.properties.flatMap((p) => patternNames(p.type === "RestElement" ? p : p.value));
    case "TSParameterProperty": return patternNames(node.parameter);
    default: return [];
  }
}

function declared(node: t.Node): string[] {
  if (node.type === "VariableDeclaration") return node.declarations.flatMap((d) => patternNames(d.id));
  if ((node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") && node.id) return [node.id.name];
  return [];
}

/** What one source file says about itself. Throws when it doesn't parse. */
export function readSource(file: string, code: string): SourceFacts {
  const ast = parseCode(code, file);
  const facts: SourceFacts = { imports: new Map(), exports: new Map(), stars: [], defines: new Map(), mentions: [] };
  const define = (name: string, node: t.Node, value: t.Node | null | undefined) => {
    const lazy = lazyOf(value);
    facts.defines.set(name, { name, kind: kindOf(name, value), line: node.loc!.start.line, start: node.start!, end: node.end!, ...(lazy && { lazy }) });
  };
  for (const statement of ast.program.body) {
    if (statement.type === "ImportDeclaration") {
      if (statement.importKind === "type") continue;
      for (const s of statement.specifiers) {
        if (s.type === "ImportSpecifier" && s.importKind === "type") continue;
        facts.imports.set(s.local.name, { from: statement.source.value, name: s.type === "ImportSpecifier" ? nameOf(s.imported) : s.type === "ImportDefaultSpecifier" ? "default" : "*" });
      }
      continue;
    }
    if (statement.type === "ExportAllDeclaration") {
      if (statement.exportKind !== "type") facts.stars.push(statement.source.value);
      continue;
    }
    let node: t.Node = statement;
    let how: "named" | "default" | undefined;
    if (statement.type === "ExportNamedDeclaration") {
      if (!statement.declaration) {
        if (statement.exportKind === "type") continue;
        for (const s of statement.specifiers) {
          if (s.type === "ExportNamespaceSpecifier") facts.exports.set(s.exported.name, { from: statement.source!.value, name: "*" });
          if (s.type === "ExportSpecifier") facts.exports.set(nameOf(s.exported), statement.source ? { from: statement.source.value, name: s.local.name } : { local: s.local.name });
        }
        continue;
      }
      [node, how] = [statement.declaration, "named"];
    } else if (statement.type === "ExportDefaultDeclaration") {
      [node, how] = [bare(statement.declaration)!, "default"];
      // `export default memo(Card)` is Card.
      const inner = node.type === "CallExpression" ? node.arguments.find((a) => a.type === "Identifier") : node;
      if (inner?.type === "Identifier") {
        facts.exports.set("default", { local: inner.name });
        continue;
      }
    }
    const names: string[] = [];
    if (node.type === "VariableDeclaration") {
      for (const d of node.declarations) for (const name of patternNames(d.id)) {
        define(name, d, d.id.type === "Identifier" ? bare(d.init) : undefined);
        names.push(name);
      }
    } else if (isFunction(node) || node.type === "ClassDeclaration" || how === "default") {
      const name = ("id" in node && node.id?.type === "Identifier" && node.id.name) || (how === "default" ? "default" : "");
      if (!name) continue;
      define(name, node, node);
      if (name === "default" && (isFunction(node) || node.type === "CallExpression")) facts.defines.get(name)!.kind = "component";
      names.push(name);
    }
    if (how === "named") for (const name of names) facts.exports.set(name, { local: name });
    if (how === "default" && names[0]) facts.exports.set("default", { local: names[0] });
  }

  const own = [...facts.defines.values()];
  const inside = (at: number) => own.find((d) => at >= d.start && at < d.end)?.name ?? "";
  const scopes = new Map<t.Node, Set<string>>();
  /** The names a function or block sets up for what's in it. */
  const scope = (node: t.Node): Set<string> => {
    let names = scopes.get(node);
    if (!names) {
      names = new Set([
        ...(isFunction(node) ? node.params.flatMap(patternNames) : []),
        ...(node.type === "BlockStatement" ? node.body.flatMap(declared) : []),
      ]);
      scopes.set(node, names);
    }
    return names;
  };
  walk(ast.program, (node, up) => {
    const mention = (kind: Mention["kind"], name: string, member?: string) =>
      facts.mentions.push({
        kind, in: inside(node.start!), name, line: node.loc!.start.line, ...(member && { member }),
        ...(up.some((u) => (isFunction(u) || u.type === "BlockStatement") && scope(u).has(name)) && { inner: true as const }),
      });
    if (node.type === "JSXOpeningElement") {
      let tag: t.Node = node.name;
      let member: string | undefined;
      while (tag.type === "JSXMemberExpression") [member, tag] = [tag.property.name, tag.object];
      if (tag.type === "JSXIdentifier" && (member || /^[A-Z]/.test(tag.name)) && tag.name !== "this") mention("renders", tag.name, member);
    } else if (node.type === "CallExpression") {
      const callee = bare(node.callee);
      if (callee?.type === "Identifier" && /^use[A-Z\d]/.test(callee.name)) mention("uses", callee.name);
      else if (callee?.type === "MemberExpression" && callee.object.type === "Identifier" && callee.property.type === "Identifier" && /^use[A-Z\d]/.test(callee.property.name)) mention("uses", callee.object.name, callee.property.name);
    }
  });
  return facts;
}
