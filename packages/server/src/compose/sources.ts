import type * as t from "@babel/types";
import type { DataSource, Given } from "@point-edit/core";
import { parseCode, walk } from "../code/checks.js";
import { usesNextApp } from "../code/context.js";
import { projectGraph, type ProjectGraph } from "../graph/graph.js";
import { cantKeep, free, RESERVED, isClient, quotes, squash, type Change, type Fail, type Here } from "./actions.js";
import { bare, written } from "./literals.js";
import { importLine, importPath } from "./place.js";
import { bodyOf, reachOf } from "./scope.js";
import { inside, probe, reading, shapesAt, type Shape } from "./shapes.js";

/**
 * What of the app gives data or takes it: its hooks and stores, the functions
 * that make its requests, and values it exports. Each is known by its type,
 * never by the library behind it, so what's written fits what comes back.
 */

export type Found = {
  id: string;
  name: string;
  kind: DataSource["kind"] | "run";
  file?: string;
  /** What using it gives, once it's there. */
  shape: Shape;
  takes: NonNullable<Shape["takes"]>;
  /** Taken from a store by a function that picks. */
  picks?: boolean;
  /** For one that's here: what came with it from the same place, such as `isLoading`. */
  beside?: { name: string; shape: Shape }[];
};

const MOST = 120;
const kept = new WeakMap<ProjectGraph, Found[]>();
const CALLED = /^[a-z_$][\w$]*$/;
const TOOLING = /(?:^|\/)(?:[\w.-]+\.config|setupTests|vite-env\.d|next-env\.d|middleware)\.[cm]?[jt]s$|\.d\.ts$/;

/** What to call a default export without a name of its own: as its file, or the folder of an `index`. */
const calledAs = (file: string) => {
  const parts = file.replace(/\.\w+$/, "").split("/");
  const word = parts.at(-1) === "index" ? (parts.at(-2) ?? "data") : parts.at(-1)!;
  const name = word.replace(/[^A-Za-z\d]+(.)?/g, (_, c?: string) => c?.toUpperCase() ?? "").replace(/^[^A-Za-z]+/, "");
  const small = name && name[0].toLowerCase() + name.slice(1);
  return CALLED.test(small) && !RESERVED.test(small) ? small : `${small || "the"}Data`;
};
/** What the project's own files export that gives or takes data. */
export function exported(root: string): Found[] {
  const graph = projectGraph(root);
  const before = kept.get(graph);
  if (before) return before;
  const uses = new Map<string, number>();
  for (const list of graph.imports.values()) for (const i of list) uses.set(`${i.to}#${i.name}`, (uses.get(`${i.to}#${i.name}`) ?? 0) + 1);
  const all = [...graph.files.values()].flatMap(({ file, facts }) =>
    TOOLING.test(file)
      ? []
      : [...facts.exports].flatMap(([as, e]) => {
          const local = "local" in e ? e.local : undefined;
          if (!local || facts.defines.get(local)?.kind === "component" || !(CALLED.test(local) || /^[A-Z][A-Z\d_]*$/.test(local))) return [];
          return [{ id: `${file}#${local}`, file, name: local === "default" ? calledAs(file) : local, as: as === "default" ? ("default" as const) : ("named" as const), exported: as, uses: uses.get(`${file}#${as}`) ?? 0 }];
        }),
  )
    .sort((a, b) => b.uses - a.uses || (a.id < b.id ? -1 : 1))
    .slice(0, MOST);
  const beside = [...graph.files.keys()].find((f) => /\.tsx$/.test(f)) ?? [...graph.files.keys()][0];
  if (!beside || !all.length) return [];
  const shapes = probe(
    root,
    beside,
    all.map((x, i) => {
      const from = importPath(beside.replace(/[^/]*$/, "pe-probe.tsx"), x.file);
      return x.as === "default" ? `import pes${i} from "${from}";` : `import { ${x.exported} as pes${i} } from "${from}";`;
    }),
    all.map((_, i) => `pes${i}`),
  );
  const selects = (name: string) => [...graph.files.values()].some((f) => new RegExp(`\\b${name}\\(\\s*\\(?\\w+\\)?\\s*=>`).test(f.code));
  const out = all.flatMap((x, i): Found[] => {
    const shape = shapes?.[i];
    if (!shape || shape.any) return [];
    const base = { id: x.id, name: x.name, file: x.file };
    const takes = (shape.takes ?? []).filter((p) => !p.optional);
    if (/^use[A-Z\d]/.test(x.name)) return shape.gives ? [{ ...base, kind: "hook", shape: shape.gives, takes, ...(selects(x.name) && { picks: true }) }] : [];
    if (shape.takes) return shape.waits ? [{ ...base, kind: "request", shape: shape.gives!, takes: shape.takes }] : [];
    return inside(shape, (s) => s.kind === "list").length ? [{ ...base, kind: "value", shape, takes: [] }] : [];
  });
  kept.set(graph, out);
  return out;
}

