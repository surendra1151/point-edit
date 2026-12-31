import type { ChatMessage, ResolvedProvider, ResponseSchema } from "./handler.js";

type Wire = {
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  error?: { message?: string; code?: string; type?: string };
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  content?: { type: string; text?: string }[];
  stop_reason?: string;
};

export function adaptRequest(
  config: ResolvedProvider,
  messages: ChatMessage[],
  schema: ResponseSchema | undefined,
  limit: number,
) {
  const { baseUrl, apiKey, model, health } = config;
  const native = baseUrl === "https://api.anthropic.com/v1";
  const body: Record<string, unknown> = { model, messages };
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const effort = health?.noReasoningOff ? undefined : config.reasoning;
  if (native) {
    headers["anthropic-version"] = "2023-06-01";
    headers["x-api-key"] = apiKey;
    body.system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n");
    body.messages = messages.filter((m) => m.role !== "system");
    const output: Record<string, unknown> = {};
    if (schema) output.format = { type: "json_schema", schema: schema.schema };
    if (!health?.noReasoningOff) {
      body.thinking = { type: !effort || effort === "off" ? "disabled" : "adaptive" };
      if (effort && effort !== "off") output.effort = effort;
    }
    if (Object.keys(output).length) body.output_config = output;
  } else {
    headers.Authorization = "Bearer " + apiKey;
    body.response_format = schema
      ? { type: "json_schema", json_schema: { strict: true, ...schema } }
      : { type: "json_object" };
    const legacy = model.startsWith("openai/gpt-oss");
    const local = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/.test(baseUrl);
    const level = effort ?? (legacy ? (limit > 2000 ? "medium" : "low") : undefined);
    if (!health?.noReasoningOff && (level || local)) body.reasoning_effort = level && level !== "off" ? level : "none";
    if (!health?.noTemperature && (legacy || !level || level === "off")) body.temperature = config.temperature ?? 0.3;
  }
  // Leave room for the prompt, schema and framing when a deployment advertises a context limit.
  const reserve = config.contextWindow ? Math.ceil(Buffer.byteLength(JSON.stringify(body)) / 3) + 128 : 0;
  const max = Math.min(limit, (config.contextWindow ?? Infinity) - reserve);
  body[native ? "max_tokens" : "max_completion_tokens"] = max;
  return { url: baseUrl + (native ? "/messages" : "/chat/completions"), headers, body, max, native };
}

export function normalizeResponse(data: Wire | null, native: boolean) {
  const choice = data?.choices?.[0];
  const usage = data?.usage;
  const stop = native ? data?.stop_reason : choice?.finish_reason;
  return {
    error: data?.error,
    content: native
      ? Array.isArray(data?.content)
        ? data.content
            .filter((b) => b?.type === "text")
            .map((b) => b.text)
            .join("")
        : ""
      : choice?.message?.content,
    truncated: stop === "length" || stop === "max_tokens" || stop === "model_context_window_exceeded",
    input: native ? usage?.input_tokens : usage?.prompt_tokens,
    output: native ? usage?.output_tokens : usage?.completion_tokens,
    reasoning: usage?.completion_tokens_details?.reasoning_tokens,
  };
}
