import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createReviewService } from "../src/review";

// A real remote and clone: Send for review only touches Git's object store and the remote.
let tmp: string;
let work: string;
let app: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
  fs.writeFileSync(path.join(app, file), text);
};
/** Written as Point-and-Edit does: the review hears what the file was and is. */
const edit = (review: ReturnType<typeof createReviewService>, file: string, text: string) => {
  const absolute = path.join(app, file);
  const before = fs.existsSync(absolute) ? fs.readFileSync(absolute, "utf8") : null;
  write(file, text);
  review.noteWrites([{ absolute, before, after: text }]);
};
const look = async (review: ReturnType<typeof createReviewService>) => {
  const r = await review.handle({ action: "look" });
  if (!r.ok || r.action !== "look") throw new Error("look failed");
  return r.files;
};
/** The files as the dialog shows them, which is what it asks to send. */
const shown = async (review: ReturnType<typeof createReviewService>) => (await look(review)).map(({ file, seen }) => ({ file, seen }));
const lines = (n: number, tag = "") => Array.from({ length: n }, (_, i) => `line ${i + 1}${tag}`).join("\n") + "\n";

beforeAll(() => {
  Object.assign(process.env, { GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" });
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-review-")));
  git(tmp, "init", "--quiet", "--bare", "-b", "main", "remote.git");
  git(tmp, "clone", "--quiet", "remote.git", "work");
  work = path.join(tmp, "work");
  app = path.join(work, "app"); // the project sits in a folder of the repository
  write("src/A.tsx", lines(30));
  write("src/B.tsx", lines(5));
  write("src/C.tsx", lines(5));
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "start");
  git(work, "push", "--quiet", "origin", "main");
  // Someone else moves main on: this copy is now behind.
  git(tmp, "clone", "--quiet", "remote.git", "other");
  fs.writeFileSync(path.join(tmp, "other/app/src/B.tsx"), lines(5, " (theirs)"));
  git(path.join(tmp, "other"), "commit", "--quiet", "-am", "theirs");
  git(path.join(tmp, "other"), "push", "--quiet", "origin", "main");
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// These run dozens of real git commands: on a busy machine that passes the usual 5 seconds.
describe("Send for review", { timeout: 30_000 }, () => {
  it("lists only what Point-and-Edit changed, then sends just that onto the latest main, leaving this copy alone", async () => {
    const review = createReviewService(app, () => "design");
    edit(review, "src/A.tsx", lines(30).replace("line 3\n", "line 3 (design)\n"));
    edit(review, "src/New.tsx", "export const New = () => null;\n");
    edit(review, "src/B.tsx", lines(5)); // as it was
    write("src/C.tsx", lines(5, " (my own edit)")); // not Point-and-Edit's: never sent

    const looked = await review.handle({ action: "look" });
    expect(looked).toMatchObject({ ok: true, team: "design", base: "main" });
    if (!looked.ok || looked.action !== "look") throw new Error("look failed");
    expect(looked.files.map((f) => [f.file, f.status])).toEqual([
      ["src/A.tsx", "modified"],
      ["src/New.tsx", "added"],
    ]);
    expect(looked.files[0].diff).toContain("+line 3 (design)");

    expect(looked.files.some((f) => f.mixed)).toBe(false);

    const head = git(work, "rev-parse", "HEAD");
    const status = git(work, "status", "--porcelain");
    const sent = await review.handle({
      action: "send",
      title: "Warmer pricing card",
      note: "Matches the new palette.",
      files: looked.files.map(({ file, seen }) => ({ file, seen })),
      requests: [{ summary: "Add a yearly toggle", target: "PricingCard", file: "src/A.tsx", line: 3 }],
    });
    expect(sent).toMatchObject({ ok: true, kind: "pr", opened: false });
    if (!sent.ok || sent.action !== "send") throw new Error("send failed");
    expect(sent.branch).toMatch(/^point-edit\/design\/warmer-pricing-card-\w+$/);

    // This copy: same commit, same files, same changes.
    expect(git(work, "rev-parse", "HEAD")).toBe(head);
    expect(git(work, "status", "--porcelain")).toBe(status);
    // The branch: on the latest main (their B), with A and New, without my own C edit.
    const remote = path.join(tmp, "remote.git");
    const show = (file: string) => git(remote, "show", `${sent.branch}:app/${file}`);
    expect(git(remote, "rev-parse", `${sent.branch}^`)).toBe(git(remote, "rev-parse", "main"));
    expect(show("src/B.tsx")).toContain("(theirs)");
    expect(show("src/A.tsx")).toContain("line 3 (design)");
    expect(show("src/New.tsx")).toContain("export const New");
    expect(show("src/C.tsx")).not.toContain("my own edit");
    const message = git(remote, "log", "-1", "--format=%B", sent.branch);
    expect(message).toContain("Sent for review by the Design team");
    expect(message).toContain("- [ ] Add a yearly toggle, on PricingCard (`src/A.tsx:3`)");

    // Sent files leave the list.
    const after = await review.handle({ action: "look" });
    expect(after.ok && after.action === "look" && after.files).toEqual([]);
  });

  it("refuses when main changed the same lines, and when a file holds a key", async () => {
    const review = createReviewService(app, () => "design");
    const other = path.join(tmp, "other");
    git(other, "pull", "--quiet");
    fs.writeFileSync(path.join(other, "app/src/A.tsx"), lines(30).replace("line 10\n", "line 10 (theirs)\n"));
    git(other, "commit", "--quiet", "-am", "theirs again");
    git(other, "push", "--quiet", "origin", "main");

    edit(review, "src/A.tsx", lines(30).replace("line 10\n", "line 10 (mine)\n"));
    const clash = await review.handle({ action: "send", title: "Clash", files: await shown(review) });
    expect(clash).toMatchObject({ ok: false, error: expect.stringContaining("src/A.tsx changed on main since your copy") });

    write("src/A.tsx", `const key = "gsk_${"a".repeat(30)}";\n`);
    const leak = await review.handle({ action: "send", title: "Key", files: await shown(review) });
    expect(leak).toMatchObject({ ok: false, error: expect.stringContaining("seems to contain a key") });
    expect(await review.handle({ action: "send", title: "", files: [] })).toMatchObject({ ok: false, error: "Give it a title first." });
  });

  it("sends only what was shown: a file edited or put back since is shown again first", async () => {
    git(work, "checkout", "--quiet", "--", ".");
    const review = createReviewService(app, () => "design");
    edit(review, "src/C.tsx", lines(5, " (design)"));
    const files = await shown(review);
    const heads = git(path.join(tmp, "remote.git"), "for-each-ref");
    fs.appendFileSync(path.join(app, "src/C.tsx"), "typed after the dialog opened\n");
    const refused = { ok: false, changed: ["src/C.tsx"], error: expect.stringContaining("Not sent: src/C.tsx changed after you opened this") };
    expect(await review.handle({ action: "send", title: "C", files })).toMatchObject(refused);
    // Names alone, as an older page sends them, aren't enough.
    expect(await review.handle({ action: "send", title: "C", files: [{ file: "src/C.tsx" }] as never })).toMatchObject({ ok: false });
    expect(git(path.join(tmp, "remote.git"), "for-each-ref")).toBe(heads);

    // Shown again, with a note that it holds someone's own edits; then it goes as shown.
    const [now] = await look(review);
    expect(now).toMatchObject({ mixed: true, diff: expect.stringContaining("+typed after the dialog opened") });
    const sent = await review.handle({ action: "send", title: "C", files: [now] });
    expect(sent).toMatchObject({ ok: true, kind: "pr" });

    git(work, "checkout", "--quiet", "--", ".");
    expect(await review.handle({ action: "send", title: "C", files: [now] })).toMatchObject({ ok: false, changed: ["src/C.tsx"] });
  });

  it("says which files hold edits Point-and-Edit didn't make, also after a restart", async () => {
    git(work, "checkout", "--quiet", "--", ".");
    fs.mkdirSync(path.join(app, "node_modules"), { recursive: true });
    const review = createReviewService(app, () => "design");
    write("src/A.tsx", lines(30).replace("line 1\n", "line 1 (by hand)\n"));
    edit(review, "src/A.tsx", fs.readFileSync(path.join(app, "src/A.tsx"), "utf8").replace("line 20\n", "line 20 (design)\n"));
    edit(review, "src/C.tsx", lines(5, " (one)"));
    edit(review, "src/C.tsx", lines(5, " (two)"));
    const mixed = async (r: typeof review) => (await look(r)).map((f) => [f.file, f.mixed ?? false]);
    expect(await mixed(review)).toEqual([["src/A.tsx", true], ["src/C.tsx", false]]);
    const restarted = createReviewService(app, () => "design");
    expect(await mixed(restarted)).toEqual([["src/A.tsx", true], ["src/C.tsx", false]]);
    // By hand between two writes counts too.
    fs.appendFileSync(path.join(app, "src/C.tsx"), "by hand\n");
    edit(restarted, "src/C.tsx", fs.readFileSync(path.join(app, "src/C.tsx"), "utf8").replace("line 1 (two)", "line 1 (three)"));
    expect(await mixed(restarted)).toEqual([["src/A.tsx", true], ["src/C.tsx", true]]);
  });
});