/** The same for what the component has already: what's passed in, its state, what its hooks gave. */
export function atHand(here: Here): Found[] {
  const { root, file, code, path, component } = here;
  const { reach } = reachOf(root, file, code, path, component);
  const names = reach.map((r) => r.name).filter((n) => CALLED.test(n) && !/^use[A-Z]/.test(n));
  const bound = names.map((name) => ({ name, binding: path.scope.getBinding(name)! })).filter((x) => x.binding);
  const shapes = shapesAt(root, file, code, bound.map(({ name, binding }) => ({ name, at: binding.identifier.start! })));
  if (!shapes) return [];
  return bound.flatMap(({ name, binding }): Found[] => {
    const shape = shapes.get(name);
    if (!shape || shape.any) return [];
    const same = bound.filter((b) => b.name !== name && b.binding.path.node === binding.path.node && binding.path.isVariableDeclarator() && shapes.get(b.name));
    if (shape.takes) return [{ id: name, name, kind: "run", shape: shape.gives!, takes: shape.takes }];
    return [{ id: name, name, kind: "here", shape, takes: [], ...(same.length && { beside: same.map((b) => ({ name: b.name, shape: shapes.get(b.name)! })) }) }];
  });
}

const LOADING = /^(?:is)?(?:Loading|Pending)$/i;
const FAILED = [/^isError$/, /^(?:error|failed|loadError)$/i];
export function flagsOf(fields: { name: string; shape: Shape }[]): { loading?: string; failed?: { name: string; test: string } } {
  const loading = fields.find((f) => LOADING.test(f.name) && f.shape.kind === "boolean")?.name;
  const failed = FAILED.map((r) => fields.find((f) => r.test(f.name) && !f.shape.takes)).find(Boolean);
  return { ...(loading && { loading }), ...(failed && { failed: { name: failed.name, test: failed.shape.kind === "boolean" ? failed.name : `!!${failed.name}` } }) };
}
export const fieldsOf = (s: Shape) => (s.fields ?? []).map((f) => ({ name: f.name, shape: f as Shape }));

const SCALAR = /^(?:text|number|choice|boolean)$/;
export function needOf(takes: Found["takes"]): { needs?: DataSource["needs"]; why?: string } {
  const needed = takes.filter((p) => !p.optional);
  if (!needed.length) return {};
  if (needed.length > 1) return { why: `It has to be given ${needed.length} things (${needed.map((p) => p.name).join(", ")}), so use it in the code.` };
  const [p] = needed;
  if (!SCALAR.test(p.kind)) return { why: `It has to be given ${p.name} (${p.text.slice(0, 60)}), so use it in the code.` };
  return { needs: { name: p.name, kind: p.kind, ...(p.choices && { choices: p.choices }) } };
}

export function giveText(here: Here, given: Given | undefined, needs: DataSource["needs"], values: Found[]): string | Fail {
  if (!needs) return "";
  if (!given) return { error: `Say what to give it as ${needs.name}.` };
  if ("name" in given) {
    const hit = values.find((v) => v.name === given.name);
    if (!hit || !SCALAR.test(hit.shape.kind)) return { error: `There's no value called ${given.name} that could be given.` };
    // Inside a list there's one per item, but data is loaded once for the component.
    if (here.path.scope.getBinding(given.name)?.scope !== here.component.path.scope) return { error: `${given.name} belongs to one item of a list, and data is loaded for the whole component. Make the item a component of its own first.` };
    return given.name;
  }
  const { value } = given;
  const fits = needs.kind === "number" ? typeof value === "number" && Number.isFinite(value) : needs.kind === "boolean" ? typeof value === "boolean" : typeof value === "string" && (needs.kind !== "choice" || Boolean(needs.choices?.includes(value)));
  return fits ? written(value, quotes(here.code)) : { error: `${needs.name} can't be that.` };
}

