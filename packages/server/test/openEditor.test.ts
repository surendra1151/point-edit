import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { OpenRequest } from "@point-edit/core";
import { editorCommand, openInEditor } from "../src/openEditor";

const CURSOR = "/Applications/Cursor.app/Contents/Resources/app/bin/cursor";
const IDE = "/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide";
const env = (runnable: string[], platform: NodeJS.Platform = "darwin", running: string[] = []) => ({
  running: async () => running,
  platform,
  home: "/Users/me",
  path: "relative:/usr/local/bin",
  runnable: (file: string) => runnable.includes(file),
});

let root: string;
beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-open-")));
  fs.writeFileSync(path.join(root, "App.tsx"), "");
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("Open in editor", () => {
  it("uses the app's own command before the one on the PATH", () => {
    expect(editorCommand("cursor", env([CURSOR, "/usr/local/bin/cursor"]))).toBe(CURSOR);
    expect(editorCommand("vscode", env(["/usr/local/bin/code"]))).toBe("/usr/local/bin/code");
    expect(editorCommand("vscode", env([CURSOR]))).toBeNull();
  });

  it("opens the file at its line and column", async () => {
    const start = vi.fn(async () => true);
    const request: OpenRequest = { editor: "cursor", file: "App.tsx", line: 23, column: 5 };
    expect(await openInEditor(root, request, { env: env([CURSOR]), start })).toEqual({ ok: true });
    expect(start).toHaveBeenCalledWith(CURSOR, ["-g", `${root}/App.tsx:23:5`]);
  });

  it("says when the editor isn't installed, and leaves the link for where it can't know", async () => {
    const request: OpenRequest = { editor: "antigravity", file: "App.tsx", line: 1, column: 1 };
    const mac = await openInEditor(root, request, { env: env([]) });
    expect(mac).toEqual({ ok: false, error: expect.stringContaining("Antigravity isn't installed") });
    expect(await openInEditor(root, request, { env: env([], "linux") })).toMatchObject({ ok: false, link: true });
    expect(await openInEditor(root, request, { env: env([], "win32") })).toMatchObject({ ok: false, link: true });
  });

  it("Auto opens the running editor, else an installed one, and leaves the rest to Vite or says there's none", async () => {
    const start = vi.fn(async () => true);
    const auto = (e: ReturnType<typeof env> & { launchEditor?: string }) =>
      openInEditor(root, { editor: "auto", file: "App.tsx", line: 2, column: 3 }, { env: e, start });
    const at = ["-g", `${root}/App.tsx:2:3`];
    // Antigravity's agent app runs too, and isn't the editor.
    const running = ["/Applications/Antigravity.app/Contents/MacOS/Antigravity", "/Applications/Antigravity IDE.app/Contents/MacOS/Electron"];
    expect(await auto(env([CURSOR, IDE], "darwin", running))).toEqual({ ok: true });
    expect(start).toHaveBeenLastCalledWith(IDE, at);
    expect(await auto(env([CURSOR, IDE], "darwin"))).toEqual({ ok: true });
    expect(start).toHaveBeenLastCalledWith(CURSOR, at);
    expect(await auto(env(["/usr/local/bin/code", "/usr/local/bin/cursor"], "linux", ["cursor"]))).toEqual({ ok: true });
    expect(start).toHaveBeenLastCalledWith("/usr/local/bin/cursor", at);
    start.mockClear();
    expect(await auto(env([CURSOR], "darwin", ["/Applications/WebStorm.app/Contents/MacOS/webstorm"]))).toMatchObject({ vite: true });
    expect(await auto({ ...env([CURSOR]), launchEditor: "zed" })).toMatchObject({ vite: true });
    expect(await auto(env([]))).toEqual({ ok: false, error: expect.stringContaining("No editor was found") });
    expect(start).not.toHaveBeenCalled();
  });

  it("runs nothing for another editor, or a file outside the project", async () => {
    const start = vi.fn(async () => true);
    const open = (request: object) => openInEditor(root, request as OpenRequest, { env: env([CURSOR]), start });
    for (const request of [
      { editor: "rm", file: "App.tsx" },
      { editor: "constructor", file: "App.tsx" },
      { editor: "cursor", file: "../secret.txt" },
      { editor: "cursor", file: "/etc/hosts" },
      { editor: "cursor", file: "Gone.tsx" },
    ])
      expect(await open(request)).toMatchObject({ ok: false });
    expect(start).not.toHaveBeenCalled();
  });
});
