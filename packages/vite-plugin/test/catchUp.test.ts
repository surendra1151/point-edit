import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_CODE_KEY } from "@point-edit/core";
import { createCatchUp, hearLate, noteVersion, versionOf, withoutReload } from "../src/catchUp.js";

let root: string;
let file: string;
const OLD = "export const A = () => <b>one</b>;\n";
const NEW = "export const A = () => <b>two</b>;\n";
const sent: string[] = [];
const watcher = { on: () => {}, emit: (_: string, f: string) => sent.push(f) };
const move = (code: string) => ({ action: "move", source: { file: "A.tsx", line: 1 }, versions: { "A.tsx": versionOf(code) } }) as Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pe-catch-"));
  file = path.join(root, "A.tsx");
  fs.writeFileSync(file, NEW);
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

it("turns away a change from older code, and sends the file again once", () => {
  const { isBehind } = createCatchUp(root, watcher, 100);
  const body = move(OLD);
  expect(isBehind(body)).toBe(true);
  expect(body).not.toHaveProperty("versions");
  expect(isBehind(move(OLD))).toBe(true);
  expect(sent).toEqual([]);
  vi.advanceTimersByTime(100);
  expect(sent).toEqual([file]);
  // Still behind: again, but later each time.
  isBehind(move(OLD));
  vi.advanceTimersByTime(150);
  expect(sent).toHaveLength(1);
  vi.advanceTimersByTime(50);
  expect(sent).toHaveLength(2);
});

it("lets through what's from the code as it is, what only reads, and code that's broken", () => {
  const { isBehind } = createCatchUp(root, watcher, 100);
  expect(isBehind(move(NEW))).toBe(false);
  expect(isBehind({ ...move(OLD), action: "settings" })).toBe(false);
  expect(isBehind({ ...move(OLD), action: "undo" })).toBe(false);
  expect(isBehind({ action: "move" })).toBe(false);
  expect(isBehind({ ...move(OLD), versions: { "../secret.txt": "x", "gone.tsx": "x" } })).toBe(false);
  fs.writeFileSync(file, "export const A = () => <b>");
  expect(isBehind(move(OLD))).toBe(false);
  vi.advanceTimersByTime(5000);
  expect(sent).toEqual([]);
});

it("notes the version at once on load, and after a hot update once it's drawn", () => {
  const page = globalThis as unknown as Record<string, Record<string, string> | undefined>;
  let drawn = () => {};
  const hot = { on: (_: string, then: () => void) => (drawn = then) };
  const run = () => new Function("hot", noteVersion("A.tsx", file).replace("import.meta.hot", "hot"))(hot);
  run();
  expect(page[PAGE_CODE_KEY]).toEqual({ "A.tsx": versionOf(NEW) });
  fs.writeFileSync(file, OLD);
  run();
  expect(page[PAGE_CODE_KEY]).toEqual({ "A.tsx": versionOf(NEW) });
  drawn();
  vi.advanceTimersByTime(25);
  expect(page[PAGE_CODE_KEY]).toEqual({ "A.tsx": versionOf(OLD) });
  delete page[PAGE_CODE_KEY];
});

describe("a component that was just made", () => {
  const module = (url: string, isSelfAccepting = false, ...importers: string[]) => ({ url, isSelfAccepting, importers: importers.map((i) => ({ url: i })) });
  const css = module("/src/index.css", true, "/src/main.tsx");
  const all = () => [module("/src/main.tsx"), css, module("/src/App.tsx", true, "/src/main.tsx")];
  it("only has the styles made again while no page has it", () => {
    expect(withoutReload([module("/src/New.tsx")], all)).toEqual([css]);
    expect(withoutReload([module("/src/New.tsx", false, "/src/index.css")], all)).toEqual([css]);
  });
  it("is updated on the page too when Vite knows it both ways", () => {
    const used = module("/src/New.tsx", true, "/src/App.tsx");
    expect(withoutReload([module("/src/New.tsx", false, "/src/index.css"), used], all)).toEqual([used, css]);
  });
  it("is left to Vite otherwise", () => {
    expect(withoutReload([module("/src/New.tsx", false, "/src/App.tsx")], all)).toBeUndefined();
    expect(withoutReload([module("/src/New.tsx", true)], all)).toBeUndefined();
    expect(withoutReload([], all)).toBeUndefined();
  });
});

describe("a change right after another", () => {
  const listen = (matters = true) => {
    const watcher = new EventEmitter();
    hearLate(watcher as Parameters<typeof hearLate>[0], () => matters);
    const heard = vi.fn();
    watcher.on("change", heard);
    return { heard, change: () => watcher.emit("change", file) };
  };
  it("is told when the watcher left it out, once", () => {
    const { heard, change } = listen();
    change();
    fs.writeFileSync(file, `${OLD}\n// more`);
    vi.advanceTimersByTime(5000);
    expect(heard).toHaveBeenCalledTimes(2);
  });
  it("isn't told twice when the watcher told it, or when nothing came after", () => {
    const { heard, change } = listen();
    change();
    fs.writeFileSync(file, `${OLD}\n// more`);
    vi.advanceTimersByTime(60);
    change();
    vi.advanceTimersByTime(5000);
    expect(heard).toHaveBeenCalledTimes(2);
  });
  it("leaves deleted files, and files the app doesn't use, alone", () => {
    const [used, unused] = [listen(), listen(false)];
    unused.change();
    fs.writeFileSync(file, `${OLD}\n// more`);
    used.change();
    fs.rmSync(file);
    vi.advanceTimersByTime(5000);
    expect(used.heard).toHaveBeenCalledTimes(1);
    expect(unused.heard).toHaveBeenCalledTimes(1);
  });
});
