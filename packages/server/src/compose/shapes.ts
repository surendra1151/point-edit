import path from "node:path";
import type * as TS from "typescript";
import type { InReach } from "@point-edit/core";
import { fileOpener, projectRequire } from "../code/checks.js";

/** What values are made of, as the project's own types say it: a list of products, each with a name and a price. */

export type Shape = Pick<InReach, "kind"> & {
  choices?: string[];
  /** It can be undefined or null. */
  maybe?: boolean;
  nul?: boolean;
  /** What a list holds. */
  item?: Shape;
  fields?: (Shape & { name: string; optional?: boolean })[];
  /** For a function: what it's given, and gives. `waits` when that comes later. */
  takes?: (Shape & { name: string; optional?: boolean; text: string })[];
  gives?: Shape;
  waits?: boolean;
  /** Its type's own name, for ones known by it: `FormData`, `FormEvent`. */
  is?: string;
  /** Nothing is known about it. */
  any?: boolean;
};

const DEEP = 6;
/** Some libraries' types go on for ever. */
const MOST_PARTS = 3000;
const MOST_FIELDS = 40;

/** The shapes of the names written at some places in a file, which needn't be there yet; null when types can't be read. */
export function shapesAt(root: string, file: string, code: string, asked: { name: string; at: number }[]): Map<string, Shape> | null {
  try {
    const ts = projectRequire(root)("typescript") as typeof TS;
    if (typeof ts.createProgram !== "function") return null;
    const { program, source } = fileOpener(ts, path.resolve(root, file)).open(code);
    if (!source) return null;
    const checker = program.getTypeChecker();
    const F = ts.TypeFlags;
    // What waiting for it gives, when it's something to wait for.
    const later = (type: TS.Type) => {
      if (!type.getProperty("then")) return undefined;
      const given = checker.getAwaitedType(type);
      return given === type ? undefined : given;
    };

    let left = MOST_PARTS;
    const describe = (type: TS.Type, node: TS.Node, deep: number): Shape => {
      if (type.flags & (F.Any | F.Unknown)) return { kind: "other", any: true };
      const all = type.isUnion() ? type.types : [type];
      const parts = all.filter((x) => !(x.flags & (F.Undefined | F.Null | F.Void)));
      const base = { ...(parts.length < all.length && { maybe: true }), ...(all.some((x) => x.flags & F.Null) && { nul: true }) };
      const every = (fits: (x: TS.Type) => boolean) => parts.length > 0 && parts.every(fits);
      if (every((x) => Boolean(x.flags & F.BooleanLike))) return { kind: "boolean", ...base };
      if (every((x) => x.isStringLiteral())) return { kind: "choice", choices: parts.map((x) => (x as TS.StringLiteralType).value), ...base };
      if (every((x) => Boolean(x.flags & F.StringLike))) return { kind: "text", ...base };
      if (every((x) => Boolean(x.flags & F.NumberLike))) return { kind: "number", ...base };
      const [one] = parts;
      if (!one || deep <= 0 || --left < 0) return { kind: "other", ...base };
      if (every((x) => checker.isArrayType(x) || checker.isTupleType(x))) {
        const item = checker.getIndexTypeOfType(one, ts.IndexKind.Number);
        return { kind: "list", ...base, ...(item && parts.length === 1 && { item: describe(item, node, deep - 1) }) };
      }
      const calls = parts.flatMap((x) => [...x.getCallSignatures()]);
      if (calls.length) {
        const needs = (s: TS.Signature) => s.parameters.filter((p) => !isOptional(p)).length;
        // Of several ways to call it, the one that asks for the least.
        const call = calls.reduce((a, b) => (needs(b) < needs(a) ? b : a));
        const result = call.getReturnType();
        const promised = later(result);
        return {
          kind: "other", ...base,
          takes: call.parameters.flatMap((p) => {
            const t = checker.getTypeOfSymbolAtLocation(p, node);
            // A function can take functions, and those more of them: each goes less deep.
            const takes = (x: TS.Type, name: string, optional: boolean) => ({ ...describe(x, node, Math.min(deep - 1, 2)), name, text: checker.typeToString(x), ...(optional && { optional: true }) });
            const d = p.valueDeclaration;
            if (!(d && ts.isParameter(d) && d.dotDotDotToken && checker.isTupleType(t))) return [takes(t, p.name, isOptional(p))];
            // `...args: [book, options?]` is given one by one.
            const { elementFlags = [], labeledElementDeclarations: labels } = (t as TS.TupleTypeReference).target;
            return checker.getTypeArguments(t as TS.TupleTypeReference).map((x, i) => {
              const label = labels?.[i]?.name;
              return takes(x, label && ts.isIdentifier(label) ? label.text : `${p.name}${i + 1}`, !(elementFlags[i] & ts.ElementFlags.Required));
            });
          }),
          gives: describe(promised ?? result, node, deep - 1),
          ...(promised && { waits: true }),
        };
      }
      const is = one.symbol?.name;
      if (/^(?:FormData|Date|Map|Set|RegExp|File|Blob)$|Event$/.test(is ?? "")) return { kind: "other", is, ...base };
      // One of several kinds of answer (`{ data } | { error }`): each part may be missing.
      const names = [...new Set(parts.flatMap((x) => (x.flags & (F.Object | F.Intersection) ? checker.getPropertiesOfType(x).map((p) => p.name) : [])))].filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
      const fields = names.slice(0, MOST_FIELDS).flatMap((name) => {
        // Reading it straight off only works when every kind has it.
        const symbol = checker.getPropertyOfType(type.isUnion() ? checker.getNonNullableType(type) : one, name);
        if (!symbol) return [];
        return [{ name, ...describe(checker.getTypeOfSymbolAtLocation(symbol, node), node, deep - 1), ...(symbol.flags & ts.SymbolFlags.Optional && { optional: true }) }];
      });
      return { kind: "other", ...base, ...(is && is !== "__type" && { is }), fields };
    };
    const isOptional = (p: TS.Symbol) => {
      const d = p.valueDeclaration;
      return Boolean(d && ts.isParameter(d) && (d.questionToken || d.initializer || d.dotDotDotToken));
    };

    const out = new Map<string, Shape>();
    for (const { name, at } of asked) {
      left = MOST_PARTS;
      let hit: TS.Node | undefined;
      const find = (n: TS.Node): void => {
        if (n.getStart(source) > at || n.end <= at) return;
        hit = n;
        ts.forEachChild(n, find);
      };
      find(source);
      if (!hit) continue;
      try {
        out.set(name, describe(checker.getTypeAtLocation(hit), hit, DEEP));
      } catch {
        // One type that can't be followed doesn't take the others with it.
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** The shapes of expressions in a file that is never written, next to `beside`. */
export function probe(root: string, beside: string, imports: string[], expressions: string[]): (Shape | undefined)[] | null {
  const ext = /\.[jt]sx?$/.test(beside) && /\.jsx?$/.test(beside) ? ".jsx" : ".tsx";
  let code = `${imports.join("\n")}\n`;
  const asked = expressions.map((e, i) => {
    const at = code.length + "const ".length;
    code += `const pe${i} = ${e};\n`;
    return { name: String(i), at };
  });
  const found = shapesAt(root, path.join(path.dirname(beside), `pe-probe${ext}`), `${code}export {};\n`, asked);
  return found && asked.map((a) => found.get(a.name));
}

export type Leaf = { path: string; shape: Shape };
/** What's inside, by the names that lead there. A list's own insides aren't gone into. */
export function inside(shape: Shape | undefined, fits: (s: Shape) => boolean, deep = 3): Leaf[] {
  const out: Leaf[] = [];
  const go = (s: Shape, at: string[], left: number) => {
    if (fits(s)) out.push({ path: at.join("."), shape: s });
    if (left > 0 && s.kind === "other" && !s.takes) for (const f of s.fields ?? []) go(f, [...at, f.name], left - 1);
  };
  if (shape) go(shape, [], deep);
  return out;
}

/** `data.items` read off something, with `?.` after what can be missing. */
export function reading(base: string, shape: Shape, to: string): { text: string; shape: Shape; maybe: boolean } | undefined {
  let [at, text, maybe] = [shape, base, Boolean(shape.maybe)];
  for (const name of to ? to.split(".") : []) {
    const next = at.fields?.find((f) => f.name === name);
    if (!next) return undefined;
    text += `${maybe ? "?" : ""}.${name}`;
    // After one `?.` the rest is skipped as well, so only what's missing itself needs another.
    maybe = Boolean(next.maybe);
    at = next;
  }
  const gaps = text.includes("?.") || maybe;
  return { text, shape: at, maybe: gaps };
}
export const isPlain = (s: Shape) => /^(?:text|number|choice)$/.test(s.kind);

/** The settings of a component that can be `"submit"`: how its button is made one that sends a form. */
export function submitProps(root: string, file: string, code: string, tag: number): string[] {
  try {
    const ts = projectRequire(root)("typescript") as typeof TS;
    const { program, source } = fileOpener(ts, path.resolve(root, file)).open(code);
    const checker = program.getTypeChecker();
    const kinds: (TS.Type | undefined)[] = [];
    const find = (n: TS.Node): void => {
      if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.getStart(source) === tag) {
        // A component that can be written in several ways says it only in the one that fits here.
        const [given] = checker.getResolvedSignature(n)?.parameters ?? [];
        kinds.push(checker.getContextualType(n.attributes), given && checker.getTypeOfSymbolAtLocation(given, n));
      }
      else ts.forEachChild(n, find);
    };
    if (source) find(source);
    const names = kinds.flatMap((props) => (props ? checker.getPropertiesOfType(checker.getApparentType(props)) : [])).flatMap((p) => {
      const type = checker.getTypeOfSymbolAtLocation(p, source!);
      return type.isUnion() && type.types.some((x) => x.isStringLiteral() && x.value === "submit") && type.types.some((x) => x.isStringLiteral() && x.value === "button") ? [p.name] : [];
    });
    // Some only say it's text; one that takes a button's other form attributes hands this one on as well.
    const html = kinds.some((props) => {
      const type = props?.getProperty("type");
      return type && props!.getProperty("formAction") && checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(type, source!)).flags & ts.TypeFlags.String;
    });
    return [...new Set([...names, ...(html ? ["type"] : [])])];
  } catch {
    return [];
  }
}
