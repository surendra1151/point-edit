import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentName, AgentRun, AgentTask } from "@point-edit/core";
import { CLAUDE_ARGS, createAgentRunner, findAgent, hear } from "../src/agentRun";
import { createAgentHub, createApplyService } from "../src/index";

const BEFORE = 'export const Card = () => <div className="p-4">Hi</div>;\n';
const AFTER = BEFORE.replace("p-4", "p-8");

const task = (id: string, over: Partial<AgentTask> = {}) =>
  ({
    id, kind: "change", summary: "More padding", request: "more padding", target: "Card", file: "src/Card.tsx", line: 1, column: 27,
    component: "Card", tag: "div", ops: [{ op: "addClass", classes: ["p-8"] }], scope: "component", instances: 1, instanceIndex: 0, ...over,
  }) as AgentTask;

/** A project, and an agent command that runs `body` with `say`, `edit(file, text)`, `prompt` and `fs`. */
function setup(body: string, options: { compile?: (file: string) => Promise<unknown>; timeoutMs?: number; agent?: AgentName } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-run-")));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/Card.tsx"), BEFORE);
  fs.writeFileSync(path.join(root, "src/Other.tsx"), "export const Other = 1;\n");
  const command = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pe-agent-cmd-")), "agent.cjs");
  fs.writeFileSync(
    command,
    `#!${process.execPath}
const fs = require("fs"), path = require("path");
const say = (e) => console.log(JSON.stringify(e));
const edit = (file, text) => {
  say({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: path.resolve(file) } }] } });
  fs.writeFileSync(file, text);
};
const done = (result) => say({ type: "result", is_error: false, result });
let prompt = ""; process.stdin.on("data", (d) => (prompt += d)).on("end", () => { ${body} });`,
    { mode: 0o755 },
  );
  const hub = createAgentHub(root, { checkTimeoutMs: 50 });
  const apply = createApplyService(root);
  const runner = createAgentRunner(root, hub, apply, { find: () => command, ...options });
  const read = (file = "src/Card.tsx") => fs.readFileSync(path.join(root, file), "utf8");
  const start = (...tasks: AgentTask[]) => {
    hub.handle({ action: "share", tasks });
    return runner.handle({ action: "run", agent: options.agent ?? "claude", ids: tasks.map((t) => t.id) });
  };
  const now = () => {
    const r = runner.handle({ action: "poll" });
    if (!r.ok) throw new Error(r.error);
    return r;
  };
  const finished = () =>
    vi.waitFor(() => {
      const run = now().run!;
      expect(run.state).not.toBe("running");
      return run;
    }, 8000) as Promise<AgentRun>;
  return { root, hub, apply, runner, read, start, now, finished };
}

afterEach(() => vi.unstubAllEnvs());

