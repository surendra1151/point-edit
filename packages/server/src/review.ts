import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { teamLabel, type ReviewFile, type ReviewNote, type ReviewRequest, type ReviewResponse } from "@point-edit/core";
import type { FileChange } from "./apply.js";
import { unifiedDiff } from "./diff.js";
import { attempt, newRequestUrl, run, SECRET, webOf, type Opts } from "./compose/share.js";

/** A version of a file; line endings don't count, since Git may change them. `null` is no file. */
const mark = (text: string | null) =>
  text === null ? "none" : createHash("sha1").update(text.replace(/\r\n/g, "\n")).digest("hex").slice(0, 16);
const MAX_VERSIONS = 200;

/**
 * Send for review: what Point-and-Edit changed goes to a new branch and a pull
 * request, for a developer to review. Only those changes go, put on top of the
 * latest default branch, so the person's own branch, other edits and unpushed
 * commits stay out of it, and their working folder isn't touched. Never forced.
 * Kept changes nobody could write (a team can't, or styling can't do them) go
 * in the pull request as requests; with only requests, it's a GitHub issue.
 */
export function createReviewService(root: string, team: () => string) {
  const logFile = path.join(root, "node_modules", ".cache", "point-edit", "written.json");
  const toRel = (absolute: string) => path.relative(root, absolute).split(path.sep).join("/");
  /**
   * Each file with the versions Point-and-Edit took it through, in a row. When someone else edits
   * it in between, the row starts over, so a commit or a file that isn't in it holds their edits.
   */
  let written = load();

  function load(): Map<string, string[]> {
    const map = new Map<string, string[]>();
    try {
      const kept = JSON.parse(fs.readFileSync(logFile, "utf8")) as Record<string, unknown>;
      for (const [file, row] of Object.entries(kept))
        if (Array.isArray(row)) map.set(file, row.filter((v): v is string => typeof v === "string"));
    } catch {
      // Nothing written yet.
    }
    return map;
  }
  function keep() {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.writeFileSync(logFile, JSON.stringify(Object.fromEntries(written)));
    } catch {
      // No node_modules: the list lasts while the server runs.
    }
  }

  /** What Point-and-Edit wrote or put back. */
  function noteWrites(changes: Pick<FileChange, "absolute" | "before" | "after">[]) {
    for (const { absolute, before, after } of changes) {
      const row = written.get(toRel(absolute)) ?? [];
      const from = mark(before);
      written.set(toRel(absolute), [...(row.at(-1) === from ? row : [from]), mark(after)].slice(-MAX_VERSIONS));
    }
    keep();
  }

  async function repo() {
    const top = await run(root, "git", ["rev-parse", "--show-toplevel"]).catch(() => {
      throw new Error("This project isn't in a Git repository, so there's nowhere to send it.");
    });
    const prefix = await run(root, "git", ["rev-parse", "--show-prefix"]);
    const git = (args: string[], opts?: Opts) => run(top, "git", args, opts);
    return { top, prefix, git };
  }

  /** What Point-and-Edit changed that differs from the last commit: its writes. */
  async function changed() {
    const { top, prefix, git } = await repo();
    if (!written.size) return { top, prefix, git, files: [] };
    const paths = [...written.keys()].map((f) => prefix + f);
    // Raw: each entry starts with a two-letter status, which may begin with a space.
    const raw = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...paths], { raw: true });
    const files: { file: string; at: string; status: ReviewFile["status"] }[] = [];
    for (const entry of raw.split("\0").filter(Boolean)) {
      const code = entry.slice(0, 2);
      const at = entry.slice(3);
      if (!at.startsWith(prefix)) continue;
      const status = code === "??" || code.includes("A") ? "added" : code.includes("D") ? "deleted" : "modified";
      files.push({ file: at.slice(prefix.length), at, status });
    }
    // Ones that are back as they were drop off the list.
    const still = new Set(files.map((f) => f.file));
    if ([...written.keys()].some((f) => !still.has(f))) {
      written = new Map([...written].filter(([f]) => still.has(f)));
      keep();
    }
    // Read once: what's compared, checked and sent is the same text.
    const read = await Promise.all(
      files.map(async (f) => {
        const before = f.status === "added" ? null : await attempt(git(["show", `HEAD:${f.at}`], { raw: true }));
        const after = f.status === "deleted" ? null : readOr(path.join(top, f.at));
        const row = written.get(f.file);
        const mixed = Boolean(row) && !(row!.at(-1) === mark(after) && row!.includes(mark(before)));
        const seen = createHash("sha1").update(JSON.stringify([f.status, before, after])).digest("hex");
        return { ...f, before: before ?? "", after: after ?? "", mixed, seen };
      }),
    );
    return { top, prefix, git, files: read };
  }

  const readOr = (file: string) => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return "";
    }
  };

  async function look(): Promise<ReviewResponse> {
    const { git, files } = await changed();
    const base = (await defaultBranch(git).catch(() => null))?.name ?? "main";
    const out: ReviewFile[] = files.map((f) => ({
      file: f.file,
      status: f.status,
      diff: unifiedDiff(f.file, f.before, f.after).diff,
      seen: f.seen,
      ...(f.mixed && { mixed: true }),
    }));
    return { ok: true, action: "look", team: team(), base, files: out };
  }

  async function remoteOf(git: (args: string[], opts?: Opts) => Promise<string>) {
    const remotes = (await git(["remote"])).split("\n").filter(Boolean);
    const remote = remotes.includes("origin") ? "origin" : remotes[0];
    if (!remote) throw new Error("This repository has no remote. Add one (git remote add origin …) to send for review.");
    return remote;
  }

  async function defaultBranch(git: (args: string[], opts?: Opts) => Promise<string>) {
    const remote = await remoteOf(git);
    const listed = (await git(["ls-remote", "--symref", remote, "HEAD"], { timeout: 20_000 })).split("\n");
    const base = listed.map((l) => /^ref: refs\/heads\/(\S+)\s+HEAD$/.exec(l)?.[1]).find(Boolean);
    const sha = listed.map((l) => l.split("\t")).find(([s, name]) => name === "HEAD" && /^[0-9a-f]+$/.test(s))?.[0];
    if (!base || !sha) throw new Error(`Couldn't find the default branch of ${remote}.`);
    return { name: base, remote, sha };
  }

  async function send(request: Extract<ReviewRequest, { action: "send" }>): Promise<ReviewResponse> {
    const title = String(request.title ?? "").trim().slice(0, 120);
    if (!title) return { ok: false, error: "Give it a title first." };
    const { top, git, files } = await changed();
    const wanted = new Map((Array.isArray(request.files) ? request.files : []).map((f) => [String(f?.file), f?.seen]));
    // Only what was shown is sent. A file edited, committed or put back since is shown again first.
    const now = new Map(files.map((f) => [f.file, f.seen]));
    const moved = [...wanted].filter(([file, seen]) => !seen || now.get(file) !== seen).map(([file]) => file);
    if (moved.length)
      return { ok: false, changed: moved, error: `Not sent: ${moved.join(", ")} changed after you opened this. Check the new diff, then send again.` };
    const picked = files.filter((f) => wanted.has(f.file));
    const requests = (Array.isArray(request.requests) ? request.requests : []).slice(0, 50);
    if (!picked.length && !requests.length) return { ok: false, error: "Nothing to send: pick a file or keep a change first." };
    for (const f of picked) {
      if (SECRET.test(f.after))
        return { ok: false, error: `Not sent: ${f.file} seems to contain a key or password. Take it out first.` };
    }

    const base = await defaultBranch(git);
    const web = webOf(await git(["remote", "get-url", base.remote]));
    const who = team();
    const body = bodyOf(who, request.note, picked.map((f) => f.file), requests);
    const repoArg = web ? ["--repo", `${web.host}/${web.repo}`] : [];
    const gh = (args: string[]) => attempt(run(top, "gh", args, { timeout: 30_000 }));

    if (!picked.length) {
      // Only requests: nothing to commit, so an issue.
      const url = web && /github/.test(web.host) ? /^https:\/\/\S+\/issues\/\d+$/m.exec(await gh(["issue", "create", ...repoArg, "--title", title, "--body", body]))?.[0] : undefined;
      if (url) return { ok: true, action: "send", kind: "issue", url, opened: true };
      const page = web && /github/.test(web.host)
        ? `https://${web.host}/${web.repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body.slice(0, 6000))}`
        : undefined;
      return { ok: true, action: "send", kind: "issue", url: page, opened: false };
    }

    await git(["fetch", "--no-tags", "--quiet", base.remote, `refs/heads/${base.name}`]);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "point-edit-"));
    const env = { GIT_INDEX_FILE: path.join(temp, "index") };
    const branch = `point-edit/${who}/${slug(title)}-${Date.now().toString(36).slice(-5)}`;
    try {
      // These changes alone, as a commit on the last local commit...
      await git(["read-tree", "HEAD"], { env });
      for (const f of picked) {
        if (f.status === "deleted") await git(["update-index", "--force-remove", "--", f.at], { env });
        else {
          const sha = await git(["hash-object", "-w", "--stdin"], { input: f.after });
          await git(["update-index", "--add", "--cacheinfo", `100644,${sha},${f.at}`], { env });
        }
      }
      const mine = await git(["commit-tree", await git(["write-tree"], { env }), "-p", "HEAD"], { input: `${title}\n` });
      // ...then moved onto the latest default branch, like a cherry-pick, in Git's object store only.
      const merged = await run(top, "git", ["merge-tree", "--write-tree", "--no-messages", "--merge-base=HEAD", base.sha, mine]).catch(
        (err: Error) => {
          if (/usage|unknown option/i.test(err.message)) throw new Error("Send for review needs Git 2.40 or newer. Update Git and try again.");
          throw new Error(
            `Not sent: ${picked.map((f) => f.file).join(", ")} changed on ${base.name} since your copy. Update your copy (git pull), check the page, and send again. (${err.message})`,
          );
        },
      );
      const tree = merged.split("\n")[0];
      if (tree === (await git(["rev-parse", `${base.sha}^{tree}`]))) throw new Error(`Not sent: ${base.name} already has these changes.`);
      const commit = await git(["commit-tree", tree, "-p", base.sha], { input: `${title}\n\n${body}\n` });
      await git(["push", "--quiet", base.remote, `${commit}:refs/heads/${branch}`]);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }

    // Sent: they're the reviewer's now.
    for (const f of picked) written.delete(f.file);
    keep();
    if (!web) return { ok: true, action: "send", kind: "pr", branch, opened: false };
    const url = /github/.test(web.host)
      ? /^https:\/\/\S+\/pull\/\d+$/m.exec(await gh(["pr", "create", ...repoArg, "--base", base.name, "--head", branch, "--title", title, "--body", body]))?.[0]
      : undefined;
    return { ok: true, action: "send", kind: "pr", branch, url: url ?? newRequestUrl(web, base.name, branch), opened: Boolean(url) };
  }

  async function handle(request: ReviewRequest): Promise<ReviewResponse> {
    try {
      if (request?.action === "look") return await look();
      if (request?.action === "send") return await send(request);
      return { ok: false, error: "Unknown action." };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { handle, noteWrites };
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "changes";

function bodyOf(team: string, note: string | undefined, files: string[], requests: ReviewNote[]) {
  const parts = [`Sent for review by the ${teamLabel(team)} team from Point-and-Edit.`];
  if (note?.trim()) parts.push(note.trim().slice(0, 4000));
  if (files.length) parts.push(`**Changed**\n${files.map((f) => `- \`${f}\``).join("\n")}`);
  if (requests.length)
    parts.push(
      `**For a developer to make**\n${requests
        .map((r) => {
          const where = r.file ? ` (\`${r.file}${r.line ? `:${r.line}` : ""}\`)` : "";
          return `- [ ] ${String(r.summary).slice(0, 300)}, on ${String(r.target).slice(0, 120)}${where}${r.details ? `: ${String(r.details).slice(0, 500)}` : ""}`;
        })
        .join("\n")}`,
    );
  return parts.join("\n\n");
}
