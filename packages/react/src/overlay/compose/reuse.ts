import type { Draft } from "@point-edit/core";
import { kindLabel } from "./elements";

/** How often each element's draft was added, in this browser; ASKED once it was offered to make it reusable. */
export const ASKED = -1;
export const readUsed = (): Record<string, number> => {
  try {
    return (JSON.parse(localStorage.getItem("pe:used") ?? "{}") as Record<string, number>) ?? {};
  } catch {
    return {};
  }
};
export const writeUsed = (used: Record<string, number>) => {
  try {
    localStorage.setItem("pe:used", JSON.stringify(used));
  } catch {
    // Not kept: it isn't offered then.
  }
};
/** A name for a reusable one: its words and what it is, such as GetADemoButton. */
export const nameFor = (draft: Pick<Draft, "element" | "code">) => {
  const kind = draft.element && draft.element !== "part" && draft.element !== "text" ? kindLabel(draft.element) : "";
  const words = /<[^>]*[^=]>\s*([\p{L}\d][^<{]*)/u.exec(draft.code)?.[1] ?? "";
  const said = words.replace(/[^\w ]+/g, " ").trim().split(/\s+/).filter((w) => w && !/^new$/i.test(w)).slice(0, 3);
  if (said.at(-1)?.toLowerCase() === kind.toLowerCase()) said.pop();
  const name = [...said, kind].map((w) => w && w[0].toUpperCase() + w.slice(1).replace(/ /g, "")).join("");
  return /^[A-Z]\w+$/.test(name) && name !== kind ? name : "";
};
