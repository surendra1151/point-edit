import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AgentTask, DesignSystem } from "@point-edit/core";
import * as z from "zod";
import type { AgentHub } from "./agent.js";

/**
 * Point-and-Edit's MCP server, for Claude Code, Cursor, Codex and other
 * agents. Served over HTTP by the dev server, stateless: every request gets a
 * fresh server bound to the same hub, so there are no sessions to expire.
 */

const INSTRUCTIONS = `Point-and-Edit shares UI changes the user previewed and kept on their running app (in Dev Mode).
Workflow: call list_changes, edit the source for each change, then call complete_change with its id.
complete_change waits while the page hot-reloads and checks the element, and tells you whether the change is now on the page or what is still missing. If something is missing, fix it and call complete_change again.
Follow each change's scope: "all instances" means edit the component; "only this instance" means change it where that one instance is used (for example pass a className or prop), not the shared component.`;

/** "ProjectCard (2 of 6)" from the target when it names the component, else "Hero (Get started)". */
function elementName(task: AgentTask): string {
  const component = task.component ?? "?";
  if (!task.target || task.target === component) return component;
  return task.target.startsWith(component) ? task.target : `${component} (${task.target})`;
}

export function describeTask(task: AgentTask, snippet?: string): string {
  const where = task.file ? `${task.file}:${task.line}${task.column ? `:${task.column}` : ""}` : "unknown file";
  const lines = [
    `## ${task.id}: ${task.summary}`,
    `Status: ${task.status}`,
    `Element: <${task.tag ?? "?"}> in ${elementName(task)}, at ${where}`,
    `User's request: "${task.request}"`,
  ];
  if (task.ops.length) {
    lines.push(
      `Exact change (previewed and kept by the user): ${task.ops
        .map((op) =>
          op.op === "addClass"
            ? `add classes ${op.classes.join(" ")}`
            : op.op === "removeClass"
              ? `remove classes ${op.classes.join(" ")}`
              : op.op === "setStyle"
                ? `set ${op.property}: ${op.value}`
                : `set text to "${op.text}"`,
        )
        .join("; ")}`,
    );
  }
  lines.push(
    task.instances > 1
      ? task.scope === "instance"
        ? `Scope: only this instance (${task.instanceIndex + 1} of ${task.instances}); the other instances must not change.`
        : `Scope: all ${task.instances} instances (edit the component).`
      : "Scope: this element.",
  );
  if (task.scope === "instance" && task.instances > 1 && task.usedIn) {
    lines.push(`This instance is rendered by ${task.usedIn.component} (${task.usedIn.file}, around line ${task.usedIn.line}); make the instance-only change there.`);
  }
  if (task.reason) lines.push(`Why Point-and-Edit didn't write it itself: ${task.reason}`);
  if (task.note) lines.push(`Note: ${task.note}`);
  if (task.element) {
    lines.push(`Element now: classes "${task.element.classes.join(" ")}"${task.element.text ? `, text "${task.element.text}"` : ""}`);
    if (task.element.chain.length) lines.push(`Component chain: ${task.element.chain.join(" > ")}`);
  }
  if (task.agentSummary) lines.push(`Your last update: ${task.agentSummary}`);
  if (task.check && !task.check.ok) {
    lines.push(`Last page check: still missing ${task.check.missing.join(", ") || "nothing"}${task.check.extra.length ? `; changed where it shouldn't: ${task.check.extra.join(", ")}` : ""}`);
  }
  if (snippet) lines.push("", "Source around the element:", "```", snippet, "```");
  return lines.join("\n");
}

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

export function createMcpServer(hub: AgentHub, version = "0.1.0", inspect?: () => DesignSystem | Promise<DesignSystem>): McpServer {
  const server = new McpServer({ name: "point-edit", version }, { instructions: INSTRUCTIONS + (inspect ? " Inspect get_design_system and find_reusable_components before editing. Prefer approved tokens, elements and project components. Validate only the requested scope." : "") });

  if (inspect) {
    const tools = {
      get_design_system: "List discovered design tokens, values and approval status.",
      find_reusable_components: "Find project components, required props, export names and usage counts.",
    };
    for (const [name, description] of Object.entries(tools)) {
      server.registerTool(name, {
        description,
        inputSchema: { query: z.string().max(100).optional(), offset: z.number().int().nonnegative().optional() },
        annotations: { readOnlyHint: true },
      }, async ({ query, offset = 0 }) => {
        const system = await inspect();
        const rows = name === "get_design_system" ? system.styles.map(({ kind, name, value, count, approved }) =>
            ({ kind, name, value, count, approved: !!approved && !approved.changed }))
          : system.components.map(({ name, file, line, required, exported, count, approved }) =>
            ({ name, file, line, required, exported, count, approved: !!approved && !approved.changed }));
        const hits = query ? rows.filter(row => JSON.stringify(row).toLowerCase().includes(query.toLowerCase())) : rows;
        return text(JSON.stringify({ total: hits.length, offset, items: hits.slice(offset, offset + 50) }));
      });
    }
  }

  server.registerTool(
    "list_changes",
    {
      title: "List UI changes",
      description:
        "UI changes the user previewed in their running app and sent to you, with file:line, the exact classes or text to change, scope, and the source around the element. Call this first.",
      inputSchema: {
        include: z.enum(["open", "all"]).optional().describe('"open" (default): still to do or failed. "all": also verified and done.'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ include }) => {
      const tasks = hub.list(include ?? "open");
      if (tasks.length === 0) {
        return text(
          include === "all"
            ? "Nothing has been sent yet. The user sends changes from Point-and-Edit's Changes tab with Send to agent."
            : "No open changes. The user sends them from Point-and-Edit's Changes tab with Send to agent.",
        );
      }
      const page = hub.overlayConnected() ? "The page is open in Dev Mode, so complete_change can check your edits." : "The page isn't open in Dev Mode right now; complete_change will record your edit but can't check it until it is.";
      return text([`${tasks.length} change${tasks.length === 1 ? "" : "s"}. ${page}`, ...tasks.map((t) => describeTask(t, hub.snippet(t)))].join("\n\n"));
    },
  );

  server.registerTool(
    "complete_change",
    {
      title: "Mark a change done and check the page",
      description:
        "Call after editing the source for a change. Waits while the page hot-reloads, checks the element, and returns whether the change is on the page or what is still missing.",
      inputSchema: {
        id: z.string().describe("The change id from list_changes."),
        summary: z.string().max(500).describe("One line on what you changed, shown to the user."),
      },
    },
    async ({ id, summary }) => {
      const result = await hub.complete(id, summary);
      if ("error" in result) return { ...text(result.error), isError: true };
      const { task } = result;
      if (task.status === "verified") return text(`Verified: the page shows "${task.summary}" on ${task.target}.`);
      if (task.status === "done") return text("Recorded. This was a free-form request, so there's nothing to check automatically; the user will review it.");
      const check = task.check!;
      return {
        ...text(
          [
            `Not on the page yet for ${task.target}.`,
            check.missing.length ? `Missing: ${check.missing.join(", ")}.` : "",
            check.extra.length ? `Changed where it shouldn't have: ${check.extra.join(", ")}.` : "",
            "Fix the source and call complete_change again.",
          ]
            .filter(Boolean)
            .join(" "),
        ),
        isError: true,
      };
    },
  );

  return server;
}

/** A Node request handler for the MCP endpoint (POST only; this server keeps no sessions). */
export function createMcpHandler(hub: AgentHub, version?: string, inspect?: () => DesignSystem | Promise<DesignSystem>) {
  return async (req: IncomingMessage, res: ServerResponse, body: unknown) => {
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.setHeader("Allow", "POST");
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }));
      return;
    }
    const server = createMcpServer(hub, version, inspect);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  };
}
