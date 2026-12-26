import { afterEach, describe, expect, it, vi } from "vitest";
import { chat, resolveProvider } from "../src/handler";
import { providerHealth, retryDelay } from "../src/health";
import { applyRepair, draftSchema, localRepair } from "../src/compose/repair";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const response = (status = 200, retry?: string) => new Response(JSON.stringify(status === 200
  ? { choices: [{ message: { content: "{}" } }] }
  : { error: { message: "Unsupported response_format" } }),
  { status, headers: retry ? { "retry-after": retry } : {} });
const config = () => ({ apiKey: "private", model: "first", fallbacks: [{ model: "second" }] });

describe("provider health", () => {
  it("skips a cooling model across requests and probes it again when healthy", async () => {
    vi.useFakeTimers();
    const owner = config();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(response(503, "30"))
      .mockImplementation(async () => response());
    vi.stubGlobal("fetch", fetch);
    const send = () => chat(resolveProvider(owner)!, [], false);
    await send();
    await send();
    expect(providerHealth(owner)[0]).toMatchObject({ cooldownMs: 30000, failures: 1 });
    expect(providerHealth(config())).toEqual([]);
    expect(JSON.stringify(providerHealth(owner))).not.toContain("private");
    vi.advanceTimersByTime(30001);
    await send();
    expect(providerHealth(owner)[0]).toMatchObject({ consecutiveFailures: 0, successes: 1 });
    expect(fetch.mock.calls.map(c => JSON.parse(String(c[1]?.body)).model)).toEqual(["first","second","second","first"]);
  });

  it("honors Retry-After and bounds long waits", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    expect(retryDelay("Thu, 01 Jan 2026 00:00:03 GMT")).toBe(3000);
    const fetch = vi.fn().mockResolvedValueOnce(response(429,"3")).mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response(503,"120"));
    vi.stubGlobal("fetch", fetch);
    const owner = {apiKey:"key"};
    const send = () => chat(resolveProvider(owner)!, [], false);
    const pending = send();
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).ok).toBe(true);
    expect((await send()).ok).toBe(false);
    expect((await send()).ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("remembers schema incompatibility for the same configuration", async () => {
    const owner = config();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(response(400))
      .mockImplementation(async () => response());
    vi.stubGlobal("fetch",fetch);
    await chat(resolveProvider(owner)!, [], draftSchema);
    await chat(resolveProvider(owner)!, [], draftSchema);
    const formats = fetch.mock.calls.map(c => JSON.parse(String(c[1]?.body)).response_format);
    expect(formats[0].json_schema).toMatchObject({ strict:true, name:"component" });
    expect(formats.map(f=>f.type)).toEqual(["json_schema","json_object","json_object"]);
  });
});

describe("local repair bounds", () => {
  const code = Array.from({ length: 80 }, (_,n) => "const value" + n + " = 0;").join("\n");
  const candidate = { name: "List", code, summary: "list" };
  it("requires a single exact match in the supplied window", () => {
    const repair = localRepair(candidate, "Types: mismatch (line 31)", "list")!;
    expect(repair.excerpt).not.toContain("value60");
    const apply = (before: string, after = "valueFixed") => applyRepair(repair, JSON.stringify({before,after}));
    expect(apply("value30")?.code).toBe(code.replace("value30","valueFixed"));
    expect(apply("value60")).toBeUndefined();
    expect(apply("const")).toBeUndefined();
    expect(apply("value30", "value30")).toBeUndefined();
    expect(apply("value30", "x".repeat(3300))).toBeUndefined();
    expect(applyRepair(repair, "not JSON")).toBeUndefined();
  });
  it("keeps broad and unlocated issues on the full rewrite path", () => {
    for (const problem of ["Safety: network (line 31)", "Types (line 1) (line 70)", "Layout", "Types (line 900)"])
      expect(localRepair(candidate, problem, "list")).toBeUndefined();
  });
});

describe("control patterns", () => {
  it("includes a relevant native control for a localized label fix", () => {
    const code = "/* outside */\n".repeat(40) + "<input type=\"checkbox\" />\n";
    const repair = localRepair({ name: "List", code, summary: "list" }, "Accessibility: without a label (line 41)", "list");
    expect(repair?.messages.at(-1)?.content).toContain('<label><input type="checkbox"');
  });
});

it("retains a retry after a slow provider response", async () => {
  vi.useFakeTimers();
  const api = vi.fn().mockImplementationOnce(async () => {
    await new Promise(r => setTimeout(r, 16000));
    return response(503);
  }).mockResolvedValueOnce(response());
  vi.stubGlobal("fetch", api);
  const pending = chat(resolveProvider({ apiKey: "fixture" })!, [], false);
  await vi.runAllTimersAsync();
  expect((await pending).ok).toBe(true);
  expect(api).toHaveBeenCalledTimes(2);
});
