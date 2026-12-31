import { afterEach, describe, expect, it, vi } from "vitest";
import type { ElementContext } from "@point-edit/core";
import { DEFAULT_MODEL, createPointEditHandler, suggestPatch } from "../src/index";

const context = {
  request: "make it pop",
  scope: "instance",
  instanceCount: 1,
  tag: "div",
  component: "ProjectCard",
  file: "src/ProjectCard.tsx",
  line: 12,
  chain: ["App", "ProjectCard"],
  classes: ["p-4", "shadow-sm"],
  text: "Atlas",
  styles: {},
  size: "320 × 180",
  contrast: null,
  parentClasses: [],
  tailwind: true,
} as unknown as ElementContext;

const patch = { summary: "Bigger shadow", note: "", ops: [{ op: "addClass", classes: ["shadow-xl"] }] };

const reply = (content: unknown, status = 200) =>
  new Response(JSON.stringify(status === 200 ? { choices: [{ message: { content } }] } : { error: { message: content } }), {
    status,
  });

function mockFetch(...responses: Response[]) {
  const fn = vi.fn<typeof fetch>();
  for (const r of responses) fn.mockResolvedValueOnce(r);
  vi.stubGlobal("fetch", fn);
  return fn;
}

const bodyOf = (fn: ReturnType<typeof mockFetch>, call = 0) => JSON.parse(fn.mock.calls[call][1]!.body as string);

afterEach(() => vi.unstubAllGlobals());

describe("suggestPatch", () => {
  it("asks for strict structured output and returns the validated patch", async () => {
    const fetch = mockFetch(reply(JSON.stringify(patch)));
    const result = await suggestPatch(context, { apiKey: "test-key" });
    expect(result).toEqual({ ok: true, patch, model: DEFAULT_MODEL });

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    const body = bodyOf(fetch);
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.reasoning_effort).toBe("low");
    expect(body.messages[1].content).toContain("make it pop");
  });

  it("explains a missing key without calling the provider", async () => {
    const fetch = mockFetch();
    const result = await suggestPatch(context, { demo: false });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("POINT_EDIT_API_KEY") });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses empty and over-long requests", async () => {
    mockFetch();
    expect(await suggestPatch({ ...context, request: "  " }, { apiKey: "k" })).toMatchObject({ ok: false });
    expect(await suggestPatch({ ...context, request: "x".repeat(501) }, { apiKey: "k" })).toMatchObject({ ok: false });
  });

  it("falls back to JSON mode when the model rejects json_schema", async () => {
    const fetch = mockFetch(reply("response_format json_schema is not supported", 400), reply(JSON.stringify(patch)));
    const result = await suggestPatch(context, { apiKey: "k", model: "some/other-model", baseUrl: "https://llm.test/v1/" });
    expect(result.ok).toBe(true);
    expect(fetch.mock.calls[0][0]).toBe("https://llm.test/v1/chat/completions");
    expect(bodyOf(fetch, 1).response_format).toEqual({ type: "json_object" });
    expect(bodyOf(fetch, 0).reasoning_effort).toBeUndefined();
  });

  it("repairs an invalid patch once, showing the model its error", async () => {
    const bad = { ...patch, ops: [{ op: "setStyle", property: "position", value: "fixed" }] };
    const fetch = mockFetch(reply(JSON.stringify(bad)), reply(JSON.stringify(patch)));
    const result = await suggestPatch(context, { apiKey: "k" });
    expect(result.ok).toBe(true);
    const repair = bodyOf(fetch, 1).messages;
    expect(bodyOf(fetch, 1).response_format.type).toBe("json_schema");
    expect(repair.at(-2).role).toBe("assistant");
    expect(repair.at(-1).content).toContain("Invalid patch");
  });

  it("gives up after one failed repair", async () => {
    mockFetch(reply("not json"), reply("still not json"));
    const result = await suggestPatch(context, { apiKey: "k" });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("rephrasing") });
  });

  it.each([
    [401, "rejected the API key"],
    [429, "Rate limit"],
    [400, "Provider error (400)"],
  ])("turns HTTP %i into a readable error", async (status, text) => {
    mockFetch(reply("boom", status));
    const result = await suggestPatch(context, { apiKey: "k" });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining(text) });
  });

  it("asks again when the provider is down for a moment, and says so when it stays down", async () => {
    vi.useFakeTimers();
    try {
      let fetch = mockFetch(reply("Service Unavailable", 503), reply("busy", 502), reply(JSON.stringify(patch)));
      let pending = suggestPatch(context, { apiKey: "k" });
      await vi.runAllTimersAsync();
      expect(await pending).toMatchObject({ ok: true });
      expect(fetch).toHaveBeenCalledTimes(3);

      fetch = mockFetch(reply("Service Unavailable", 503), reply("Service Unavailable", 503), reply("Service Unavailable", 503));
      pending = suggestPatch(context, { apiKey: "k" });
      await vi.runAllTimersAsync();
      expect(await pending).toMatchObject({
        ok: false,
        error: "The AI provider is unavailable (503: Service Unavailable). It failed 3 times in a row, so the provider is probably down. Try again shortly.",
      });
      expect(fetch).toHaveBeenCalledTimes(3);

      // A bad request isn't asked again.
      fetch = mockFetch(reply("bad", 400));
      expect(await suggestPatch(context, { apiKey: "k" })).toMatchObject({ ok: false });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("times out slow providers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        });
      }),
    );
    const result = await suggestPatch(context, { apiKey: "k", timeoutMs: 20 });
    expect(result).toEqual({ ok: false, error: "The model took too long to answer." });
  });
});

