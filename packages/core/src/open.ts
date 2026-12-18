/** Opening a source file in the editor the person picked, from the dev server. */
export const DEV_OPEN_ENDPOINT = "/__point-edit/open";

export type OpenRequest = { editor: "vscode" | "cursor" | "windsurf"; file: string; line: number; column: number };
/** `link`: the dev server can't open it, but the editor's own link in the browser might. */
export type OpenResponse = { ok: true } | { ok: false; error: string; link?: boolean };
