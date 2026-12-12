import fs from "node:fs";
import path from "node:path";
import type { Draft } from "@point-edit/core";
import { importPath } from "./place.js";

/**
 * Drafts on disk, in `.point-edit/drafts/`: one real component file per draft
 * (the canvas previews it, and you can edit it in your editor) and a
 * `drafts.json` manifest with the rest. They're meant to be committed, so
 * drafts survive restarts and reach your team. A component file dropped in
 * the folder without a manifest entry is picked up too, which is how imports
 * from other tools can arrive.
 */
export const DRAFT_DIR = path.join(".point-edit", "drafts");
const URL_DIR = DRAFT_DIR.split(path.sep).join("/");
const MANIFEST = "drafts.json";
const VERSION = 1;

/** What the manifest keeps; the code is the file itself and the CSS is compiled again. */
type Entry = Omit<Draft, "code" | "css" | "previewUrl">;

export const previewUrl = (draft: Pick<Draft, "id" | "file">) => `/${URL_DIR}/${draft.id}${path.extname(draft.file) || ".tsx"}`;

/** The draft a path in the drafts folder belongs to. */
export const draftIdFrom = (file: string) => /^\.point-edit\/drafts\/([\w-]+)\.[jt]sx$/.exec(file)?.[1];

const IMPORTS = /(from\s+|import\s*\(\s*)(["'])([^"']+)\2/g;
const bare = (file: string) => file.replace(/\.[jt]sx?$/, "");

/** The draft's code as its preview: its own relative imports would break in this folder, so they become absolute. */
export function toPreview(draft: Draft, others: Draft[]): string {
  return draft.code.replace(IMPORTS, (all, lead: string, q: string, spec: string) => {
    if (!spec.startsWith(".")) return all;
    const target = bare(path.posix.normalize(path.posix.join(path.posix.dirname(draft.file), spec)));
    const other = others.find((o) => o.id !== draft.id && bare(o.file) === target);
    const ext = /\.(css|json|svg|png)$/.exec(spec)?.[0] ?? "";
    return `${lead}${q}${other ? previewUrl(other) : `/${target}${target.endsWith(ext) ? "" : ext}`}${q}`;
  });
}

/** And back: the code as it would be in the project file. */
export function fromPreview(code: string, file: string, others: Pick<Draft, "id" | "file">[]): string {
  return code.replace(IMPORTS, (all, lead: string, q: string, spec: string) => {
    if (!spec.startsWith("/")) return all;
    const other = others.find((o) => previewUrl(o) === spec);
    return `${lead}${q}${importPath(file, other ? other.file : spec.slice(1))}${q}`;
  });
}

export function createDraftStore(root: string) {
  const dir = path.join(root, DRAFT_DIR);
  const manifest = path.join(dir, MANIFEST);
  const fileOf = (d: Pick<Draft, "id" | "file">) => path.join(dir, path.basename(previewUrl(d)));
  /** Writes only when it changed, so the dev server doesn't reload previews for nothing. */
  const put = (file: string, text: string) => {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, text);
  };

  return {
    dir,
    fileOf,
    save(drafts: Draft[]) {
      // Earlier versions git-ignored the folder.
      const ignore = path.join(dir, ".gitignore");
      if (fs.existsSync(ignore) && fs.readFileSync(ignore, "utf8").trim() === "*") fs.rmSync(ignore);
      if (!drafts.length) {
        fs.rmSync(manifest, { force: true });
        return;
      }
      for (const d of drafts) put(fileOf(d), toPreview(d, drafts));
      const entries: Entry[] = drafts.map(({ code: _code, css: _css, previewUrl: _url, ...entry }) => entry);
      put(manifest, `${JSON.stringify({ version: VERSION, drafts: entries }, null, 2)}\n`);
    },
    remove(draft: Draft) {
      fs.rmSync(fileOf(draft), { force: true });
    },
    /** Every draft in the folder, with its code as it would be in the project. */
    load(fileFor: (name: string, ext: string) => string): Draft[] {
      if (!fs.existsSync(dir)) return [];
      let entries: Entry[] = [];
      try {
        const saved = JSON.parse(fs.readFileSync(manifest, "utf8")) as { drafts?: Entry[] };
        entries = (saved.drafts ?? []).filter(
          (e) => /^[\w-]+$/.test(e?.id ?? "") && e.name && e.file && fs.existsSync(fileOf(e)),
        );
      } catch {
        // No manifest, or a broken one: the files still count.
      }
      const known = new Set(entries.map((e) => path.basename(fileOf(e))));
      for (const name of fs.readdirSync(dir).sort()) {
        const m = /^([\w-]+)(\.[jt]sx)$/.exec(name);
        if (!m || known.has(name)) continue;
        const component = /export\s+default\s+function\s+([A-Z]\w*)/.exec(fs.readFileSync(path.join(dir, name), "utf8"))?.[1];
        if (!component) continue;
        entries.push({
          id: m[1],
          name: component,
          file: fileFor(component, m[2]),
          description: `${component}, found in ${URL_DIR}.`,
          summary: "Found in the drafts folder.",
          checks: [],
          review: { verdict: "unavailable", issues: [] },
          model: "none",
          attempts: 1,
          context: ["from a file"],
          children: [],
        });
      }
      return entries.map((e) => ({
        ...e,
        children: (e.children ?? []).filter((c) => entries.some((o) => o.id === c)),
        code: fromPreview(fs.readFileSync(fileOf(e), "utf8"), e.file, entries),
        css: null,
        previewUrl: previewUrl(e),
      }));
    },
    /** The draft's code on disk now; null when the file is gone. */
    read(draft: Draft, others: Draft[]): string | null {
      const file = fileOf(draft);
      return fs.existsSync(file) ? fromPreview(fs.readFileSync(file, "utf8"), draft.file, others) : null;
    },
  };
}
