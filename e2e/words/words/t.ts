import de from "./locales/de/basket.json";
import en from "./locales/en/basket.json";

// What a translation library does, in short.
const words: Record<string, string> = new URLSearchParams(location.search).get("lng") === "de" ? de : en;
export const t = (key: string, values: Record<string, unknown> = {}) =>
  (words[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]));
