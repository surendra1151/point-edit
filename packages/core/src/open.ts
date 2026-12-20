/** Opening a source file in the editor the person picked, from the dev server. */
export const DEV_OPEN_ENDPOINT = "/__point-edit/open";

/** `auto`: the one that's running, else one that's installed. */
export type OpenRequest = { editor: "auto" | "vscode" | "cursor" | "antigravity"; file: string; line: number; column: number };
/**
 * `link`: the dev server can't open it, but the editor's own link in the browser might.
 * `vite`: it's for Vite's own endpoint, which knows more editors and reads LAUNCH_EDITOR.
 */
export type OpenResponse = { ok: true } | { ok: false; error: string; link?: boolean; vite?: boolean };
