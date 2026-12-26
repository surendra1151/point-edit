import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { AgentTask } from "@point-edit/core";
import { createAgentHub, createMcpServer } from "../src/index";

type NewTask = Omit<AgentTask, "status" | "sharedAt">;

const task = (over: Partial<NewTask> = {}): NewTask => ({
  id: "chg_1",
  kind: "change",
  summary: "Gold ring on this card",
  request: "add a gold ring",
  target: "ProjectCard (2 of 6)",
  file: "src/Grid.tsx",
  line: 3,
  column: 5,
  component: "ProjectCard",
  tag: "article",
  ops: [{ op: "addClass", classes: ["ring-2"] }],
  scope: "instance",
  instances: 6,
  instanceIndex: 1,
  reason: "Only one of 6 instances should change.",
  ...over,
});

function setup(checkTimeoutMs = 2000) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-agent-")));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/Grid.tsx"), ["export function Grid() {", "  return (", "    <article className=\"p-4\">", "  );", "}"].join("\n"));
  return createAgentHub(root, { checkTimeoutMs });
}

describe("agent hub", () => {
  it("shares tasks, lists open ones and reads the source around them", () => {
    const hub = setup();
    hub.handle({ action: "share", tasks: [task()] });
    expect(hub.list()).toHaveLength(1);
    expect(hub.list()[0].status).toBe("pending");
    expect(hub.snippet(hub.list()[0])).toContain('   3|     <article className="p-4">');
  });

  it("complete waits for the page check and returns it", async () => {
    const hub = setup();
    hub.handle({ action: "share", tasks: [task()] });
    hub.handle({ action: "poll" }); // the overlay is open
    const done = hub.complete("chg_1", "Passed className to the second card");
    expect(hub.get("chg_1")!.status).toBe("checking");
    hub.handle({ action: "checked", id: "chg_1", check: { ok: false, missing: ["+ring-2"], extra: [] } });
    const result = await done;
    expect(result).toMatchObject({ task: { status: "failed", agentSummary: "Passed className to the second card", check: { missing: ["+ring-2"] } } });
    expect(hub.list().map((t) => t.id)).toEqual(["chg_1"]); // failed is still open
  });

  it("says when the page isn't open to check", async () => {
    const hub = setup();
    hub.handle({ action: "share", tasks: [task()] });
    expect(await hub.complete("chg_1", "done")).toMatchObject({ error: expect.stringContaining("isn't open in Dev Mode") });
  });

  it("times out when the page never reports", async () => {
    const hub = setup(50);
    hub.handle({ action: "share", tasks: [task()] });
    hub.handle({ action: "poll" });
    expect(await hub.complete("chg_1", "done")).toMatchObject({ error: expect.stringContaining("didn't report a check") });
  });

  it("marks free-form requests done without a check, and forgets withdrawn tasks", async () => {
    const hub = setup();
    hub.handle({ action: "share", tasks: [task({ id: "req", kind: "request", ops: [] }), task()] });
    expect(await hub.complete("req", "Built the modal")).toMatchObject({ task: { status: "done" } });
    hub.handle({ action: "withdraw", id: "chg_1" });
    expect(hub.list("all").map((t) => t.id)).toEqual(["req"]);
    expect(await hub.complete("nope", "x")).toMatchObject({ error: expect.stringContaining("No task nope") });
  });
});

describe("MCP server", () => {
  async function connect(hub = setup(), inspect?: Parameters<typeof createMcpServer>[2]) {
    const server = await createMcpServer(hub, undefined, inspect);
    const client = new Client({ name: "test-agent", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return { hub, client };
  }
  const textOf = (result: Awaited<ReturnType<Client["callTool"]>>) => (result.content as { text: string }[])[0].text;

  it("offers list_changes and complete_change with instructions", async () => {
    const { client } = await connect();
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual(["complete_change", "list_changes"]);
    expect(client.getInstructions()).toContain("complete_change waits while the page hot-reloads");
  });

  it("only exposes design metadata when enabled and filters results", async () => {
    const { client } = await connect(setup(), () => ({
      styles: [{ name: "brand", kind: "color", value: "#abcdef", from: "app", uses: [], count: 1 }],
      components: [],
    }));
    for (const name of ["get_design_system", "find_reusable_components"]) {
      const reply = await client.callTool({ name, arguments: { query: "BRAND" } });
      expect(JSON.parse(textOf(reply)).total).toBe(name === "get_design_system" ? 1 : 0);
    }
    await client.close();
  });

  it("describes each change with its scope, reason and source", async () => {
    const { hub, client } = await connect();
    expect(textOf(await client.callTool({ name: "list_changes", arguments: {} }))).toContain("No open changes");
    hub.handle({ action: "share", tasks: [task()] });
    const listed = textOf(await client.callTool({ name: "list_changes", arguments: {} }));
    expect(listed).toContain("## chg_1: Gold ring on this card");
    expect(listed).toContain("Element: <article> in ProjectCard (2 of 6), at src/Grid.tsx:3:5");
    expect(listed).toContain("Exact change (previewed and kept by the user): add classes ring-2");
    expect(listed).toContain("Scope: only this instance (2 of 6); the other instances must not change.");
    expect(listed).toContain("isn't open in Dev Mode");
    expect(listed).toContain('   3|     <article className="p-4">');
  });

  it("complete_change reports the page check back to the agent", async () => {
    const { hub, client } = await connect();
    hub.handle({ action: "share", tasks: [task()] });
    hub.handle({ action: "poll" });
    const call = client.callTool({ name: "complete_change", arguments: { id: "chg_1", summary: "Added ring-2 to ProjectCard" } });
    await new Promise((r) => setTimeout(r, 20));
    hub.handle({ action: "checked", id: "chg_1", check: { ok: false, missing: [], extra: ["instance 1 of 6", "instance 3 of 6"] } });
    const failed = await call;
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toContain("Changed where it shouldn't have: instance 1 of 6, instance 3 of 6");

    hub.handle({ action: "poll" });
    const again = client.callTool({ name: "complete_change", arguments: { id: "chg_1", summary: "Moved it to the call site" } });
    await new Promise((r) => setTimeout(r, 20));
    hub.handle({ action: "checked", id: "chg_1", check: { ok: true, missing: [], extra: [] } });
    expect(textOf(await again)).toBe('Verified: the page shows "Gold ring on this card" on ProjectCard (2 of 6).');
  });
});
