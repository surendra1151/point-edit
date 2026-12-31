import { BLOCKS } from "../design/kits.js";
import { NOT_APP, readFacts } from "../design/scan.js";
import { sharedFiles } from "../design/shared.js";
import { componentFiles, perFile } from "../graph/graph.js";
import { importLine, importPath } from "./place.js";

/** From an opening bracket to the one that closes it: types can hold brackets too. */
function balanced(code: string, start: number): string | undefined {
  for (let i = start + 1, open = 1; i < code.length && i < start + 400; i++) {
    if (code[i] === "(") open++;
    else if (code[i] === ")" && --open === 0) return code.slice(start, i + 1).replace(/\s+/g, " ");
  }
}

/** The parameters of a component as written. */
function parametersOf(code: string): string | undefined {
  const start = /^function\s+\w+\s*\(/.exec(code)?.[0].length;
  return start ? balanced(code, start - 1) : undefined;
}

/** `forwardRef<…>(({ className, size, ...props }, ref) => …`: its props, without the ref. */
function forwardedProps(code: string): string | undefined {
  const m = /\bforwardRef\b(?:<[\s\S]*?>)?\s*\(\s*(?:function\s*\w*\s*)?(?=\()/.exec(code);
  return m ? balanced(code, m.index + m[0].length)?.replace(/,\s*(?:ref|\w*Ref)\b[^,{}()]*\)$/, ")") : undefined;
}

type Offer = { name: string; kind: "default" | "named"; signature: string };

/** The components a file offers, and what each takes. */
function offersOf(file: string, code: string): Offer[] {
  const out: Offer[] = [];
  const add = (name: string, kind: Offer["kind"], signature: string) => {
    if (/^[A-Z]\w*$/.test(name)) out.push({ name, kind, signature });
  };
  for (const c of readFacts(file, code)?.components ?? []) {
    if (!c.exported || !c.alone) continue;
    const kind = c.exported === "default" ? "default" : "named";
    add(kind === "default" ? c.name : c.exported, kind, parametersOf(c.code)
      ?? forwardedProps(c.code) ?? `(${c.required.length ? `required: ${c.required.join(", ").slice(0, 180)}` : ""})`);
  }
  // `const Dialog = DialogPrimitive.Root`: another library's part under the project's own name.
  for (const [, exported, name] of code.matchAll(/^(export\s+)?const\s+([A-Z]\w*)\s*=\s*[A-Z]\w*(?:\.[A-Z]\w*)+\s*;?\s*$/gm)) {
    if (exported || new RegExp(`^export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`, "m").test(code)) add(name, "named", "(props)");
  }
  return out;
}
const offersIn = perFile(({ file, code }) => offersOf(file, code));

/** `Name(props) — import …` for each. */
const linesOf = (offers: Offer[], importOf: (name: string, kind: Offer["kind"]) => string | undefined) =>
  offers.flatMap(({ name, kind, signature }) => {
    const line = importOf(name, kind);
    return line ? [`${name}${signature} — ${line}`] : [];
  });

/** Far more than any prompt shows: which ones are is picked afterwards. Stopping sooner loses parts by where they are in the alphabet. */
const MOST = 4000;

/** Existing components a draft may reuse: exported from the app's own files, and by the shared packages it uses. */
export function projectComponents(root: string, fromFile: string, limit = MOST): string[] {
  const files = componentFiles(root);
  // Building blocks first, so in a huge project they aren't the ones left out.
  const rows = [files.filter((f) => BLOCKS.test(f.file)), files.filter((f) => !BLOCKS.test(f.file))].map((some) =>
    some.flatMap((source) => linesOf(offersIn(source), (n, kind) => importLine(n, kind, importPath(fromFile, source.file)))));
  const shared = sharedFiles(root).flatMap((s) => NOT_APP.test(s.file) ? [] : linesOf(offersOf(s.file, s.code), (n, kind) => {
    const from = kind === "named" ? s.from.get(n) : undefined;
    return from && importLine(n, "named", from);
  }));
  return [...rows.flat().slice(0, limit), ...shared.slice(0, limit)];
}