/** What to call the things of a source: `getProducts` gives products. */
export function nounOf(name: string): string {
  const words = name.replace(/^(?:use|get|fetch|load|list|find|query|read)(?=[A-Z])/, "").replace(/(?:Query|Data|List|Store)$/, "");
  return /^[A-Z]/.test(words) ? words[0].toLowerCase() + words.slice(1) : words && words !== name ? words : /^[A-Z\d_]+$/.test(name) ? name.toLowerCase().replace(/_(\w)/g, (_, c: string) => c.toUpperCase()) : name;
}
const VAGUE = /^(?:data|items|results?|value|list|entries|rows|records|response)$/;

/** Where the source's data is once it's brought in, and what says that it's coming or failed. */
export type Brought = { base: string; shape: Shape; /** `base` is the first step of the path already. */ took?: true; loading?: string; failed?: string };
type Way = (change: Change) => Brought | Fail;

const nameFor = (wanted: string, code: string) => (/^[a-z_$][\w$]*$/.test(wanted) ? free(wanted, code) : free("data", code));

type Wants = { loading: boolean; failed: boolean; /** That it found nothing is told from not having looked yet. */ missing?: boolean };
/** What's asked for of what a source says about itself. Without a word that it's loading, that it failed says when it isn't. */
const only = (flags: ReturnType<typeof flagsOf>, w: Wants): ReturnType<typeof flagsOf> => ({
  ...(w.loading && flags.loading && { loading: flags.loading }),
  ...((w.failed || (w.loading && !flags.loading)) && flags.failed && { failed: flags.failed }),
});

