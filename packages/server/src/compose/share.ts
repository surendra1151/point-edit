import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Draft, ShareInfo } from "@point-edit/core";

/**
 * Sharing a draft: a pull request with only that draft's files. The commit is
 * built beside the checkout (its own index file), so the user's branch,
 * staged files and working folder stay as they are, and it's pushed normally,
 * never forced.
 */

/** `raw`: the output as it is; otherwise trimmed. */
export type Opts = { input?: string; env?: Record<string, string>; timeout?: number; raw?: boolean };

/** A remote's address can hold a token. */
const redact = (text: string) => text.replace(/(\w+:\/\/)[^/\s@]+@/g, "$1");

export function run(cwd: string, command: string, args: string[], { input, env, timeout = 60_000, raw = false }: Opts = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      { cwd, timeout, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", ...env } },
      (err, stdout, stderr) => {
        if (!err) return resolve(raw ? String(stdout) : stdout.trim());
        const said = redact(String(stderr)).split("\n").filter((l) => l.trim() && !l.startsWith("hint:"));
        const line = said.find((l) => /^(?:fatal|error|remote: error)/i.test(l)) ?? said[said.length - 1];
        reject(new Error(err.killed ? `${command} took too long.` : (line ?? `${command} ${args[0]} failed.`)));
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });
}

export const attempt = (p: Promise<string>) => p.catch(() => "");

/** Who the user is in Git; only the name, as it's written into shared files. */
export const gitName = (root: string) => attempt(run(root, "git", ["config", "user.name"], { timeout: 5000 }));

export const hashOf = (code: string) => createHash("sha1").update(code).digest("hex").slice(0, 12);

