import { SourceMap } from "node:module";
import type * as t from "@babel/types";
import { parseCode, walk } from "../code/checks.js";

/**
 * Says why a component crashed without repeating its message, which can hold
 * text from the page: only the kind of error, code names and the line.
 */

const NAME = "([\\w$.[\\]]{1,60})";
const REACT: Record<string, string> = {
  "31": "An object or a function is rendered as text. Render one of its fields.",
  "130": "An undefined component is rendered. Check its import and export.",
  "185": "State is updated in an endless loop. Check effects that set the state they depend on.",
  "300": "Fewer hooks ran than before. Keep every hook above any early return.",
  "310": "More hooks ran than before. Keep every hook above any early return.",
  "321": "A hook is called outside a component.",
};
const RENDER_LOOP = "Too many re-renders: state is set while the component renders. Set state only in event handlers and effects, and compute values such as validity without setting state.";

const KINDS: [name: string, pattern: RegExp, text: (m: RegExpExecArray) => string][] = [
  ["ReferenceError", new RegExp(`^Cannot access '${NAME}' before initialization`), (m) => `${m[1]} is used before it is declared. Move its declaration above the first use.`],
  ["ReferenceError", new RegExp(`^${NAME} is not defined`), (m) => `${m[1]} is not defined.`],
  ["TypeError", new RegExp(`^Cannot read properties of (undefined|null) \\(reading '${NAME}'\\)`), (m) => `Reads "${m[2]}" of ${m[1]}. Check the value exists first.`],
  ["TypeError", new RegExp(`^${NAME} is not a function`), (m) => `${m[1]} is not a function.`],
  ["TypeError", new RegExp(`^${NAME} is not iterable`), (m) => `${m[1]} is not iterable.`],
  ["TypeError", /^Assignment to constant variable/, () => "A const is assigned again."],
  ["RangeError", /^Maximum call stack size exceeded/, () => "A function calls itself without end."],
  ["RangeError", /^Invalid (time value|currency code|language tag|time zone)/, (m) => `Invalid ${m[1]} passed to a date or number formatter.`],
];

/** The line in the candidate a bundled stack points at. */
function originalLine(stack: string, map: SourceMap | undefined, file: string): number | undefined {
  for (const m of map ? stack.matchAll(/:(\d+):(\d+)\)?$/gm) : []) {
    const entry = map!.findEntry(Number(m[1]) - 1, Number(m[2]) - 1);
    if ("originalSource" in entry && entry.originalSource?.replace(/\\/g, "/").endsWith(file)) return entry.originalLine + 1;
  }
}

type Fn = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;
const isFn = (n: t.Node): n is Fn => n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression";
const lastFn = (up: t.Node[]) => up.reduce((last, n, i) => (isFn(n) ? i : last), -1);
const called = (n: t.Node) => (n.type === "CallExpression" && n.callee.type === "Identifier" ? n.callee.name : undefined);

/** Where rendering itself sets state, directly or through a function of the component. */
export function renderSetsState(code: string, file: string): number | undefined {
  try {
    const ast = parseCode(code, file);
    const setters = new Set<string>();
    walk(ast, (n) => {
      if (n.type === "VariableDeclarator" && n.id.type === "ArrayPattern" && n.init?.type === "CallExpression" && n.id.elements[1]?.type === "Identifier") {
        const { callee } = n.init;
        const hook = callee.type === "Identifier" ? callee.name : callee.type === "MemberExpression" && callee.property.type === "Identifier" ? callee.property.name : "";
        if (hook === "useState" || hook === "useReducer") setters.add(n.id.elements[1].name);
      }
    });
    // Functions that set state when called, directly.
    const nameOf = (fn: Fn, parent?: t.Node) =>
      fn.type === "FunctionDeclaration" ? fn.id?.name : parent?.type === "VariableDeclarator" && parent.id.type === "Identifier" ? parent.id.name : undefined;
    const risky = new Set(setters);
    walk(ast, (n, up) => {
      if (!setters.has(called(n) ?? "")) return;
      const i = lastFn(up);
      const name = i >= 0 ? nameOf(up[i] as Fn, up[i - 1]) : undefined;
      if (name && /^[a-z]/.test(name)) risky.add(name);
    });
    let line: number | undefined;
    walk(ast, (n, up) => {
      if (line || !risky.has(called(n) ?? "")) return;
      const i = lastFn(up);
      const name = i >= 0 ? nameOf(up[i] as Fn, up[i - 1]) : undefined;
      if (name && /^[A-Z]/.test(name)) line = n.loc?.start.line;
    });
    return line;
  } catch {
    return;
  }
}

/** Props the component needs and has no default for. A preview passes none. */
export function propsWithoutDefault(code: string, file: string): string[] {
  try {
    for (const s of parseCode(code, file).program.body) {
      if (s.type !== "ExportDefaultDeclaration" || s.declaration.type !== "FunctionDeclaration") continue;
      const props = s.declaration.params[0];
      if (props?.type !== "ObjectPattern") return [];
      return props.properties.flatMap((p) =>
        p.type === "ObjectProperty" && p.key.type === "Identifier" && p.value.type !== "AssignmentPattern" && !/^(?:children|className|style|id|on[A-Z]\w*)$/.test(p.key.name) ? [p.key.name] : []);
    }
  } catch {
    // Reported as a syntax error.
  }
  return [];
}

export function runtimeProblem(error: Error, map: SourceMap | undefined, code: string, file: string): string {
  const { message } = error;
  let line = originalLine(error.stack ?? "", map, file.split("/").at(-1)!);
  let text = "Check default props and dependencies.";
  const react = /^Minified React error #(\d+)/.exec(message)?.[1];
  if (react === "301") {
    text = RENDER_LOOP;
    line = renderSetsState(code, file) ?? line;
  } else if (react && REACT[react]) text = REACT[react];
  else {
    for (const [name, pattern, say] of KINDS) {
      const m = error.name === name && pattern.exec(message);
      if (m) {
        text = say(m);
        break;
      }
    }
  }
  const bare = error.name === "TypeError" ? propsWithoutDefault(code, file) : [];
  if (bare.length) text += ` The preview passes no props, and ${bare.slice(0, 6).join(", ")} ${bare.length > 1 ? "have" : "has"} no default. Give every prop a default with realistic sample data.`;
  return `React runtime error. ${text}${line ? ` (line ${line})` : ""}`;
}

export const readMap = (json: string | undefined): SourceMap | undefined => {
  try {
    return json ? new SourceMap(JSON.parse(json)) : undefined;
  } catch {
    return;
  }
};
