import type { IncomingMessage, ServerResponse } from "node:http";

type Mcp = typeof import("./mcp.js");

/**
 * The MCP SDK loads with the first request that needs it, never with the dev
 * server. It brings packages of its own, and in a project that pins another
 * version of one of them (zod, say) loading it can fail. That may cost a
 * project its agent connection, but must never stop its dev server.
 */
export const createMcpServer = async (...args: Parameters<Mcp["createMcpServer"]>) =>
  (await import("./mcp.js")).createMcpServer(...args);

export function createMcpHandler(...args: Parameters<Mcp["createMcpHandler"]>): ReturnType<Mcp["createMcpHandler"]> {
  return async (req: IncomingMessage, res: ServerResponse, body: unknown) => {
    let mcp: Mcp;
    try {
      mcp = await import("./mcp.js");
    } catch (error) {
      const why = (error instanceof Error ? error.message : String(error)).split("\n")[0];
      const message = `Point-and-Edit's agent connection can't load in this project: ${why} Often another version of zod is the cause; zod 3.25 or later, or 4, works. Everything else in Dev Mode does too.`;
      console.warn(`[point-edit] ${message}`);
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message }, id: null }));
      return;
    }
    await mcp.createMcpHandler(...args)(req, res, body);
  };
}
