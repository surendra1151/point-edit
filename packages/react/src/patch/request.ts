import type { AiResponse, ElementContext } from "@point-edit/core";
import { parsePatch } from "@point-edit/core";
import { runtimeConfig } from "../config";

/**
 * Sends the element context to the AI endpoint and validates the answer
 * again on this side: the page only ever applies a patch that passed the schema.
 */
export async function requestPatch(context: ElementContext, signal?: AbortSignal, again = false): Promise<AiResponse> {
  const endpoint = runtimeConfig().aiEndpoint;
  if (!endpoint) {
    return {
      ok: false,
      error: "AI isn't set up here. In dev, @point-edit/vite-plugin provides it; in production pass aiEndpoint.",
    };
  }
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context, ...(again && { again }) }),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return { ok: false, error: "Cancelled." };
    return { ok: false, error: "Couldn't reach the AI endpoint. Is the dev server running?" };
  }
  const body = (await res.json().catch(() => null)) as AiResponse | null;
  if (!body) return { ok: false, error: `The AI endpoint answered ${res.status} without JSON.` };
  if (!body.ok) return body;
  const checked = parsePatch(body.patch);
  return checked.ok ? { ok: true, patch: checked.patch, model: body.model } : { ok: false, error: checked.error };
}