/** Ways to bring a source into the component, the best first. `at` is the path to what's wanted of it. */
export function waysToBring(here: Here, source: Found, at: string, given: string, wants: Wants): Way[] | Fail {
  const { root, file, code, component } = here;
  if (source.kind === "here") {
    const flags = flagsOf(source.beside ?? fieldsOf(source.shape));
    const own = (n?: string) => (n && !source.beside ? `${source.name}.${n}` : n);
    return [() => ({ base: source.name, shape: source.shape, loading: own(flags.loading), failed: flags.failed && `${flags.failed.test.startsWith("!!") ? "!!" : ""}${own(flags.failed.name)}` })];
  }
  const origin = projectGraph(root).files.get(source.file!)!;
  const as = [...origin.facts.exports].find(([, e]) => "local" in e && `${source.file}#${e.local}` === source.id)![0];
  const bring = (change: Change) => {
    if (source.file !== file) change.imports.push({ name: source.name, line: importLine(as === "default" ? source.name : as, as === "default" ? "default" : "named", importPath(file, source.file!)).replace(`{ ${as} }`, as === source.name ? `{ ${as} }` : `{ ${as} as ${source.name} }`) });
  };
  if (source.kind === "value") return [(change) => (bring(change), (change.server = true), { base: source.name, shape: source.shape })];

  const noun = nounOf(source.name);
  const waits = Boolean(component.path.node.async);
  if (source.kind === "request" && waits)
    return [
      (change) => {
        bring(change);
        change.server = true;
        const held = nameFor(noun, code);
        change.lines.push(`const ${held} = await ${source.name}(${given});`);
        return { base: held, shape: source.shape };
      },
    ];
  const stopped = cantKeep(here);
  if (stopped) return { error: stopped };

  if (source.kind === "hook") {
    return [
      (change) => {
        bring(change);
        const [first = ""] = at.split(".");
        const { shape } = source;
        const flags = only(flagsOf(fieldsOf(shape)), wants);
        const wanted = [...new Set([first, flags.loading, flags.failed?.name].filter((n): n is string => Boolean(n)))];
        const field = (n: string) => shape.fields!.find((f) => f.name === n)! as Shape;
        // Used in the component already: what's missing is taken from that call.
        const before = bodyOf(component.path.node)
          .flatMap((s) => (s.type === "VariableDeclaration" ? s.declarations : []))
          .find((d) => {
            const call = bare(d.init);
            return call?.type === "CallExpression" && call.callee.type === "Identifier" && call.callee.name === source.name && squash(call.arguments.map((a) => code.slice(a.start!, a.end!)).join(", ")) === given;
          });
        if (before?.id.type === "Identifier") {
          const held = before.id.name;
          return { base: held, shape, loading: flags.loading && `${held}.${flags.loading}`, failed: flags.failed && flags.failed.test.replace(flags.failed.name, `${held}.${flags.failed.name}`) };
        }
        const names = new Map<string, string>();
        const says = (n: string) => {
          const called = nameFor(n === first && VAGUE.test(n) ? noun : n, code);
          names.set(n, called);
          return called === n ? n : `${n}: ${called}`;
        };
        if (!first || shape.maybe) {
          const held = nameFor(noun, code);
          change.lines.push(`const ${held} = ${source.name}(${given});`);
          return { base: held, shape };
        }
        if (before?.id.type === "ObjectPattern" && !before.id.properties.some((p) => p.type === "RestElement")) {
          const pattern = before.id;
          for (const p of pattern.properties) if (p.type === "ObjectProperty" && p.key.type === "Identifier") {
            const local = p.value.type === "Identifier" ? p.value.name : p.value.type === "AssignmentPattern" && p.value.left.type === "Identifier" ? p.value.left.name : undefined;
            if (local && wanted.includes(p.key.name)) names.set(p.key.name, local);
          }
          const more = wanted.filter((n) => !names.has(n)).map(says);
          if (more.length) change.edits.push(pattern.properties.length ? { at: pattern.properties.at(-1)!.end!, text: `, ${more.join(", ")}` } : { at: pattern.start!, drop: pattern.end! - pattern.start!, text: `{ ${more.join(", ")} }` });
        } else if (source.picks && !given) {
          for (const n of wanted) {
            says(n);
            change.lines.push(`const ${names.get(n)} = ${source.name}((state) => state.${n});`);
          }
        } else change.lines.push(`const { ${wanted.map(says).join(", ")} } = ${source.name}(${given});`);
        const failed = flags.failed && flags.failed.test.replace(flags.failed.name, names.get(flags.failed.name)!);
        return { base: names.get(first)!, shape: field(first), took: true, loading: flags.loading && names.get(flags.loading), failed };
      },
    ];
  }

  if (usesNextApp(root) && !isClient(here.ast)) return { error: `${component.name} runs on the server and doesn't wait for anything. Make it an async function to load ${noun} there, or start the file with "use client".` };
  const plain: Way = (change) => {
    bring(change);
    const held = nameFor(noun, code);
    const setter = `set${held[0].toUpperCase()}${held.slice(1)}`;
    const ts = file.endsWith(".tsx");
    const long = /\bReact\.useState\b/.test(code) ? "React." : "";
    const failed = free(`${held}Failed`, code);
    const setFailed = `set${failed[0].toUpperCase()}${failed.slice(1)}`;
    if (!long) for (const n of ["useEffect", "useState"]) change.imports.push({ name: n, line: `import { ${n} } from "react";` });
    const onlyValue = given && !/^[a-z_$][\w$]*$/i.test(given) ? "" : given;
    const from = /^(?:true|false)$/.test(onlyValue) ? "" : onlyValue;
    const missing = Boolean(wants.missing && source.shape.maybe);
    change.lines.push(
      `const [${held}, ${setter}] = ${long}useState${ts ? `<Awaited<ReturnType<typeof ${source.name}>> | null${missing ? " | undefined" : ""}>` : ""}(${missing ? "undefined" : "null"});`,
      `const [${failed}, ${setFailed}] = ${long}useState(false);`,
      `${long}useEffect(() => {`,
      `  // An answer that comes too late is left out.`,
      `  let current = true;`,
      `  ${source.name}(${given}).then(`,
      `    (found) => {`,
      `      if (!current) return;`,
      `      ${setter}(found${missing ? " ?? null" : ""});`,
      `      ${setFailed}(false);`,
      `    },`,
      `    () => {`,
      `      if (current) ${setFailed}(true);`,
      `    },`,
      `  );`,
      `  return () => {`,
      `    current = false;`,
      `  };`,
      `}, [${from}]);`,
    );
    return { base: held, shape: { ...source.shape, maybe: true, nul: true }, loading: `${missing ? `${held} === undefined` : `!${held}`} && !${failed}`, failed };
  };
  const like = asElsewhere(here, source, given, noun, at, wants);
  return like ? [(change) => (bring(change), like(change)), plain] : [plain];
}

