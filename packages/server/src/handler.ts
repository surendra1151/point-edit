import { PATCH_JSON_SCHEMA, parsePatch, type AiResponse, type ElementContext } from "@point-edit/core";
import { SYSTEM_PROMPT, userMessage } from "./prompt.js";
import { DEMO_PROMPTS, demoPatch } from "./demo.js";

export type ProviderConfig = {
  /** Provider API key. Never sent to the browser. */
  apiKey?: string;
  /** Any OpenAI-compatible chat completions base URL. Default: Groq. */
  baseUrl?: string;
  /** Default: openai/gpt-oss-120b on Groq (supports strict structured outputs). */
  model?: string;
  timeoutMs?: number;
  /** Without an API key, answer a few common requests with built-in patches. Default true. */
  demo?: boolean;
};

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const DEFAULT_MODEL = "openai/gpt-oss-120b";

const MAX_REQUEST_CHARS = 500;

type ChatResponse = { choices?: { message?: { content?: string | null } }[]; error?: { message?: string } };

function validateContext(context: unknown): string | null {
  if (!context || typeof context !== "object") return "Missing element context.";
  const c = context as Partial<ElementContext>;
  if (typeof c.request !== "string" || !c.request.trim()) return "The request is empty.";
  if (c.request.length > MAX_REQUEST_CHARS) return `Keep requests under ${MAX_REQUEST_CHARS} characters.`;
  if (typeof c.tag !== "string" || !Array.isArray(c.classes)) return "Malformed element context.";
  return null;
}

export type ResolvedProvider = Required<Pick<ProviderConfig, "apiKey" | "baseUrl" | "model" | "timeoutMs">> & { temperature?: number };
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** Provider settings with defaults filled in, or null without an API key. */
export function resolveProvider(config: ProviderConfig, timeoutMs = 20000): ResolvedProvider | null {
  if (!config.apiKey) return null;
  return {
    apiKey: config.apiKey,
    baseUrl: (config.baseUrl ?? GROQ_BASE_URL).replace(/\/$/, ""),
    model: config.model ?? DEFAULT_MODEL,
    timeoutMs: config.timeoutMs ?? timeoutMs,
  };
}

type ChatResult = { ok: true; content: string } | { ok: false; status: number; error: string };

/** Answers worth asking again: the provider was down or busy for a moment, or the network dropped. */
const PASSING = new Set([500, 502, 503, 504, 529]);

/**
 * One chat completion. `structured` asks for the patch schema; otherwise any JSON object.
 * A provider that's down or busy for a moment is asked twice more, a little later each time.
 */
export async function chat(
  config: ResolvedProvider,
  messages: ChatMessage[],
  structured: boolean,
  maxTokens = 2000,
  waits: number[] = [800, 2000],
): Promise<ChatResult> {
  let result = await chatOnce(config, messages, structured, maxTokens);
  for (const wait of waits) {
    if (result.ok || !result.retry) break;
    await new Promise((r) => setTimeout(r, wait));
    result = await chatOnce(config, messages, structured, maxTokens);
  }
  if (result.ok) return result;
  const { retry, ...failed } = result;
  if (retry && waits.length) failed.error = `${failed.error} It failed ${waits.length + 1} times in a row, so the provider is probably down. Try again shortly.`;
  return failed;
}

