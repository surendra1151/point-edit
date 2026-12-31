import fs from "node:fs";
import path from "node:path";
import { packageOf } from "../design/kits.js";
import { findPackage } from "../design/shared.js";
import { componentFiles } from "../graph/graph.js";

/** What such a function is called, wherever it's from. */
const SENDS = /^(?:toast|toaster|notify|showToast|addToast|useToast|useToaster|useSnackbar|enqueueSnackbar)$/;

/** Where a package says what it exports. */
function typeFiles(dir: string): string[] {
  const found = new Set<string>();
  const look = (value: unknown): void => {
    if (typeof value === "string") {
      if (/\.d\.[cm]?ts$/.test(value)) found.add(path.join(dir, value));
    } else if (value && typeof value === "object") Object.values(value).forEach(look);
  };
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as { types?: string; typings?: string; exports?: Record<string, unknown> };
    look([pkg.types, pkg.typings, pkg.exports?.["."] ?? pkg.exports]);
  } catch { /* unreadable: nothing is known about it */ }
  return [...found].filter((f) => fs.existsSync(f)).slice(0, 4);
}

function exportedBy(code: string): string | undefined {
  const names = [
    ...[...code.matchAll(/\bexport\s*\{([^}]*)\}/g)].flatMap(([, list]) => list.split(",").map((n) => n.trim().replace(/^type\s.*/, "").split(/\s+as\s+/).at(-1)!)),
    ...[...code.matchAll(/\bexport\s+(?:declare\s+)?(?:const|function)\s+(\w+)/g)].map(([, n]) => n),
  ];
  return names.find((n) => SENDS.test(n));
}

/**
 * Some parts only show what something else sends: a message in a corner appears when a function is called. Without its
 * name the part looks useless, and the message is built anew. Read from the project's own file, or from the package it wraps.
 */
export function senderOf(root: string, name: string, importLine: string, lineFor: (file: string, name: string) => string): string {
  const files = componentFiles(root);
  const its = files.find((f) => f.facts.defines.has(name));
  let line: string | undefined;
  let fn = its && exportedBy(its.code);
  if (its && fn) line = lineFor(its.file, fn);
  else {
    const packages = its ? [...its.code.matchAll(/^import\s+(?!type\b)[^;"']*from\s*["']([^."'][^"']*)["']/gm)].map(([, source]) => source) : [/ from "([^".][^"]*)"/.exec(importLine)?.[1] ?? ""];
    for (const source of new Set(packages)) {
      const dir = source && findPackage(root, packageOf(source));
      fn = dir ? typeFiles(dir).map((f) => exportedBy(fs.readFileSync(f, "utf8"))).find(Boolean) : undefined;
      if (fn) {
        line = `import { ${fn} } from "${source}";`;
        break;
      }
    }
  }
  if (!fn || !line) return "";
  const drawn = files.some((f) => f !== its && new RegExp(`<${name}[\\s/>]`).test(f.code));
  return ` ${name} is only the place where they appear. Show one by calling ${fn}, which you may import: ${line} ${drawn ? `The app already has a <${name} />, so don't add another.` : `The app has no <${name} /> yet, so draw one in your component.`}`;
}
