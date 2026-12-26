import type * as t from "@babel/types";
import { parseCode, walk } from "../code/checks.js";

const HOOKS = new Set(["useState", "useEffect", "useMemo", "useCallback", "useRef", "useId", "useReducer", "useLayoutEffect", "useContext", "useTransition", "useDeferredValue"]);

/** Every name the file declares or imports, wherever it is. */
function declared(ast: t.File) {
  const names = new Set<string>();
  const add = (p: t.Node | null | undefined): void => {
    if (!p) return;
    if (p.type === "Identifier") names.add(p.name);
    else if (p.type === "ObjectPattern") p.properties.forEach(x => add(x.type === "RestElement" ? x.argument : x.value));
    else if (p.type === "ArrayPattern") p.elements.forEach(add);
    else if (p.type === "AssignmentPattern") add(p.left);
    else if (p.type === "RestElement") add(p.argument);
  };
  walk(ast, node => {
    if (/^Import(?:Default|Namespace)?Specifier$/.test(node.type)) add((node as t.ImportSpecifier).local);
    else if (node.type === "VariableDeclarator") add(node.id);
    else if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
      if ("id" in node) add(node.id);
      node.params.forEach(add);
    } else if (node.type === "ClassDeclaration") add(node.id);
  });
  return names;
}

/** Imports the code uses and forgot: React, its hooks, and the project's own components. */
function missingImports(ast: t.File, known: Map<string, string>) {
  const names = declared(ast);
  const hooks = new Set<string>();
  const components = new Set<string>();
  let react = false;
  walk(ast, node => {
    if (node.type === "MemberExpression" && node.object.type === "Identifier" && node.object.name === "React") react = true;
    if (node.type === "TSQualifiedName" && node.left.type === "Identifier" && node.left.name === "React") react = true;
    if (node.type === "CallExpression" && node.callee.type === "Identifier" && HOOKS.has(node.callee.name) && !names.has(node.callee.name)) hooks.add(node.callee.name);
    if (node.type === "JSXOpeningElement" && node.name.type === "JSXIdentifier" && known.has(node.name.name) && !names.has(node.name.name)) components.add(node.name.name);
  });
  return [
    ...(react && !names.has("React") ? ['import * as React from "react";'] : []),
    ...(hooks.size ? [`import { ${[...hooks].join(", ")} } from "react";`] : []),
    ...[...components].map(c => known.get(c)!),
  ];
}

/** Next.js renders a file on the server unless it says otherwise, and there state and handlers don't work. */
function interactive(ast: t.File) {
  let found = false;
  walk(ast, node => {
    if (node.type === "CallExpression") {
      const c = node.callee.type === "MemberExpression" ? node.callee.property : node.callee;
      if (c.type === "Identifier" && HOOKS.has(c.name) && c.name !== "useId") found = true;
    }
    if (node.type === "JSXAttribute" && /^on[A-Z]/.test(String(node.name.name))) found = true;
  });
  return found;
}

// Patch only unambiguous syntax nodes, without printing or reformatting the rest of the file.
export function correctDraft(source: string, file: string, name: string, known = new Map<string, string>(), client = false) {
  const fixes = new Set<string>();
  const fenced = /^\s*```(?:tsx?|jsx?|javascript|typescript)?\s*\n([\s\S]*?)\n```\s*$/i.exec(source);
  const code = fenced?.[1] ?? source;
  if (fenced) fixes.add("code fence");
  const edits: { start: number; end: number; text: string }[] = [];
  try {
    const ast = parseCode(code, file);
    const body = ast.program.body;
    const hasDefault = body.some(s => s.type === "ExportDefaultDeclaration" ||
      (s.type === "ExportNamedDeclaration" && s.specifiers.some(x => x.exported.type === "Identifier" && x.exported.name === "default")));
    for (const s of body) {
      if (!hasDefault && s.type === "FunctionDeclaration" && s.id?.name === name && s.body && s.start != null) {
        edits.push({ start: s.start, end: s.start, text: "export default " });
        fixes.add("component export");
      }
      if (s.type !== "ImportDeclaration" || s.source.value !== "react" || s.importKind === "type") continue;
      const first = s.specifiers[0];
      if (first?.type !== "ImportDefaultSpecifier" || first.local.name !== "React" || first.start == null || first.end == null) continue;
      const next = s.specifiers[1];
      if (next && (next.type !== "ImportSpecifier" || next.start == null || !/^\s*,\s*\{\s*$/.test(code.slice(first.end, next.start)))) continue;
      edits.push({ start: first.start, end: next?.start ?? first.end,
        text: next ? '* as React from "react";\nimport { ' : "* as React" });
      fixes.add("React namespace");
    }
    const missing = missingImports(ast, known);
    if (missing.length) {
      // After any directive such as "use client".
      const at = ast.program.directives.at(-1)?.end ?? 0;
      edits.push({ start: at, end: at, text: (at ? "\n" : "") + missing.join("\n") + (at ? "" : "\n") });
      fixes.add("missing imports");
    }
    if (client && !ast.program.directives.some(d => d.value.value === "use client") && interactive(ast)) {
      edits.push({ start: 0, end: 0, text: '"use client";\n\n' });
      fixes.add("use client");
    }
    walk(ast, node => {
      // Only keeps a click from reaching what's behind it: not something to press, so say so.
      if (node.type !== "JSXOpeningElement" || node.name.type !== "JSXIdentifier" || node.name.name !== "div" || node.name.end == null) return;
      if (node.attributes.some(a => a.type === "JSXSpreadAttribute" || a.name.name === "role")) return;
      const click = node.attributes.find(a => a.type === "JSXAttribute" && a.name.name === "onClick") as t.JSXAttribute | undefined;
      const fn = click?.value?.type === "JSXExpressionContainer" ? click.value.expression : undefined;
      if (fn?.type !== "ArrowFunctionExpression") return;
      const only = fn.body.type !== "BlockStatement" ? fn.body
        : fn.body.body.length === 1 && fn.body.body[0].type === "ExpressionStatement" ? fn.body.body[0].expression : undefined;
      if (only?.type !== "CallExpression" || only.callee.type !== "MemberExpression" || only.callee.property.type !== "Identifier" || only.callee.property.name !== "stopPropagation") return;
      edits.push({ start: node.name.end, end: node.name.end, text: ' role="presentation"' });
      fixes.add("click boundary role");
    });
    walk(ast, (node, parents) => {
      if (node.type !== "JSXOpeningElement" || node.name.type !== "JSXIdentifier" || node.name.name !== "button" || node.name.end == null) return;
      if (node.attributes.some(a => a.type === "JSXSpreadAttribute" || ["type","form"].includes(String(a.name.name)))) return;
      if (parents.some(p => p.type === "JSXElement" && p.openingElement.name.type === "JSXIdentifier" && p.openingElement.name.name === "form")) return;
      if (!node.attributes.some(a => a.type === "JSXAttribute" && a.name.name === "onClick")) return;
      edits.push({ start: node.name.end, end: node.name.end, text: ' type="button"' });
      fixes.add("button type");
    });
  } catch { return { code, fixes: [...fixes] }; }
  let result = code;
  for (const e of edits.sort((a,b) => b.start - a.start)) result = result.slice(0,e.start) + e.text + result.slice(e.end);
  return { code: result, fixes: [...fixes] };
}
