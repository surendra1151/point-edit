import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { OpenRequest, OpenResponse } from "@point-edit/core";
import { isInProject } from "./apply.js";

/**
 * Opens a file at a line in the editor the person picked, with the editor's own command.
 * A browser link (cursor://…) would do it too, but the browser asks first and shows whatever
 * name the app gives itself, and it does nothing at all when the editor isn't installed.
 */
const EDITORS: Record<OpenRequest["editor"], { label: string; app: string; bin: string }> = {
  vscode: { label: "VS Code", app: "Visual Studio Code", bin: "code" },
  cursor: { label: "Cursor", app: "Cursor", bin: "cursor" },
  windsurf: { label: "Windsurf", app: "Windsurf", bin: "windsurf" },
};

type Env = { platform: NodeJS.Platform; home: string; path: string; runnable: (file: string) => boolean };
const here = (): Env => ({
  platform: process.platform,
  home: os.homedir(),
  path: process.env.PATH ?? "",
  runnable: (file) => {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
});

/** The editor's command. The app's own copy comes first: another editor can own the name on the PATH. */
export function editorCommand(editor: OpenRequest["editor"], env: Env = here()): string | null {
  const { app, bin } = EDITORS[editor];
  // Windows commands are .cmd files that need a shell; the browser link is used there instead.
  if (env.platform === "win32") return null;
  const apps =
    env.platform === "darwin"
      ? ["/Applications", path.join(env.home, "Applications")].map((dir) => `${dir}/${app}.app/Contents/Resources/app/bin/${bin}`)
      : [];
  const onPath = env.path.split(":").filter((dir) => path.isAbsolute(dir)).map((dir) => path.join(dir, bin));
  return [...apps, ...onPath].find(env.runnable) ?? null;
}

const run = (command: string, args: string[]) =>
  new Promise<boolean>((resolve) => {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    // The command hands over to the app and ends; if it stays, the editor is open.
    const timer = setTimeout(() => resolve(true), 5000);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    child.on("error", () => done(false));
    child.on("exit", (code) => done(code === 0));
    child.unref();
  });

export async function openInEditor(
  root: string,
  request: OpenRequest,
  { env = here(), start = run }: { env?: Env; start?: typeof run } = {},
): Promise<OpenResponse> {
  const editor = Object.hasOwn(EDITORS, String(request?.editor)) ? EDITORS[request.editor] : null;
  if (!editor) return { ok: false, error: "Pick an editor first." };
  const file = path.resolve(root, String(request.file));
  if (!isInProject(root, file)) return { ok: false, error: "That file isn't in this project." };
  if (!fs.existsSync(file)) return { ok: false, error: `${request.file} doesn't exist any more.` };

  const command = editorCommand(request.editor, env);
  if (!command)
    return env.platform === "darwin"
      ? { ok: false, error: `${editor.label} isn't installed on this computer. Pick another editor.` }
      : // The editor may be where the browser is (Windows, WSL, a container), so its link can still work.
        { ok: false, error: `Couldn't find the ${editor.bin} command.`, link: true };
  const at = (n: unknown) => (Number.isInteger(n) && (n as number) > 0 ? (n as number) : 1);
  return (await start(command, ["-g", `${file}:${at(request.line)}:${at(request.column)}`]))
    ? { ok: true }
    : { ok: false, error: `${editor.label} didn't open.`, link: true };
}
