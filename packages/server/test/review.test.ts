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

describe("Send for review", () => {
  it("lists only what Point-and-Edit changed, then sends just that onto the latest main, leaving this copy alone", async () => {
    const review = createReviewService(app, () => "design");
    write("src/A.tsx", lines(30).replace("line 3\n", "line 3 (design)\n"));
    write("src/New.tsx", "export const New = () => null;\n");
    review.noteWrites([path.join(app, "src/A.tsx"), path.join(app, "src/New.tsx"), path.join(app, "src/B.tsx")]);
    write("src/C.tsx", lines(5, " (my own edit)")); // not Point-and-Edit's: never sent

    const looked = await review.handle({ action: "look" });
    expect(looked).toMatchObject({ ok: true, team: "design", base: "main" });
    if (!looked.ok || looked.action !== "look") throw new Error("look failed");
    expect(looked.files.map((f) => [f.file, f.status])).toEqual([
      ["src/A.tsx", "modified"],
      ["src/New.tsx", "added"],
    ]);
    expect(looked.files[0].diff).toContain("+line 3 (design)");

    const head = git(work, "rev-parse", "HEAD");
    const status = git(work, "status", "--porcelain");
    const sent = await review.handle({
      action: "send",
      title: "Warmer pricing card",
      note: "Matches the new palette.",
      files: ["src/A.tsx", "src/New.tsx"],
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

    write("src/A.tsx", lines(30).replace("line 10\n", "line 10 (mine)\n"));
    review.noteWrites([path.join(app, "src/A.tsx")]);
    const clash = await review.handle({ action: "send", title: "Clash", files: ["src/A.tsx"] });
    expect(clash).toMatchObject({ ok: false, error: expect.stringContaining("src/A.tsx changed on main since your copy") });

    write("src/A.tsx", `const key = "gsk_${"a".repeat(30)}";\n`);
    const leak = await review.handle({ action: "send", title: "Key", files: ["src/A.tsx"] });
    expect(leak).toMatchObject({ ok: false, error: expect.stringContaining("seems to contain a key") });
    expect(await review.handle({ action: "send", title: "", files: ["src/A.tsx"] })).toMatchObject({ ok: false, error: "Give it a title first." });
  });
});
