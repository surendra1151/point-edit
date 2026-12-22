import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** `text: null` deletes the file. */
export type FileWrite = { absolute: string; file: string; text: string | null };

const REASONS: Record<string, string> = {
  ENOSPC: "the disk is full",
  EDQUOT: "the disk is full",
  EFBIG: "the file is too large for this disk",
  EACCES: "it's read-only, or its folder is",
  EPERM: "it's read-only, or its folder is",
  EROFS: "this disk is read-only",
  EBUSY: "another program is using it",
};
const reasonOf = (err: unknown) => {
  const code = (err as NodeJS.ErrnoException)?.code;
  return (code && REASONS[code]) || (err instanceof Error ? err.message : String(err));
};

/** A failed write: every file is as it was, unless the message says where its original is. */
export class WriteFailed extends Error {}

const quietly = (fn: () => void) => {
  try {
    fn();
  } catch {
    // Only tidying up.
  }
};

/** Through a symlink, to the file it names: replacing the link itself would break it. */
const realOf = (file: string) => {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
};

/**
 * Puts a finished file in place in one step. Where a disk or program doesn't allow that, copies it
 * over; `kept`, the original, may be a link to the same data, so it becomes a copy of its own first.
 */
function swap(from: string, to: string, kept?: string) {
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (!["EXDEV", "EPERM", "EBUSY", "EACCES"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
    if (kept && fs.existsSync(kept)) {
      fs.copyFileSync(kept, `${kept}2`);
      fs.renameSync(`${kept}2`, kept);
    }
    fs.copyFileSync(from, to);
    fs.rmSync(from, { force: true });
  }
}

/**
 * Writes several files, all or none. The new contents are first written in
 * full beside the files they replace, so a full disk or a read-only file stops
 * it before anything changes. Then each is swapped in, in the order given; if
 * one can't be, the ones before it are put back from the kept originals.
 */
export function writeAll(writes: FileWrite[]) {
  const id = randomUUID().slice(0, 8);
  const beside = (target: string, kind: string) => path.join(path.dirname(target), `.${path.basename(target)}.pe-${id}.${kind}.tmp`);
  const jobs = writes.map((w) => {
    // A deleted link goes itself; what it names stays.
    const target = w.text === null ? w.absolute : realOf(w.absolute);
    return { ...w, target, next: beside(target, "new"), kept: beside(target, "old"), was: fs.existsSync(target) };
  });
  const madeDirs: string[] = [];
  const tidy = () => {
    for (const j of jobs) quietly(() => fs.rmSync(j.next, { force: true }));
  };
  const dropKept = () => {
    for (const j of jobs) for (const f of [j.kept, `${j.kept}2`]) quietly(() => fs.rmSync(f, { force: true }));
  };
  const dropDirs = () => {
    // Only empty ones go: rmdir refuses the rest.
    for (const dir of madeDirs.reverse()) quietly(() => fs.rmdirSync(dir));
  };

  for (const j of jobs) {
    try {
      if (j.was) {
        fs.accessSync(j.target, fs.constants.W_OK);
        if (j.text === null) continue; // Kept by moving it aside, below.
        try {
          fs.linkSync(j.target, j.kept);
        } catch {
          fs.copyFileSync(j.target, j.kept);
        }
      }
      if (j.text === null) continue;
      for (let dir = path.dirname(j.target), missing: string[] = []; ; dir = path.dirname(dir)) {
        if (fs.existsSync(dir)) {
          madeDirs.push(...missing.reverse());
          break;
        }
        missing.push(dir);
      }
      fs.mkdirSync(path.dirname(j.target), { recursive: true });
      fs.writeFileSync(j.next, j.text);
      if (j.was) fs.chmodSync(j.next, fs.statSync(j.target).mode);
    } catch (err) {
      tidy();
      dropKept();
      dropDirs();
      throw new WriteFailed(`couldn't write ${j.file}: ${reasonOf(err)}`);
    }
  }

  const done: typeof jobs = [];
  for (const j of jobs) {
    try {
      done.push(j);
      if (j.text === null) fs.renameSync(j.target, j.kept);
      else swap(j.next, j.target, j.kept);
    } catch (err) {
      const stuck: string[] = [];
      for (const d of done.reverse()) {
        try {
          if (d.was && !fs.existsSync(d.kept)) continue; // Never got moved.
          if (d.was) swap(d.kept, d.target);
          else fs.rmSync(d.target, { force: true });
        } catch {
          stuck.push(d.was ? `${d.file} couldn't be put back; its original is ${d.kept}` : `${d.file} couldn't be removed again`);
        }
      }
      tidy();
      if (!stuck.length) dropKept();
      dropDirs();
      throw new WriteFailed([`couldn't write ${j.file}: ${reasonOf(err)}`, ...stuck].join(". "));
    }
  }
  dropKept();
}

/** One file, whole or not at all. */
export const writeFile = (absolute: string, text: string) => writeAll([{ absolute, file: path.basename(absolute), text }]);
