import { describe, expect, it } from "vitest";
import { providerSettings } from "../src/provider";

const env = {
  POINT_EDIT_API_KEY: "key", GROQ_API_KEY: "legacy", POINT_EDIT_MODEL: "a",
  POINT_EDIT_MODEL_2: "b", POINT_EDIT_MODEL_3: "c", POINT_EDIT_MODEL_4: "",
  POINT_EDIT_BASE_URL: "https://example.test/v1", POINT_EDIT_BASE_URL_2: "", POINT_EDIT_BASE_URL_3: "",
  POINT_EDIT_API_KEY_2: "", POINT_EDIT_API_KEY_3: "",
};
describe("server-side model settings", () => {
  it("prefers neutral credentials and keeps fallback order", () => {
    expect(providerSettings({}, env)).toMatchObject({ apiKey: "key", model: "a", fallbacks: [{ model: "b" }, { model: "c" }] });
    expect(providerSettings({}, { ...env, POINT_EDIT_API_KEY: "" }).apiKey).toBe("legacy");
  });
  it("reads a separate reviewer, which never gets the main key for another endpoint", () => {
    expect(providerSettings({}, env).reviewer).toBeUndefined();
    expect(providerSettings({}, { ...env, POINT_EDIT_REVIEWER_MODEL: "judge" }).reviewer).toMatchObject({ model: "judge" });
    const other = { ...env, POINT_EDIT_REVIEWER_MODEL: "judge", POINT_EDIT_REVIEWER_BASE_URL: "https://judge.test/v1" };
    expect(() => providerSettings({}, other)).toThrow(/reviewer needs its own key/);
    expect(providerSettings({}, { ...other, POINT_EDIT_REVIEWER_API_KEY: "own" }).reviewer).toMatchObject({ apiKey: "own" });
  });
  it("rejects extra models, cross-endpoint key inheritance and invalid reasoning", () => {
    expect(() => providerSettings({}, { ...env, POINT_EDIT_MODEL_4: "d" })).toThrow(/three/);
    expect(() => providerSettings({}, { ...env, POINT_EDIT_BASE_URL_2: "https://another.test" })).toThrow(/own key/);
    expect(() => providerSettings({}, { ...env, POINT_EDIT_REASONING_2: "invalid" })).toThrow(/Reasoning/);
  });
});

it("does not forward a different credential to an implicit fallback endpoint",()=>{
  expect(()=>providerSettings({}, {...env, POINT_EDIT_API_KEY_3:"different"})).toThrow("POINT_EDIT_BASE_URL_3");
  expect(providerSettings({}, {...env,POINT_EDIT_API_KEY_3:"different",POINT_EDIT_BASE_URL_3:"https://third.test/v1"}).fallbacks?.[1].baseUrl).toBe("https://third.test/v1");
});

it("keeps context limits isolated across writers and reviewers", () => {
  const config=providerSettings({}, {...env, POINT_EDIT_CONTEXT_WINDOW:"8192",POINT_EDIT_CONTEXT_WINDOW_2:"4096",POINT_EDIT_REVIEWER_MODEL:"review"});
  expect(config.contextWindow).toBe(8192);
  expect(config.fallbacks?.[0].contextWindow).toBe(4096);
  expect(config.fallbacks?.[1].contextWindow).toBeUndefined();
  expect(config.reviewer?.contextWindow).toBeUndefined();
  expect(()=>providerSettings({}, {...env, POINT_EDIT_CONTEXT_WINDOW:"bad"})).toThrow(/context window/);
});
