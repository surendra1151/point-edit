import fs from "node:fs";
import path from "node:path";
import { sharedStyles } from "./shared.js";
import { isColor, toOklab } from "./styles.js";
import { projectFiles, statements, withoutComments } from "./theme.js";

/** The design a plain stylesheet defines: `:root` variables and class names. Tailwind themes are read in theme.ts. */
export type PlainStyles = { variables: { name: string; value: string }[]; classes: string[] };

const ROOT = /(?:^|,)\s*(?::root|html)\s*(?:,|$)/;
const VARIABLE = /^(--[\w-]+)\s*:\s*([\s\S]+)$/;

export function readPlainStyles(root: string): PlainStyles {
  const variables = new Map<string, string>();
  const classes = new Set<string>();
  const visit = (css: string) => {
    for (const s of statements(css)) {
      if (s.body === null) continue;
      if (/^@(?:media|supports|layer|container)\b/.test(s.prelude)) {
        // A dark or wide variant isn't the value itself.
        if (/^@layer\b/.test(s.prelude)) visit(s.body);
        continue;
      }
      if (s.prelude.startsWith("@")) continue;
      if (ROOT.test(s.prelude)) {
        for (const d of statements(s.body)) {
          const m = d.body === null && VARIABLE.exec(d.prelude);
          if (m && !/url\(|https?:|data:/i.test(m[2])) variables.set(m[1], m[2].replace(/\s+/g, " ").trim());
        }
      }
      for (const m of s.prelude.matchAll(/\.(-?[_a-z][\w-]*)/gi)) classes.add(m[1]);
    }
  };
  // The shared ones first: the app's own values win.
  for (const full of [...sharedStyles(root), ...projectFiles(root, /\.css$/, 100).map((file) => path.join(root, file))]) {
    try {
      if (/\.module\.css$/.test(full) || fs.statSync(full).size > 500_000) continue;
      visit(withoutComments(fs.readFileSync(full, "utf8")));
    } catch {
      // A stylesheet being edited just adds nothing.
    }
  }
  const resolve = (value: string, depth = 0): string =>
    depth > 5 ? value : value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (whole, name: string) => {
      const next = variables.get(name);
      return next === undefined ? whole : resolve(next, depth + 1);
    });
  return { variables: [...variables].map(([name, value]) => ({ name, value: resolve(value) })), classes: [...classes] };
}

/** The variable that already holds this color, if there is one. */
export function variableFor(color: string, variables: PlainStyles["variables"]): string | undefined {
  const wanted = isColor(color) ? toOklab(color) : null;
  if (!wanted) return;
  return variables.find((v) => {
    const own = isColor(v.value) ? toOklab(v.value) : null;
    return own?.every((n, i) => Math.abs(n - wanted[i]) < 1e-6);
  })?.name;
}