async function chatOnce(
  config: ResolvedProvider,
  messages: ChatMessage[],
  structured: boolean,
  maxTokens = 2000,
): Promise<{ ok: true; content: string } | { ok: false; status: number; error: string; retry?: boolean }> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: config.temperature ?? 0.3,
    max_completion_tokens: maxTokens,
    response_format: structured
      ? { type: "json_schema", json_schema: { name: "patch", strict: true, schema: PATCH_JSON_SCHEMA } }
      : { type: "json_object" },
  };
  // Reasoning models spend tokens thinking; a light touch is enough for style edits.
  if (config.model.startsWith("openai/gpt-oss")) body.reasoning_effort = "low";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as ChatResponse;
    if (!res.ok) {
      const detail = json.error?.message ?? res.statusText;
      if (res.status === 401) return { ok: false, status: 401, error: "The provider rejected the API key." };
      if (res.status === 429) return { ok: false, status: 429, error: "Rate limit reached. Try again in a minute." };
      if (PASSING.has(res.status))
        return { ok: false, status: res.status, error: `The AI provider is unavailable (${res.status}: ${detail}).`, retry: true };
      return { ok: false, status: res.status, error: `Provider error (${res.status}): ${detail}` };
    }
    const content = json.choices?.[0]?.message?.content;
    if (!content) return { ok: false, status: 502, error: "The model returned an empty answer." };
    return { ok: true, content };
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    if (aborted) return { ok: false, status: 504, error: "The model took too long to answer." };
    return { ok: false, status: 504, error: `Couldn't reach the AI provider (${String(err)}).`, retry: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Turn an element and a request into a validated patch. Runs on a server
 * (dev middleware, serverless function), never in the browser. The same
 * question gets the same answer as far as the model allows; `again` asks for
 * another one.
 */
export async function suggestPatch(context: ElementContext, config: ProviderConfig, again = false): Promise<AiResponse> {
  const invalid = validateContext(context);
  if (invalid) return { ok: false, error: invalid };
  if (!config.apiKey) {
    // Demo answers let the flow be tried without a key; anything else explains how to add one.
    const demo = config.demo === false ? null : demoPatch(context);
    if (demo) return { ok: true, ...demo };
    const tryThese =
      config.demo === false ? "" : ` Until then, try a demo request: ${DEMO_PROMPTS.map((p) => `"${p}"`).join(", ")}.`;
    return { ok: false, error: `No API key. Add GROQ_API_KEY to your .env.local and restart the dev server.${tryThese}` };
  }
  const resolved = { ...resolveProvider(config)!, temperature: again ? 0.7 : 0 };
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userMessage(context) },
  ];

  let answer = await chat(resolved, messages, true);
  // Models without strict structured outputs reject json_schema; fall back to plain JSON mode.
  if (!answer.ok && answer.status === 400 && /response_format|json_schema|strict/i.test(answer.error)) {
    answer = await chat(resolved, messages, false);
  }
  if (!answer.ok) return { ok: false, error: answer.error };

  let parsed = parsePatch(answer.content);
  if (!parsed.ok) {
    // One repair attempt: show the model its own output and the validation error.
    const retry = await chat(
      resolved,
      [
        ...messages,
        { role: "assistant", content: answer.content },
        { role: "user", content: `${parsed.error} Return a corrected JSON patch only.` },
      ],
      false,
    );
    if (!retry.ok) return { ok: false, error: retry.error };
    parsed = parsePatch(retry.content);
    if (!parsed.ok) return { ok: false, error: `I couldn't make a safe change for that; try rephrasing. (${parsed.error})` };
  }
  return { ok: true, patch: parsed.patch, model: resolved.model };
}

const MAX_BODY_BYTES = 64 * 1024;

/**
 * A fetch-style handler for serverless platforms (Vercel, Netlify Functions,
 * Cloudflare Workers, Deno, Bun): `export default createPointEditHandler({ apiKey })`.
 * Add your own auth and rate limiting in front of it before exposing it publicly.
 */
export function createPointEditHandler(config: ProviderConfig): (req: Request) => Promise<Response> {
  return async (req) => {
    const json = (status: number, body: AiResponse) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (req.method !== "POST") return json(405, { ok: false, error: "Use POST." });
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return json(413, { ok: false, error: "Request too large." });
    let body: { context?: ElementContext };
    try {
      body = JSON.parse(text);
    } catch {
      return json(400, { ok: false, error: "Body must be JSON." });
    }
    const result = await suggestPatch(body.context as ElementContext, config);
    return json(result.ok ? 200 : 422, result);
  };
}
