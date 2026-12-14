import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApplyService, createComposeService } from "../src/index";
import { newRequestUrl, webOf } from "../src/compose/share";

// Real repositories and type checks: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

let tmp: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const at = (who: string, file = "") => path.join(tmp, who, "app", file);
const open = (who: string) => {
  const root = at(who);
  return createComposeService(root, { apiKey: "" }, createApplyService(root));
};
const clone = (who: string) => {
  git(tmp, "clone", "-q", "remote.git", who);
  git(at(who, ".."), "config", "user.name", who);
  git(at(who, ".."), "config", "user.email", `${who}@example.com`);
};
const blank = async (compose: ReturnType<typeof open>, name: string) => {
  const r = await compose.handle({ action: "blank", name });
  if (!r.ok || r.action !== "blank") throw new Error(JSON.stringify(r));
  return r.draft;
};
const edit = (compose: ReturnType<typeof open>, id: string) =>
  compose.handle({
    action: "element",
    element: { kind: "button", className: "p-2" },
    target: { draftId: id },
    position: "inside-end",
  });

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-share-")));
  git(tmp, "init", "-q", "--bare", "-b", "main", "remote.git");
  clone("Ada");
  git(at("Ada", ".."), "checkout", "-q", "-B", "main");
  fs.mkdirSync(at("Ada", "src"), { recursive: true });
  fs.writeFileSync(at("Ada", "src/App.tsx"), "export default function App() {\n  return <main />;\n}\n");
  fs.writeFileSync(at("Ada", "package.json"), "{}");
  git(at("Ada", ".."), "add", ".");
  git(at("Ada", ".."), "commit", "-qm", "start");
  git(at("Ada", ".."), "push", "-q", "origin", "main");
  clone("Kim");
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const inRemote = (ref: string) => git(path.join(tmp, "remote.git"), "diff", "--name-only", "main", ref).split("\n");

describe("draft details", () => {
  it("keeps one file per draft, with its owner, and takes over the old shared list", async () => {
    const ada = open("Ada");
    const one = await blank(ada, "One");
    const dir = at("Ada", ".point-edit/drafts");
    expect(one).toMatchObject({ owner: "Ada", status: "draft" });
    expect(fs.readdirSync(dir).sort()).toEqual([`${one.id}.json`, `${one.id}.tsx`]);

    const details = JSON.parse(fs.readFileSync(path.join(dir, `${one.id}.json`), "utf8"));
    delete details.status;
    fs.rmSync(path.join(dir, `${one.id}.json`));
    fs.writeFileSync(path.join(dir, "drafts.json"), JSON.stringify({ version: 1, drafts: [{ ...details, summary: "Old" }] }));
    expect(await open("Ada").handle({ action: "list" })).toMatchObject({ drafts: [{ id: one.id, summary: "Old", status: "draft" }] });
    expect(fs.readdirSync(dir).sort()).toEqual([`${one.id}.json`, `${one.id}.tsx`]);
  });

  it("puts an approved draft back in review when its code changes", async () => {
    const ada = open("Ada");
    const { id } = await blank(ada, "One");
    await ada.handle({ action: "status", draftId: id, status: "approved" });
    expect(await ada.handle({ action: "list" })).toMatchObject({ drafts: [{ status: "approved" }] });
    await edit(ada, id);
    expect(await ada.handle({ action: "list" })).toMatchObject({ drafts: [{ status: "review" }] });
  });

  it("never writes over details with a merge conflict", async () => {
    const ada = open("Ada");
    const { id } = await blank(ada, "One");
    const file = at("Ada", `.point-edit/drafts/${id}.json`);
    fs.writeFileSync(file, "<<<<<<< HEAD\n{}\n");
    await edit(ada, id);
    expect(fs.readFileSync(file, "utf8")).toBe("<<<<<<< HEAD\n{}\n");
  });
});