/** Where the remote lives on the web, for GitHub, GitLab and the like. */
export function webOf(url: string): { host: string; repo: string } | null {
  const m =
    /^(?:https?|ssh|git):\/\/(?:[^/@]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(url) ??
    /^(?:[^/@:]+@)?([^/:]+):(?!\/\/)(.+?)(?:\.git)?\/?$/.exec(url);
  return m && m[1].includes(".") ? { host: m[1], repo: m[2] } : null;
}

/** The page that opens a pull request, for when `gh` can't. */
export function newRequestUrl(web: { host: string; repo: string }, base: string, branch: string): string | undefined {
  const at = `https://${web.host}/${web.repo}`;
  if (/gitlab/.test(web.host))
    return `${at}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${encodeURIComponent(branch)}&merge_request%5Btarget_branch%5D=${encodeURIComponent(base)}`;
  if (/github/.test(web.host)) return `${at}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`;
  if (/bitbucket/.test(web.host)) return `${at}/pull-requests/new?source=${encodeURIComponent(branch)}`;
}

export const SECRET =
  /AIza[\w-]{30}|\bgsk_\w{20}|\bsk-[\w-]{20}|\bgh[pousr]_\w{30}|\bgithub_pat_\w{20}|\bAKIA[0-9A-Z]{16}|\bxox[abprs]-[\w-]{10}|-----BEGIN [A-Z ]*PRIVATE KEY/;

/** `files` are absolute; the first two are the draft's own. */
export async function shareDraft(root: string, draft: Draft, files: string[], look: boolean): Promise<ShareInfo> {
  const top = await run(root, "git", ["rev-parse", "--show-toplevel"]).catch(() => {
    throw new Error("This project isn't in a Git repository, so there's nowhere to share to.");
  });
  const git = (args: string[], opts?: Opts) => run(top, "git", args, opts);
  const prefix = await run(root, "git", ["rev-parse", "--show-prefix"]);
  const entries = files.map((file) => ({
    file: prefix + path.relative(root, file).split(path.sep).join("/"),
    text: fs.readFileSync(file, "utf8"),
  }));
  const leaky = entries.find((e) => SECRET.test(e.text));
  if (leaky) throw new Error(`Not shared: ${leaky.file} seems to contain a key or password. Take it out first.`);

  const remotes = (await git(["remote"])).split("\n").filter(Boolean);
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  if (!remote) throw new Error("This repository has no remote. Add one (git remote add origin …) to share drafts.");
  const branch = `point-edit/${draft.id}`;
  const listed = (await git(["ls-remote", "--symref", remote, "HEAD", `refs/heads/${branch}`], { timeout: 20_000 })).split("\n");
  const base = listed.map((l) => /^ref: refs\/heads\/(\S+)\s+HEAD$/.exec(l)?.[1]).find(Boolean);
  const shaOf = (ref: string) => listed.map((l) => l.split("\t")).find(([sha, name]) => name === ref && /^[0-9a-f]+$/.test(sha))?.[0];
  const baseSha = shaOf("HEAD");
  const tip = shaOf(`refs/heads/${branch}`);
  if (!base || !baseSha) throw new Error(`Couldn't find the default branch of ${remote}.`);

  const web = webOf(await git(["remote", "get-url", remote]));
  const tracked = await attempt(git(["ls-files", "--", ...entries.map((e) => e.file)]));
  const info: ShareInfo = {
    repo: web ? `${web.host}/${web.repo}` : remote,
    base,
    branch,
    files: entries.map((e) => e.file),
    update: Boolean(tip),
    untracked: tracked.split("\n").filter(Boolean).length < entries.length,
  };
  if (look) return info;

  await git(["fetch", "--no-tags", "--quiet", remote, `refs/heads/${base}`, ...(tip ? [`refs/heads/${branch}`] : [])]);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "point-edit-"));
  const env = { GIT_INDEX_FILE: path.join(temp, "index") };
  try {
    await git(["read-tree", baseSha], { env });
    const blobs: { file: string; sha: string }[] = [];
    for (const { file, text } of entries) {
      const sha = await git(["hash-object", "-w", "--stdin"], { input: text });
      blobs.push({ file, sha });
      await git(["update-index", "--add", "--cacheinfo", `100644,${sha},${file}`], { env });
    }
    const tree = await git(["write-tree"], { env });
    if (tree === (await git(["rev-parse", `${baseSha}^{tree}`]))) throw new Error(`${draft.name} is already in ${base} as it is now.`);

    const own = `refs/point-edit/${draft.id}`;
    let same = false;
    if (tip) {
      const there = await Promise.all(blobs.map((b) => attempt(git(["rev-parse", "--verify", "--quiet", `${tip}:${b.file}`]))));
      same = there.every((sha, i) => sha === blobs[i].sha);
      // Someone pushed to the draft's branch: theirs isn't replaced.
      if (!same && (await attempt(git(["rev-parse", "--verify", "--quiet", own]))) !== tip) {
        const who = await attempt(git(["log", "-1", "--format=%an", tip]));
        throw new Error(`Not shared: ${who || "someone"} changed this draft on the branch ${branch}. Pull that branch first.`);
      }
    }
    if (!same) {
      const behind = tip && (await git(["merge-base", tip, baseSha]).catch(() => "")) !== baseSha;
      const parents = tip ? [tip, ...(behind ? [baseSha] : [])] : [baseSha];
      const message = `${tip ? "Update" : "Share"} the draft ${draft.name}\n`;
      const commit = await git(["commit-tree", tree, ...parents.flatMap((p) => ["-p", p])], { input: message });
      await git(["push", "--quiet", remote, `${commit}:refs/heads/${branch}`]);
      await git(["update-ref", own, commit]);
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  if (!web) return info;
  info.url = newRequestUrl(web, base, branch);
  const repo = ["--repo", `${web.host}/${web.repo}`];
  const gh = (args: string[]) => attempt(run(top, "gh", args, { timeout: 30_000 }));
  if (/gitlab|bitbucket/.test(web.host)) return info;
  const asUrl = (text: string) => /^https:\/\/\S+\/pull\/\d+$/m.exec(text)?.[0];
  const body = [
    draft.summary,
    `A draft component${draft.owner ? ` by ${draft.owner}` : ""}. It isn't used in the app yet.`,
    "To see it live, check out this branch, start the dev server and open Point-and-Edit's canvas.",
  ].join("\n\n");
  const url =
    asUrl(await gh(["pr", "list", ...repo, "--head", branch, "--state", "open", "--json", "url", "--jq", ".[0].url"])) ??
    asUrl(await gh(["pr", "create", ...repo, "--base", base, "--head", branch, "--title", `Draft: ${draft.name}`, "--body", body]));
  return url ? { ...info, url, opened: true } : info;
}
