import { DEV_OPEN_ENDPOINT, type OpenRequest, type OpenResponse } from "@point-edit/core";
import { readSaved, save } from "./storage";
import { runtimeConfig } from "../config";
import type { SourceLocation } from "./componentInfo";

/**
 * "Open in editor" (local dev) and "View on GitHub" (deployed site).
 *
 * - `vite` (Auto): the dev server opens the editor that's running, else one that's
 *   installed. LAUNCH_EDITOR and editors only Vite knows go to its /__open-in-editor,
 *   which answers the same whether or not anything opened.
 * - VS Code-based editors: the dev server runs the editor's own command, so the
 *   browser doesn't ask first. Their URL scheme is the fallback.
 * - `custom` covers others with a URL scheme
 *   with a template such as `zed://file/{path}:{line}:{column}`.
 */
export type EditorChoice = "vite" | "vscode" | "cursor" | "antigravity" | "custom";

export const EDITOR_OPTIONS: { value: EditorChoice; label: string }[] = [
  { value: "vite", label: "Auto" },
  { value: "vscode", label: "VS Code" },
  { value: "cursor", label: "Cursor" },
  { value: "antigravity", label: "Antigravity" },
  { value: "custom", label: "Custom URL…" },
];

const SCHEMES: Record<Exclude<EditorChoice, "vite" | "custom">, string> = {
  vscode: "vscode://file/{path}:{line}:{column}",
  cursor: "cursor://file/{path}:{line}:{column}",
  antigravity: "antigravity-ide://file/{path}:{line}:{column}",
};

const EDITOR_KEY = "pe:editor";
const TEMPLATE_KEY = "pe:editor-template";

/** True on a Vite dev server with the plugin installed (it injects the project root). */
export const canOpenLocally = () => runtimeConfig().root !== "";

export function getEditorChoice(): EditorChoice {
  const saved = readSaved(EDITOR_KEY) as EditorChoice | null;
  return saved && EDITOR_OPTIONS.some((o) => o.value === saved) ? saved : "vite";
}

export function setEditorChoice(choice: EditorChoice) {
  save(EDITOR_KEY, choice);
}

export function getCustomTemplate(): string {
  return readSaved(TEMPLATE_KEY) ?? "";
}

export function setCustomTemplate(template: string) {
  save(TEMPLATE_KEY, template);
}

/** GitHub link for a location, or null when no repoUrl is configured. */
export function githubUrl(loc: SourceLocation): string | null {
  const { repoUrl, branch } = runtimeConfig();
  if (!repoUrl) return null;
  return `${repoUrl.replace(/\/$/, "")}/blob/${branch}/${loc.file}#L${loc.line}`;
}

function fillTemplate(template: string, loc: SourceLocation): string {
  return template
    .replace(/\{path\}/g, `${runtimeConfig().root}/${loc.file}`)
    .replace(/\{line\}/g, String(loc.line))
    .replace(/\{column\}/g, String(loc.column));
}

/** Opens the source location. Returns an error message when it could not. */
export async function openInEditor(loc: SourceLocation): Promise<string | null> {
  if (!canOpenLocally()) {
    const url = githubUrl(loc);
    if (!url) return "No repository configured. Pass repoUrl to the Vite plugin or <PointEdit>.";
    window.open(url, "_blank", "noopener");
    return null;
  }

  const choice = getEditorChoice();
  if (choice !== "custom") {
    const body: OpenRequest = { editor: choice === "vite" ? "auto" : choice, file: loc.file, line: loc.line, column: loc.column };
    const result = await fetch(DEV_OPEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then((res) => res.json() as Promise<OpenResponse>)
      .catch(() => null);
    if (result?.ok) return null;
    if (result?.vite) {
      // The whole path: Vite looks from the folder it was started in, which may not be the project.
      const file = encodeURIComponent(`${runtimeConfig().root}/${loc.file}:${loc.line}:${loc.column}`);
      const res = await fetch(`/__open-in-editor?file=${file}`).catch(() => null);
      return res?.ok ? null : "Vite couldn't open an editor. Pick yours, or set LAUNCH_EDITOR.";
    }
    if (choice === "vite") return result?.error ?? "Couldn't reach the dev server.";
    if (result && !result.link) return result.error;
  }

  const template = choice === "custom" ? getCustomTemplate() : SCHEMES[choice];
  if (!template.includes("{path}")) return "Set a custom URL template containing {path}.";
  window.location.assign(fillTemplate(template, loc));
  return null;
}