describe("createPointEditHandler", () => {
  const handler = createPointEditHandler({ apiKey: "k" });
  const post = (body: string) => handler(new Request("https://app.test/api", { method: "POST", body }));

  it("serves a patch for a POST", async () => {
    mockFetch(reply(JSON.stringify(patch)));
    const res = await post(JSON.stringify({ context }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, patch });
  });

  it("rejects other methods, bad JSON and huge bodies", async () => {
    expect((await handler(new Request("https://app.test/api"))).status).toBe(405);
    expect((await post("{nope")).status).toBe(400);
    expect((await post("x".repeat(70 * 1024))).status).toBe(413);
  });

  it("returns 422 when no patch can be made", async () => {
    mockFetch();
    const res = await post(JSON.stringify({ context: { ...context, request: "" } }));
    expect(res.status).toBe(422);
  });
});

describe("bounded model retries", () => {
  it("moves through three models on rate limit and invalid output with isolated credentials", async () => {
    const api = mockFetch(reply("busy", 429), reply("bad patch"), reply(JSON.stringify(patch)));
    const result = await suggestPatch(context, {
      apiKey: "primary", model: "one", reasoning: "off",
      fallbacks: [{ model: "two", reasoning: "medium" }, { model: "three", baseUrl: "https://third.test/v1", apiKey: "other" }],
    });
    expect(result).toMatchObject({ ok: true, model: "three" });
    expect(api.mock.calls.map((_, i) => bodyOf(api, i).model)).toEqual(["one", "two", "three"]);
    expect(bodyOf(api, 1).reasoning_effort).toBe("medium");
    expect(bodyOf(api, 2).reasoning_effort).toBeUndefined();
    expect(api.mock.calls[2][0]).toBe("https://third.test/v1/chat/completions");
    expect(api.mock.calls[2][1]?.headers).toMatchObject({ Authorization: "Bearer other" });
    expect(api.mock.calls[2][1]?.body).not.toContain("primary");
  });

  it.each([
    [402, { error: { message: "Your prepayment credits are depleted." } }],
    [429, { error: { code: "insufficient_quota", message: "You exceeded your current quota." } }],
  ])("goes on to the next model when the credits ran out (%i)", async (status, body) => {
    const empty = () => new Response(JSON.stringify(body), { status });
    const config = { apiKey: "key", model: "first", fallbacks: [{ model: "second" }] };
    const api = mockFetch(empty(), reply(JSON.stringify(patch)), reply(JSON.stringify(patch)));
    expect(await suggestPatch(context, config)).toMatchObject({ ok: true });
    // And isn't asked again right after.
    expect(await suggestPatch(context, config)).toMatchObject({ ok: true });
    expect(api.mock.calls.map((_, i) => bodyOf(api, i).model)).toEqual(["first", "second", "second"]);
    // The only model: said at once, without trying again.
    const alone = mockFetch(empty());
    expect(await suggestPatch(context, { apiKey: "key", model: "first" })).toMatchObject({ ok: false, error: expect.stringContaining("no credits left") });
    expect(alone).toHaveBeenCalledTimes(1);
  });

  it("stops on authentication failures and does not expose the response body", async () => {
    const api = mockFetch(reply("private diagnostic", 401));
    const r = await suggestPatch(context, { apiKey: "key", fallbacks: [{ model: "fallback" }] });
    expect(r).toMatchObject({ ok: false });
    expect(JSON.stringify(r)).not.toContain("private diagnostic");
    expect(api).toHaveBeenCalledTimes(1);
  });
});
