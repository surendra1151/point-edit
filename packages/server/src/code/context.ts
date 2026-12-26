import { relevant } from "./retrieve.js";
import fs from "node:fs";
import path from "node:path";
import { EXAMPLE_MARKERS, OWN_PARTS, patternFor } from "./patterns.js";

/**
 * What the AI should know about this project before it writes code: the
 * team's own rules and skills (AGENTS.md, CLAUDE.md, .claude/skills,
 * .point-edit/skills), facts read from package.json and tsconfig, a matching
 * built-in pattern, and an example of that pattern already in the codebase.
 */

export type CodeContext = {
  /** The project's own component for what the request is about, such as `Dialog`. */
  own?: string;
  /** Sections for the prompt. */
  text: string;
  /** Only the team's own rules and skills, for prompts with little room. */
  rules: string;
  /** What was used, for the review card ("AGENTS.md", "Dropdown menu pattern", …). */
  used: string[];
  /** Package names the project can import. */
  packages: Set<string>;
};

const RULE_FILES = ["AGENTS.md", "CLAUDE.md", path.join(".claude", "CLAUDE.md")];
const MAX_RULES = 6000;
const MAX_SKILLS = 6000;
const MAX_EXAMPLE_LINES = 150;
const MAX_SCAN = 500;

const read = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** From `dir` up to the repository top (the folder with .git), nearest first. */
export function dirsUp(dir: string, limit = 8): string[] {
  const out: string[] = [];
  let current = dir;
  for (let i = 0; i < limit; i++) {
    out.push(current);
    if (fs.existsSync(path.join(current, ".git"))) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return out;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n…` : text);

function frontmatter(text: string): { name?: string; description?: string; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return { body: text };
  const field = (key: string) =>
    new RegExp(`^${key}:\\s*(.+)$`, "m")
      .exec(match[1])?.[1]
      ?.trim()
      .replace(/^["']|["']$/g, "");
  return { name: field("name"), description: field("description"), body: text.slice(match[0].length) };
}

const words = (text: string) => new Set(text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []);

function skillFiles(dirs: string[]): { file: string; dedicated: boolean }[] {
  const out: { file: string; dedicated: boolean }[] = [];
  for (const dir of dirs) {
    const claude = path.join(dir, ".claude", "skills");
    for (const name of safeList(claude)) {
      const file = path.join(claude, name, "SKILL.md");
      if (fs.existsSync(file)) out.push({ file, dedicated: false });
    }
    const own = path.join(dir, ".point-edit", "skills");
    for (const name of safeList(own)) if (name.endsWith(".md")) out.push({ file: path.join(own, name), dedicated: true });
  }
  return out;
}

function safeList(dir: string): string[] {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function nearest(dirs: string[], name: string): string | null {
  for (const dir of dirs) if (fs.existsSync(path.join(dir, name))) return path.join(dir, name);
  return null;
}

/** Package names the project can import: dependencies of every package.json from the file up to the repo top. */
function installedPackages(dirs: string[]): { names: Set<string>; runtime: Set<string>; versions: Record<string, string> } {
  const names = new Set<string>();
  const runtime = new Set<string>();
  const versions: Record<string, string> = {};
  for (const dir of dirs) {
    const raw = read(path.join(dir, "package.json"));
    if (!raw) continue;
    try {
      const pkg = JSON.parse(raw) as Record<string, Record<string, string> | undefined>;
      for (const group of ["dependencies", "devDependencies", "peerDependencies"]) {
        for (const [name, version] of Object.entries(pkg[group] ?? {})) {
          names.add(name);
          if (group !== "devDependencies") runtime.add(name);
          versions[name] ??= version;
        }
      }
    } catch {
      // A broken package.json just adds nothing.
    }
  }
  return { names, runtime, versions };
}

const UTILITY_CSS = /tailwind|unocss|windicss|twind/;

/**
 * Whether classes like `w-40` mean anything here. With no package.json to
 * read, assume they do.
 */
export function usesTailwind(root: string): boolean {
  const { names } = installedPackages(dirsUp(root));
  if (names.size === 0 || [...names].some((n) => UTILITY_CSS.test(n))) return true;
  // Loaded from a CDN.
  return UTILITY_CSS.test(read(path.join(root, "index.html")) ?? "");
}

export const NEEDS_TAILWIND =
  "This is written as Tailwind classes, and this project doesn't use Tailwind. Describe it in the command bar with /code instead, e.g. /code make it 200px wide.";

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of safeList(dir)) {
    if (out.length >= MAX_SCAN) break;
    if (name === "node_modules" || name.startsWith(".") || name === "dist" || name === "build") continue;
    const full = path.join(dir, name);
    // Not through symlinks: they can lead out of the project, or round in circles.
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (stat?.isDirectory()) sourceFiles(full, out);
    else if (stat?.isFile() && /\.[jt]sx$/.test(name)) out.push(full);
  }
  return out;
}

/** Whether a tsconfig (or one it extends, a few levels deep) turns on strict mode. */
function isStrict(tsconfig: string | null, depth = 0): boolean {
  const text = tsconfig && depth < 4 ? read(tsconfig) : null;
  if (!text) return false;
  if (/"strict"\s*:\s*true/.test(text)) return true;
  const parent = /"extends"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  return parent?.startsWith(".") ? isStrict(path.resolve(path.dirname(tsconfig!), parent), depth + 1) : false;
}

/** Whether pages are rendered on the server first, so that interactive files have to say they aren't. */
export const usesNextApp = (root: string) =>
  installedPackages(dirsUp(root)).names.has("next") && ["app", "src/app"].some((dir) => fs.existsSync(path.join(root, dir)));

/** Every file outside the app's own code that the context is made from, to tell when it changed. */
export function contextFiles(root: string): string[] {
  const dirs = dirsUp(root);
  return [
    ...dirs.flatMap((dir) => [...RULE_FILES, "package.json", "tsconfig.json"].map((name) => path.join(dir, name))),
    ...skillFiles(dirs).map((s) => s.file),
  ];
}

export function gatherCodeContext(root: string, absoluteFile: string, request: string, compact = false, catalog?: () => string[]): CodeContext {
  const dirs = dirsUp(path.dirname(absoluteFile));
  const sections: string[] = [];
  const used: string[] = [];

  // 1. The team's own rules, nearest first.
  let rulesLeft = MAX_RULES;
  const seen = new Set<string>();
  for (const dir of dirs) {
    for (const name of RULE_FILES) {
      const file = path.join(dir, name);
      const text = !seen.has(file) && rulesLeft > 200 ? read(file) : null;
      seen.add(file);
      if (!text?.trim()) continue;
      const body = clip(text.trim(), rulesLeft);
      rulesLeft -= body.length;
      sections.push(`Project rules from ${path.relative(root, file) || name} (follow them):\n${body}`);
      used.push(path.relative(root, file) || name);
    }
  }

  // 2. Skills that match the request (Point-and-Edit's own folder always counts).
  const asked = words(request);
  const skills = skillFiles(dirs)
    .map(({ file, dedicated }) => {
      const text = read(file) ?? "";
      const { name, description, body } = frontmatter(text);
      const topic = words(`${name ?? ""} ${description ?? ""} ${body.slice(0, 600)}`);
      const score = [...asked].filter((w) => topic.has(w)).length + (dedicated ? 1 : 0);
      return { file, name: name ?? path.basename(path.dirname(file)), body, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  let skillsLeft = MAX_SKILLS;
  for (const skill of skills) {
    if (skillsLeft < 200) break;
    const body = clip(skill.body.trim(), skillsLeft);
    skillsLeft -= body.length;
    sections.push(`Skill "${skill.name}" (${path.relative(root, skill.file)}):\n${body}`);
    used.push(`skill: ${skill.name}`);
  }

  const rules = sections.join("\n\n");

  // 3. Facts from the repo.
  const { names, runtime, versions } = installedPackages(dirs);
  const facts: string[] = [];
  if (versions.react) facts.push(`React ${versions.react}`);
  if (versions.typescript) facts.push(`TypeScript ${versions.typescript}`);
  if (versions.tailwindcss) facts.push(`Tailwind CSS ${versions.tailwindcss} (style with utility classes, no CSS files)`);
  if (isStrict(nearest(dirs, "tsconfig.json"))) {
    facts.push("TypeScript strict mode: type every state and ref (useRef<HTMLDivElement>(null)), no implicit any");
  }
  if (versions.next && usesNextApp(root)) facts.push('Next.js App Router: a file with state, effects or event handlers starts with "use client"');
  // Test and build tools don't belong in a component. Some projects list everything as a dev dependency.
  const packages = [...(runtime.has("react") ? runtime : names)].filter((n) => !n.startsWith("@types/")).sort();
  facts.push(`Packages you may import (nothing else): ${(compact ? relevant(packages, "react " + request, name => name, 12) : packages.slice(0, 60)).join(", ")}`);
  sections.push(`About this project:\n- ${facts.join("\n- ")}`);
  used.push("package.json");

  // 4. A built-in pattern, and the same pattern already in this codebase.
  const pattern = patternFor(request);
  const mine = pattern && OWN_PARTS[pattern.name] ? (catalog?.() ?? []).filter((line) => OWN_PARTS[pattern.name].test(line.split("(")[0])).slice(0, 2) : [];
  if (pattern && mine.length) {
    const names = mine.map((line) => `${line.split("(")[0]} (${line.slice(line.indexOf(" — ") + 3)})`);
    sections.push(`${pattern.name}: use the project's ${names.join(" or ")}${mine.length > 1 ? ", whichever fits the request" : ""}. It works with the parts that belong to it. Don't write a new one.`);
    used.push(`the project's ${mine[0].split("(")[0]}`);
  } else if (pattern) {
    sections.push(`Pattern to follow: ${pattern.name}\n${pattern.guide}`);
    used.push(`${pattern.name} pattern`);
    const marker = EXAMPLE_MARKERS[pattern.name];
    const scanRoot = fs.existsSync(path.join(root, "src")) ? path.join(root, "src") : root;
    const example = marker
      ? sourceFiles(scanRoot)
          .filter((f) => f !== absoluteFile)
          .map((f) => ({ f, text: read(f) ?? "" }))
          .filter(({ text }) => marker.test(text))
          .sort((a, b) => a.text.length - b.text.length)[0]
      : undefined;
    if (example) {
      const lines = example.text.split("\n").slice(0, compact ? 40 : MAX_EXAMPLE_LINES).join("\n").slice(0, compact ? 1600 : undefined);
      sections.push(`How this codebase already does it (${path.relative(root, example.f)}); match its style:\n${lines}`);
      used.push(`example: ${path.relative(root, example.f)}`);
    }
  }

  return { text: sections.join("\n\n"), rules, used, packages: names, ...(mine.length && { own: mine.map((line) => line.split("(")[0]).join(" ") }) };
}