/** The way the project already loads something with a function like this one: the same hook, called the same way. */
function asElsewhere(here: Here, source: Found, given: string, noun: string, at: string, wants: Wants): Way | undefined {
  const { root, file, code } = here;
  const graph = projectGraph(root);
  const requests = new Map(exported(root).filter((f) => f.kind === "request").map((f) => [f.name, f]));
  for (const f of graph.files.values()) {
    if (!/\buse[A-Z]/.test(f.code)) continue;
    const found: { call: t.CallExpression; hook: string; fn: t.Node }[] = [];
    walk(parseCode(f.code, f.file), (n) => {
      if (n.type !== "CallExpression" || n.callee.type !== "Identifier" || !/^use[A-Z]/.test(n.callee.name) || !f.facts.imports.has(n.callee.name)) return;
      // Told what to load by a function of the project, itself or in `() => getOrders()`.
      let fn: t.Node | undefined;
      let other = false;
      const keys = new Set<t.Node>();
      walk(n.arguments, (x, up) => {
        if (fn && x.start! >= fn.start! && x.end! <= fn.end!) return;
        const parent = up.at(-1);
        if (parent?.type === "ObjectProperty" && parent.key === x && !parent.computed) return void keys.add(x);
        if (x.type === "ArrowFunctionExpression") {
          const call = x.params.length ? undefined : bare(x.body);
          if (!fn && call?.type === "CallExpression" && call.callee.type === "Identifier" && requests.has(call.callee.name) && !call.arguments.length) fn = x;
          else other = true;
        } else if (x.type === "Identifier" && !keys.has(x)) {
          if (!fn && requests.has(x.name)) fn = x;
          else other = true;
        }
      });
      if (fn && !other) found.push({ call: n, hook: n.callee.name, fn });
    });
    for (const { call, hook, fn } of found) {
      const words: { node: t.StringLiteral; listed: boolean }[] = [];
      walk(call.arguments, (x, up) => void (x.type === "StringLiteral" && !(up.at(-1)?.type === "ObjectProperty" && (up.at(-1) as t.ObjectProperty).key === x) && words.push({ node: x, listed: up.at(-1)?.type === "ArrayExpression" })));
      // One word says which data it is. With more, which one can't be told.
      if (words.length !== 1 || (given && !words[0].listed)) continue;
      const [{ node: key, listed }] = words;
      const quote = f.code[key.start!];
      const taken = [...graph.files.values()].some((g) => new RegExp(`["'\`]/?${noun}["'\`]`).test(g.code));
      const word = `${quote}${key.value.startsWith("/") ? "/" : ""}${taken ? source.name : noun}${quote}${given && listed ? `, ${given}` : ""}`;
      const edits = [
        { at: key.start!, end: key.end!, text: word },
        { at: fn.start!, end: fn.end!, text: given || fn.type !== "Identifier" || source.takes.length ? `() => ${source.name}(${given})` : source.name },
      ].sort((a, b) => b.at - a.at);
      let text = f.code.slice(call.start!, call.end!);
      for (const e of edits) text = text.slice(0, e.at - call.start!) + e.text + text.slice(e.end - call.start!);
      text = squash(text).replace(/,(?= [}\]])/g, "");
      const from = f.facts.imports.get(hook)!;
      const origin = from.from.startsWith(".") ? importPath(file, resolveLocal(f.file, from.from)) : from.from;
      const line = importLine(hook, from.name === "default" ? "default" : "named", origin);
      const own = importLine(source.name, "named", importPath(file.replace(/[^/]*$/, "pe-probe.tsx"), source.file!));
      const [shape] = probe(root, file, [line, own, ...(given && !/^["'\d]/.test(given) ? [`declare const ${given}: any;`] : [])], [text]) ?? [];
      // Which of its fields holds the answer: the one made like it.
      const same = (s: Shape) => s.kind === source.shape.kind && (s.kind !== "other" || (source.shape.fields ?? []).every((x) => s.fields?.some((y) => y.name === x.name))) && !s.takes && !s.any;
      const holds = shape?.fields?.find((x) => same(x));
      if (!shape || !holds || reading("x", holds, at) === undefined) continue;
      return (change) => {
        const flags = only(flagsOf(fieldsOf(shape)), wants);
        const held = nameFor(noun, code);
        const names = [holds.name === held ? held : `${holds.name}: ${held}`];
        const flag = (n: string) => {
          const called = free(n, code);
          names.push(called === n ? n : `${n}: ${called}`);
          return called;
        };
        const loading = flags.loading && flag(flags.loading);
        const failed = flags.failed && flags.failed.test.replace(flags.failed.name, flag(flags.failed.name));
        change.imports.push({ name: hook, line });
        change.lines.push(`const { ${names.join(", ")} } = ${text};`);
        return { base: held, shape: holds, loading, failed };
      };
    }
  }
  return undefined;
}
const resolveLocal = (file: string, spec: string) => {
  const parts = file.split("/").slice(0, -1);
  for (const s of spec.split("/")) if (s === "..") parts.pop(); else if (s !== ".") parts.push(s);
  return parts.join("/");
};
