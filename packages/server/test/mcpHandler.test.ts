import { expect, it, vi } from "vitest";

// What Node says when another version of zod is in the way.
vi.mock("../src/mcp.js", () => {
  throw new Error(`Package subpath './v3' is not defined by "exports" in zod/package.json`);
});

it("loads with the project's dev server even when the MCP SDK can't, and says why when an agent asks", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { createMcpHandler } = await import("../src/index");
  const handler = createMcpHandler({} as never);
  const res = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() };
  await handler({ method: "POST" } as never, res as never, {});
  expect(res.statusCode).toBe(500);
  expect(JSON.parse(res.end.mock.calls[0][0]).error.message).toMatch(/agent connection can't load.*zod/);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});