describe("sharing a draft", () => {
  it("pushes only that draft, leaves the checkout alone, and reaches a teammate who pulls", async () => {
    const ada = open("Ada");
    const draft = await blank(ada, "One");
    await blank(ada, "Private");
    fs.writeFileSync(at("Ada", "src/App.tsx"), "// not finished\n");
    fs.writeFileSync(at("Ada", "src/Staged.tsx"), "export {};\n");
    git(at("Ada", ".."), "add", "app/src/Staged.tsx");
    const before = git(at("Ada", ".."), "status", "--porcelain", "-b", "-uall");

    const look = await ada.handle({ action: "share", draftId: draft.id, look: true });
    const branch = `point-edit/${draft.id}`;
    const files = [`app/.point-edit/drafts/${draft.id}.tsx`, `app/.point-edit/drafts/${draft.id}.json`];
    expect(look).toMatchObject({ ok: true, share: { base: "main", branch, files, update: false, untracked: true } });
    expect(git(path.join(tmp, "remote.git"), "branch", "--list", branch)).toBe("");

    const shared = await ada.handle({ action: "share", draftId: draft.id });
    expect(shared).toMatchObject({ ok: true, draft: { status: "review" } });
    expect(inRemote(branch).sort()).toEqual([...files].sort());
    expect(git(at("Ada", ".."), "status", "--porcelain", "-b", "-uall")).toBe(before);

    // Kim's dev server is already running when the branch is merged and pulled.
    const kim = open("Kim");
    expect(await kim.handle({ action: "list" })).toMatchObject({ drafts: [] });
    git(at("Kim", ".."), "pull", "-q", "origin", branch);
    expect(await kim.handle({ action: "list" })).toMatchObject({ drafts: [{ name: "One", owner: "Ada", status: "review" }] });
  });

  it("updates the same branch, but not over a teammate's change", async () => {
    const ada = open("Ada");
    const { id } = await blank(ada, "One");
    const branch = `point-edit/${id}`;
    await ada.handle({ action: "share", draftId: id });
    await edit(ada, id);
    // Main moves on meanwhile.
    fs.writeFileSync(at("Kim", "src/New.tsx"), "export {};\n");
    git(at("Kim", ".."), "add", ".");
    git(at("Kim", ".."), "commit", "-qm", "new");
    git(at("Kim", ".."), "push", "-q", "origin", "HEAD:main");
    expect(await ada.handle({ action: "share", draftId: id })).toMatchObject({ ok: true, share: { update: true } });
    expect(inRemote(branch)).toHaveLength(2);

    git(at("Kim", ".."), "fetch", "-q", "origin", branch);
    git(at("Kim", ".."), "checkout", "-q", "FETCH_HEAD");
    fs.appendFileSync(at("Kim", `.point-edit/drafts/${id}.tsx`), "// Kim was here\n");
    git(at("Kim", ".."), "commit", "-qam", "tweak");
    git(at("Kim", ".."), "push", "-q", "origin", `HEAD:${branch}`);
    const theirs = git(path.join(tmp, "remote.git"), "rev-parse", branch);
    await edit(ada, id);
    expect(await ada.handle({ action: "share", draftId: id })).toMatchObject({ ok: false, error: expect.stringContaining("Kim") });
    expect(git(path.join(tmp, "remote.git"), "rev-parse", branch)).toBe(theirs);
  });

  it("takes the drafts inside it along, and refuses keys", async () => {
    const ada = open("Ada");
    const inner = await blank(ada, "Inner");
    const outer = await blank(ada, "Outer");
    await ada.handle({ action: "place", source: { draftId: inner.id }, target: { draftId: outer.id }, position: "inside-end" });
    expect(await ada.handle({ action: "share", draftId: outer.id })).toMatchObject({ ok: true });
    expect(inRemote(`point-edit/${outer.id}`)).toHaveLength(4);

    fs.appendFileSync(at("Ada", `.point-edit/drafts/${inner.id}.tsx`), `// ${"AIza"}${"x".repeat(35)}\n`);
    expect(await ada.handle({ action: "share", draftId: inner.id })).toMatchObject({
      ok: false,
      error: expect.stringContaining("key"),
    });
    expect(await ada.handle({ action: "list" })).toMatchObject({ drafts: [{ status: "draft" }, {}] });
  });

  it("says so when there's nowhere to share to", async () => {
    const ada = open("Ada");
    const { id } = await blank(ada, "One");
    git(at("Ada", ".."), "remote", "remove", "origin");
    expect(await ada.handle({ action: "share", draftId: id, look: true })).toMatchObject({
      ok: false,
      error: expect.stringContaining("no remote"),
    });
  });
});

it("finds where a remote lives on the web, without its token", () => {
  const gh = { host: "github.com", repo: "acme/app" };
  for (const url of ["git@github.com:acme/app.git", "https://x:tok@github.com/acme/app.git", "ssh://git@github.com:22/acme/app"])
    expect(webOf(url)).toEqual(gh);
  expect(webOf("/srv/git/app.git")).toBeNull();
  expect(newRequestUrl(gh, "main", "point-edit/One-1")).toBe(
    "https://github.com/acme/app/compare/main...point-edit%2FOne-1?expand=1",
  );
  expect(newRequestUrl({ host: "gitlab.acme.io", repo: "a/b/c" }, "main", "x")).toContain("/a/b/c/-/merge_requests/new?");
});
