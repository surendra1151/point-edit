import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseSync } from "@babel/core";
import { PAGE_CODE_KEY } from "@point-edit/core";

/**
 * The page can be behind the files: an update sent while it's still loading is
 * lost, and then it shows the older code until the next change. What's clicked
 * there may be somewhere else in the file by now, or be another element.
 *
 * So each module says which version of its file it was made from, a change
 * asked for from an older one is turned away, and the file is sent again.
 */

export const versionOf = (code: string) => createHash("sha1").update(code).digest("hex").slice(0, 10);
const onDisk = (file: string) => {
  try {
    return versionOf(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

/** Code that doesn't parse can't be on the page, and has a message of its own. */
const parses = (file: string) => {
  try {
    parseSync(fs.readFileSync(file, "utf8"), { filename: file, babelrc: false, configFile: false, parserOpts: { plugins: file.endsWith(".tsx") ? ["jsx", "typescript"] : ["jsx"] } });
    return true;
  } catch {
    return false;
  }
};

/**
 * Goes at the end of a module, so no line in it moves. After a hot update the
 * page needs a moment to draw the new code (React waits 16 ms for more to come);
 * until then it's still the older one.
 */
export function noteVersion(name: string, absolute: string): string {
  const version = onDisk(absolute);
  if (!version) return "";
  const [file, now] = [JSON.stringify(name), JSON.stringify(version)];
  return `\n;((s,h)=>{s[${file}]&&h?h.on("vite:afterUpdate",()=>setTimeout(()=>{s[${file}]=${now}},25)):s[${file}]=${now}})(globalThis[${JSON.stringify(PAGE_CODE_KEY)}]??={},import.meta.hot);`;
}

/** What asks for a change to a place in a file. Everything else only reads, or names no place. */
const PLACES = new Set(["part", "place", "element", "wire", "replace", "move", "tidy", "setting-everywhere", "text-here", "show", "extract", "suggest"]);
const asksForChange = (body: Record<string, unknown>) =>
  body.action === undefined ? typeof body.file === "string" : PLACES.has(body.action as string) || ((body.action === "data" || body.action === "form") && "change" in body);

/** What's used of Vite's file watcher. */
type Watcher = { on(event: "change", heard: (file: string) => void): unknown; emit(event: "change", file: string): unknown };

/**
 * The watcher leaves out a change that comes within 50 ms of the last one to that file, such as a formatter's right
 * after a save: the page then keeps what was there in between. So a changed file is looked at once more.
 */
export function hearLate(watcher: Watcher, matters: (file: string) => boolean, wait = 120): void {
  const looking = new Map<string, NodeJS.Timeout>();
  watcher.on("change", (file) => {
    if (!matters(file)) return;
    clearTimeout(looking.get(file));
    const heard = onDisk(file);
    const timer = setTimeout(() => {
      looking.delete(file);
      const now = onDisk(file);
      if (now && now !== heard) watcher.emit("change", file);
    }, wait);
    timer.unref?.();
    looking.set(file, timer);
  });
}

export function createCatchUp(root: string, watcher: Watcher, wait = 1500) {
  /** Files being sent again, and how often that was tried since they last changed. */
  const sending = new Map<string, number>();
  const tried = new Map<string, { version?: string; times: number }>();
  const resend = (file: string) => {
    if (sending.has(file)) return;
    const version = onDisk(file);
    const last = tried.get(file);
    const times = last?.version === version ? last!.times : 0;
    sending.set(file, times);
    // A page that's only slow gets a moment first, and longer each time.
    const timer = setTimeout(() => {
      sending.delete(file);
      tried.set(file, { version, times: times + 1 });
      // As if it had just changed: every plugin hears it, such as Tailwind for its classes.
      watcher.emit("change", file.split(path.sep).join("/"));
    }, wait * 2 ** Math.min(times, 4));
    timer.unref?.();
  };
  return {
    /** Whether a change is asked for from older code than what's in the files. Takes what the page said off the request. */
    isBehind(body: Record<string, unknown>): boolean {
      const { versions } = body;
      delete body.versions;
      if (!versions || typeof versions !== "object" || !asksForChange(body)) return false;
      const older = Object.entries(versions).flatMap(([name, version]) => {
        const file = path.resolve(root, name);
        // Only files the page can have: compared, never read back to it.
        const now = /\.[jt]sx$/.test(name) ? onDisk(file) : undefined;
        return now && now !== version && parses(file) ? [file] : [];
      });
      older.forEach(resend);
      return older.length > 0;
    },
  };
}

/** What's used of a module in Vite's graph. */
type Module = { url: string; isSelfAccepting?: boolean; importers: Iterable<{ url: string }> };
const isStyles = (url: string) => /\.(?:css|scss|sass|less|pcss|postcss|styl)(?:$|\?)/.test(url);

/**
 * Tailwind watches a component that was just made for its classes, maybe before any page has it. Vite takes a file
 * that only a stylesheet knows for a reason to load the page again, which closes what's open. The stylesheets are made
 * again instead, next to what else the file is. Undefined when that isn't so: what Vite does then is right.
 */
export function withoutReload<T extends Module>(modules: T[], all: () => Iterable<T>): T[] | undefined {
  const used = modules.filter((m) => m.isSelfAccepting || [...m.importers].some((i) => !isStyles(i.url)));
  if (used.length === modules.length) return;
  return [...used, ...[...all()].filter((m) => m.isSelfAccepting && isStyles(m.url))];
}