describe("running an agent", () => {
  it("gives it the change, shows what it changed and undoes it", async () => {
    const t = setup(`fs.writeFileSync("prompt.txt", prompt); edit("src/Card.tsx", ${JSON.stringify(AFTER)}); done("More padding on Card.");`);
    expect(t.start(task("a"))).toMatchObject({ ok: true, run: { state: "running", agent: "claude" } });
    expect(t.hub.get("a")!.status).toBe("working");
    const run = await t.finished();
    expect(run).toMatchObject({ state: "done", summary: "More padding on Card.", files: [{ file: "src/Card.tsx", additions: 1, deletions: 1 }] });
    expect(t.read("prompt.txt")).toContain("add classes p-8");
    expect(t.read("prompt.txt")).toContain("src/Card.tsx:1:27");
    // The page is asked to check it, as after an agent connected over MCP.
    expect(t.hub.get("a")!.status).toBe("checking");
    expect(t.apply.undo(run.applyId!)).toEqual({ files: ["src/Card.tsx"] });
    expect(t.read()).toBe(BEFORE);
  });

  it("leaves what the user saved meanwhile out of its diff and undo", async () => {
    const t = setup(`edit("src/Card.tsx", ${JSON.stringify(AFTER)}); fs.writeFileSync("src/Other.tsx", "mine"); done("ok");`);
    t.start(task("a"));
    const run = await t.finished();
    expect(run.files.map((f) => f.file)).toEqual(["src/Card.tsx"]);
    t.apply.undo(run.applyId!);
    expect(t.read("src/Other.tsx")).toBe("mine");
  });

  it("removes a file it created on undo", async () => {
    const t = setup(`edit("src/New.tsx", "export const New = 1;"); done("ok");`);
    t.start(task("a"));
    const run = await t.finished();
    t.apply.undo(run.applyId!);
    expect(fs.existsSync(path.join(t.root, "src/New.tsx"))).toBe(false);
  });

  it("stopped, it keeps its edits for review and the change waits again", async () => {
    const t = setup(`edit("src/Card.tsx", ${JSON.stringify(AFTER)}); setInterval(() => {}, 1000);`);
    t.start(task("a"));
    await vi.waitFor(() => expect(t.read()).toBe(AFTER), 5000);
    t.runner.handle({ action: "stop" });
    const run = await t.finished();
    expect(run).toMatchObject({ state: "stopped", error: "Claude Code was stopped.", files: [{ file: "src/Card.tsx" }] });
    expect(t.hub.get("a")!.status).toBe("pending");
    t.apply.undo(run.applyId!);
    expect(t.read()).toBe(BEFORE);
  });

  it("stops when everything it was given is taken back, and after the time limit", async () => {
    const back = setup("setInterval(() => {}, 1000);");
    back.start(task("a"));
    back.runner.handle({ action: "withdraw", id: "a" });
    expect((await back.finished()).state).toBe("stopped");
    const late = setup("setInterval(() => {}, 1000);", { timeoutMs: 300 });
    late.start(task("a"));
    expect((await late.finished()).error).toContain("took longer than");
  });

  it("says why it failed", async () => {
    const login = setup(`say({ type: "result", is_error: true, result: "Not logged in. Run /login" }); process.exitCode = 1;`);
    login.start(task("a"));
    expect(await login.finished()).toMatchObject({ state: "failed", error: "Not logged in. Run /login Your files are as they were." });
    const old = setup(`console.error("error: unknown option '--restricted'"); process.exitCode = 1;`);
    old.start(task("a"));
    expect((await old.finished()).error).toContain("too old");
  });

  it("says when a file no longer builds, and when it changed nothing", async () => {
    const broken = setup(`edit("src/Card.tsx", "oops("); done("ok");`, { compile: () => Promise.reject(new Error("Unexpected token\nat 1")) });
    broken.start(task("a"));
    expect((await broken.finished()).problem).toBe("src/Card.tsx no longer builds: Unexpected token");
    const nothing = setup(`done("It already looks like that.");`);
    nothing.start(task("a"));
    expect((await nothing.finished()).files).toEqual([]);
    expect(nothing.hub.get("a")!.status).toBe("failed");
  });

  it("notices what Codex writes through its shell", async () => {
    const t = setup(
      `fs.writeFileSync("src/Card.tsx", "x"); say({ type: "item.completed", item: { type: "file_change", changes: [{ path: path.resolve("src/Card.tsx") }] } });
       fs.writeFileSync("src/Other.tsx", "y"); say({ type: "item.completed", item: { type: "agent_message", text: "Done." } });`,
      { agent: "codex" },
    );
    t.start(task("a"));
    expect(await t.finished()).toMatchObject({ summary: "Done.", files: [{ file: "src/Card.tsx" }], problem: expect.stringContaining("src/Other.tsx") });
  });

  it("runs one at a time, only from this computer, and only what was shared", async () => {
    const t = setup("setInterval(() => {}, 1000);");
    expect(t.runner.handle({ action: "run", agent: "claude", ids: ["nope"] })).toMatchObject({ ok: false });
    expect(t.runner.handle({ action: "run", agent: "toString" as AgentName, ids: ["a"] })).toMatchObject({ ok: false });
    t.hub.handle({ action: "share", tasks: [task("z")] });
    expect(t.runner.handle({ action: "run", agent: "claude", ids: ["z"] }, false)).toMatchObject({ ok: false });
    expect(t.runner.handle({ action: "poll" }, false)).not.toHaveProperty("agents");
    t.start(task("a"));
    expect(t.start(task("b"))).toMatchObject({ ok: false, error: expect.stringContaining("still working") });
    t.runner.handle({ action: "stop" });
    await t.finished();
  });

  it("doesn't pass on the session of a Claude Code that started the dev server", async () => {
    vi.stubEnv("CLAUDECODE", "1");
    vi.stubEnv("CLAUDE_CODE_SESSION_ID", "outer");
    vi.stubEnv("CLAUDE_CONFIG_DIR", "/mine");
    const t = setup(`done(Object.keys(process.env).filter((k) => /^CLAUDE(CODE$|_CODE_SESSION_ID|_CONFIG_DIR)/.test(k)).join());`);
    t.start(task("a"));
    expect((await t.finished()).summary).toBe("CLAUDE_CONFIG_DIR");
  });
});

describe("the agent's command", () => {
  it("can't run commands or skip permissions", () => {
    const tools = CLAUDE_ARGS[CLAUDE_ARGS.indexOf("--tools") + 1].split(",");
    expect(tools).toEqual(["Read", "Edit", "Write", "Glob", "Grep"]);
    expect(CLAUDE_ARGS).toContain("--restricted");
    expect(CLAUDE_ARGS.join(" ")).not.toMatch(/bypass|dangerously/);
  });

  it("is found on the PATH or where its installer puts it, and can be set", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "pe-home-"));
    const bin = path.join(home, ".local/bin/codex");
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    fs.writeFileSync(bin, "", { mode: 0o755 });
    expect(findAgent("codex", ["bin"], home)).toBe(bin);
    vi.stubEnv("POINT_EDIT_CODEX", "/none");
    expect(findAgent("codex", [], home)).toBeNull();
  });

  it("output that isn't JSON or isn't known says nothing", () => {
    expect(hear("claude", "hello")).toEqual({});
    expect(hear("codex", '{"type":"turn.started"}')).toEqual({});
  });
});

it("gives agents project patterns without provider keys and blocks completion for unsafe changes", async () => {
  vi.stubEnv("POINT_EDIT_API_KEY", "private");
  vi.stubEnv("POINT_EDIT_API_KEY_2", "other");
  const unsafe = BEFORE.replace("Hi", "{eval('1')}");
  const t = setup(`fs.writeFileSync("prompt.txt", prompt); edit("src/Card.tsx", ${JSON.stringify(unsafe)});
    done(process.env.POINT_EDIT_API_KEY || process.env.POINT_EDIT_API_KEY_2 || "clean");`);
  t.start(task("a"));
  const run = await t.finished();
  expect(t.read("prompt.txt")).toContain('"div":"p-4"');
  expect(run).toMatchObject({ state: "failed", problem: expect.stringContaining("eval"), summary: "clean" });
  expect(t.hub.get("a")!.status).toBe("failed");
  expect(t.apply.undo(run.applyId!)).toEqual({ files: ["src/Card.tsx"] });
});
