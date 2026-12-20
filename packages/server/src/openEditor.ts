import { execFile, spawn } from "node:child_process";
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
type Editor = Exclude<OpenRequest["editor"], "auto">;
const EDITORS: Record<Editor, { label: string; apps: { app: string; bin: string }[] }> = {
  vscode: { label: "VS Code", apps: [{ app: "Visual Studio Code", bin: "code" }] },
  cursor: { label: "Cursor", apps: [{ app: "Cursor", bin: "cursor" }] },
  // The editor was called just Antigravity before that became the name of its agent app, which has no command.
  antigravity: { label: "Antigravity", apps: [{ app: "Antigravity IDE", bin: "antigravity-ide" }, { app: "Antigravity", bin: "antigravity" }] },
};
/** Others that Vite's own endpoint can open when they're running. */
const VITE_KNOWS =
  /^(?:code - insiders|vscodium|codium|trae|zed|zed-editor|sublime_text|sublime text|atom|brackets|notepad\+\+|webstorm|phpstorm|pycharm|rubymine|goland|rider|clion|appcode|idea|intellij idea|emacs|vim|nvim|mvim|gvim|macvim)$/i;

type Env = { platform: NodeJS.Platform; home: string; path: string; runnable: (file: string) => boolean; running: () => Promise<string[]>; launchEditor?: string; fallbackEditor?: string };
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
  running: () => new Promise((resolve) => execFile("ps", ["-axo", "comm="], { maxBuffer: 1 << 24 }, (_, out) => resolve((out ?? "").split("\n").filter(Boolean)))),
  launchEditor: process.env.LAUNCH_EDITOR,
  fallbackEditor: process.env.VISUAL || process.env.EDITOR,
});

/** The editor's command. The app's own copy comes first: another editor can own the name on the PATH. */
export function editorCommand(editor: Editor, env: Pick<Env, "platform" | "home" | "path" | "runnable"> = here()): string | null {
  // Windows commands are .cmd files that need a shell; the browser link is used there instead.
  if (env.platform === "win32") return null;
  const { apps } = EDITORS[editor];
  const own =
    env.platform === "darwin"
      ? apps.flatMap(({ app, bin }) => ["/Applications", path.join(env.home, "Applications")].map((dir) => `${dir}/${app}.app/Contents/Resources/app/bin/${bin}`))
      : [];
  const dirs = env.path.split(":").filter((dir) => path.isAbsolute(dir));
  const onPath = apps.flatMap(({ bin }) => dirs.map((dir) => path.join(dir, bin)));
  return [...own, ...onPath].find(env.runnable) ?? null;
}

/** The editor to open when none was picked: one that's running, else one that's installed. */
async function autoEditor(env: Env): Promise<Editor | "vite" | null> {
  if (env.launchEditor || env.platform === "win32") return "vite";
  const processes = await env.running();
  const installed = (Object.keys(EDITORS) as Editor[]).filter((e) => editorCommand(e, env));
  const isRunning = (e: Editor) =>
    EDITORS[e].apps.some(({ app, bin }) => processes.some((p) => p.includes(`/${app}.app/Contents/MacOS/`) || path.basename(p) === bin));
  const running = installed.find(isRunning);
  if (running) return running;
  if (processes.some((p) => VITE_KNOWS.test(path.basename(p)))) return "vite";
  return installed[0] ?? (env.fallbackEditor ? "vite" : null);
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
  const asked = String(request?.editor);
  if (asked !== "auto" && !Object.hasOwn(EDITORS, asked)) return { ok: false, error: "Pick an editor first." };
  const file = path.resolve(root, String(request.file));
  if (!isInProject(root, file)) return { ok: false, error: "That file isn't in this project." };
  if (!fs.existsSync(file)) return { ok: false, error: `${request.file} doesn't exist any more.` };

  const picked = asked === "auto" ? await autoEditor(env) : (asked as Editor);
  if (picked === null) return { ok: false, error: "No editor was found on this computer. Pick yours, or set LAUNCH_EDITOR where you start the dev server." };
  if (picked === "vite") return { ok: false, error: "Vite opens this one.", vite: true };
  const editor = EDITORS[picked];
  const command = editorCommand(picked, env);
  if (!command)
    return env.platform === "darwin"
      ? { ok: false, error: `${editor.label} isn't installed on this computer. Pick another editor.` }
      : // The editor may be where the browser is (Windows, WSL, a container), so its link can still work.
        { ok: false, error: `Couldn't find the ${editor.apps[0].bin} command.`, link: true };
  const at = (n: unknown) => (Number.isInteger(n) && (n as number) > 0 ? (n as number) : 1);
  return (await start(command, ["-g", `${file}:${at(request.line)}:${at(request.column)}`]))
    ? { ok: true }
    : { ok: false, error: `${editor.label} didn't open.`, link: true };
}
