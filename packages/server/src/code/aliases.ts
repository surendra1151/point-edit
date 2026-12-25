import fs from "node:fs";
import path from "node:path";

/**
 * Import paths a project gives its own files, such as `@/components/Button`.
 * Read from `paths` in its TypeScript or JavaScript config, never guessed:
 * a path counts only when a file is really there.
 */
export type Alias = { prefix: string; suffix: string; wildcard: boolean; targets: string[] };

const CONFIGS = ["tsconfig.json", "tsconfig.app.json", "jsconfig.json"];

/** These files may hold comments and trailing commas. `"@/*"` is a string, not the start of a comment. */
function parseLoose(text: string): unknown {
  const string = /("(?:\\.|[^"\\])*")/.source;
  const bare = text.replace(new RegExp(`${string}|//[^\\n]*|/\\*[\\s\\S]*?\\*/`, "g"), (_, kept) => kept ?? "");
  return JSON.parse(bare.replace(new RegExp(`${string}|,(?=\\s*[}\\]])`, "g"), (_, kept) => kept ?? ""));
}

function pathsOf(file: string, depth = 0): Alias[] {
  if (depth > 4 || !fs.existsSync(file)) return [];
  try {
    const config = parseLoose(fs.readFileSync(file, "utf8")) as { extends?: unknown; compilerOptions?: { baseUrl?: unknown; paths?: Record<string, unknown> } };
    const { baseUrl, paths } = config.compilerOptions ?? {};
    if (paths && typeof paths === "object") {
      const base = path.resolve(path.dirname(file), typeof baseUrl === "string" ? baseUrl : ".");
      return Object.entries(paths).flatMap(([pattern, given]) => {
        // Packages are answered for by package.json, not by a path that leads to them.
        const targets = (Array.isArray(given) ? given : []).filter((t): t is string => typeof t === "string" && !t.includes("node_modules")).map((t) => path.resolve(base, t));
        const [prefix, suffix = ""] = pattern.split("*");
        return targets.length ? [{ prefix, suffix, wildcard: pattern.includes("*"), targets }] : [];
      });
    }
    // Like TypeScript: a config's own paths replace those it extends.
    return [config.extends].flat().flatMap((e) => typeof e === "string" && e.startsWith(".") ? pathsOf(path.resolve(path.dirname(file), /\.json$/.test(e) ? e : `${e}.json`), depth + 1) : []);
  } catch {
    return [];
  }
}

export function readAliases(root: string): Alias[] {
  return CONFIGS.flatMap((name) => pathsOf(path.join(root, name)));
}

/** Where `source` may lead, without an extension, the closest pattern first. Empty when no alias fits. */
export function aliased(aliases: Alias[], source: string): string[] {
  return aliases
    .filter((a) => a.wildcard ? source.length >= a.prefix.length + a.suffix.length && source.startsWith(a.prefix) && source.endsWith(a.suffix) : source === a.prefix)
    .sort((a, b) => b.prefix.length - a.prefix.length)
    .flatMap((a) => a.targets.map((t) => t.replace("*", () => source.slice(a.prefix.length, source.length - a.suffix.length))));
}
