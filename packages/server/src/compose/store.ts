import fs from "node:fs";
import path from "node:path";
import { DRAFT_STATUSES, type Draft } from "@point-edit/core";
import { importPath } from "./place.js";

/**
 * Drafts on disk, in `.point-edit/drafts/`: one real component file per draft
 * (the canvas previews it, and you can edit it in your editor) and, next to
 * it, a JSON file with its details. One per draft, so two people adding
 * drafts never change the same file. They're meant to be committed, so drafts
 * survive restarts and reach your team. A component file dropped in the
 * folder without details is picked up too, which is how imports from other
 * tools can arrive.
 */
export const DRAFT_DIR = path.join(".point-edit", "drafts");
const URL_DIR = DRAFT_DIR.split(path.sep).join("/");
/** Earlier versions kept every draft's details in this one file. */
const OLD_MANIFEST = "drafts.json";

/** What the details file keeps; the code is the file itself and the CSS is compiled again. */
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
  const manifest = path.join(dir, OLD_MANIFEST);
  const fileOf = (d: Pick<Draft, "id" | "file">) => path.join(dir, path.basename(previewUrl(d)));
  /** Set once the old manifest was read: saving then replaces it. */
  let moved = false;
  /** Not overwritten: it may hold a merge conflict to solve. */
  const readsBroken = (id: string) => {
    const file = path.join(dir, `${id}.json`);
    if (!fs.existsSync(file)) return false;
    try {
      JSON.parse(fs.readFileSync(file, "utf8"));
      return false;
    } catch {
      return true;
    }
  };
  /** Writes only when it changed, so the dev server doesn't reload previews for nothing. */
  const put = (file: string, text: string) => {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, text);
  };

  const detailsOf = (id: string) => path.join(dir, `${id}.json`);
  /** The details as last read or written, to notice a change made elsewhere (a pull, an editor). */
  const seen = new Map<string, string>();
  /** Null when there are none; "broken" when they can't be read, as in the middle of a merge. */
  const readDetails = (id: string): Entry | "broken" | null => {
    const file = detailsOf(id);
    if (!fs.existsSync(file)) return null;
    const text = fs.readFileSync(file, "utf8");
    try {
      const e = JSON.parse(text) as Entry;
      if (typeof e.name !== "string" || typeof e.file !== "string") return "broken";
      seen.set(id, text);
      return {
        ...e,
        id,
        status: DRAFT_STATUSES.includes(e.status) ? e.status : "draft",
        children: Array.isArray(e.children) ? e.children : [],
        checks: Array.isArray(e.checks) ? e.checks : [],
        context: Array.isArray(e.context) ? e.context : [],
        review: e.review ?? { verdict: "unavailable", issues: [] },
      };
    } catch {
      return "broken";
    }
  };

  return {
    dir,
    fileOf,
    filesOf: (draft: Pick<Draft, "id" | "file">) => [fileOf(draft), detailsOf(draft.id)],
    /** Details changed on disk since they were last read or written here. */
    changed(id: string): Entry | null {
      const file = detailsOf(id);
      if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") === seen.get(id)) return null;
      const now = readDetails(id);
      return now === "broken" ? null : now;
    },
    save(drafts: Draft[]) {
      // Earlier versions git-ignored the folder.
      const ignore = path.join(dir, ".gitignore");
      if (fs.existsSync(ignore) && fs.readFileSync(ignore, "utf8").trim() === "*") fs.rmSync(ignore);
      for (const d of drafts) {
        put(fileOf(d), toPreview(d, drafts));
        if (readsBroken(d.id)) continue;
        const { code: _code, css: _css, previewUrl: _url, ...entry } = d;
        const text = `${JSON.stringify(entry, null, 2)}\n`;
        put(detailsOf(d.id), text);
        seen.set(d.id, text);
      }
      if (moved) fs.rmSync(manifest, { force: true });
      moved = false;
    },
    remove(draft: Draft) {
      fs.rmSync(fileOf(draft), { force: true });
      fs.rmSync(detailsOf(draft.id), { force: true });
      seen.delete(draft.id);
    },
    /** Every draft in the folder, with its code as it would be in the project. */
    load(fileFor: (name: string, ext: string) => string): Draft[] {
      if (!fs.existsSync(dir)) return [];
      let old: Entry[] = [];
      try {
        const saved = JSON.parse(fs.readFileSync(manifest, "utf8")) as { drafts?: Entry[] };
        if (Array.isArray(saved.drafts)) {
          old = saved.drafts.filter((e) => /^[\w-]+$/.test(e?.id ?? "") && e.name && e.file);
          moved = true;
        }
      } catch {
        // None, or a broken one: the files still count.
      }
      const entries: Entry[] = [];
      for (const name of fs.readdirSync(dir).sort()) {
        const m = /^([\w-]+)(\.[jt]sx)$/.exec(name);
        if (!m) continue;
        const details = readDetails(m[1]);
        const known = details && details !== "broken" ? details : old.find((e) => e.id === m[1]);
        if (known && path.basename(fileOf(known)) === name) {
          entries.push({ ...known, status: known.status ?? "draft" });
          continue;
        }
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
          status: "draft",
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
