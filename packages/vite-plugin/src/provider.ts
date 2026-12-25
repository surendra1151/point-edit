import { resolveReviewer, type ModelOption, type ProviderConfig } from "@point-edit/server";

/** Read only server-side variables. Programmatic fallback lists replace the environment list. */
export function providerSettings(ai: ProviderConfig, env: Record<string, string | undefined>): ProviderConfig {
  const get = (name: string) => (env[name] ?? process.env[name])?.trim() || undefined;
  const reasoning = (suffix: string) => get("POINT_EDIT_REASONING" + suffix) as ModelOption["reasoning"];
  const windowSize = (name: string) => {
    const value = get(name);
    return value === undefined ? undefined : Number(value);
  };
  const apiKey = ai.apiKey ?? get("POINT_EDIT_API_KEY") ?? get("GROQ_API_KEY");
  const fallbacks = ai.fallbacks ?? ["_2", "_3"].flatMap(suffix => {
    const model = get("POINT_EDIT_MODEL" + suffix);
    const key = get("POINT_EDIT_API_KEY" + suffix);
    const baseUrl = get("POINT_EDIT_BASE_URL" + suffix);
    if (model && key && key !== apiKey && !baseUrl)
      throw new Error("Set POINT_EDIT_BASE_URL" + suffix + " explicitly for a separate API key.");
    return model ? [{ model, apiKey: key, baseUrl, contextWindow: windowSize("POINT_EDIT_CONTEXT_WINDOW" + suffix), reasoning: reasoning(suffix) }] : [];
  });
  const reviewer = get("POINT_EDIT_REVIEWER_MODEL");
  const config = {
    ...ai, apiKey, fallbacks,
    model: ai.model ?? get("POINT_EDIT_MODEL"),
    baseUrl: ai.baseUrl ?? get("POINT_EDIT_BASE_URL"),
    contextWindow: ai.contextWindow ?? windowSize("POINT_EDIT_CONTEXT_WINDOW"),
    reasoning: ai.reasoning ?? reasoning(""),
    reviewer: ai.reviewer ?? (reviewer ? {
      model: reviewer, apiKey: get("POINT_EDIT_REVIEWER_API_KEY"), baseUrl: get("POINT_EDIT_REVIEWER_BASE_URL"),
      contextWindow: windowSize("POINT_EDIT_REVIEWER_CONTEXT_WINDOW"),
      reasoning: get("POINT_EDIT_REVIEWER_REASONING") as ModelOption["reasoning"],
    } : undefined),
  };
  if (get("POINT_EDIT_MODEL_4") || fallbacks.length > 2) throw new Error("Configure at most three Point-and-Edit models.");
  resolveReviewer(config);
  return config;
}
