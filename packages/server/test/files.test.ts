import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApplyService } from "../src/apply";
import { writeCodeChange } from "../src/codeChange";
import { writeAll } from "../src/files";

let root: string;
const at = (file: string) => path.join(root, file);
const read = (file: string) => fs.readFileSync(at(file), "utf8");
/** Every file in the project, so nothing is left lying around. */
const all = () => (fs.readdirSync(root, { recursive: true }) as string[]).sort();
const fail = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-files-")));
  fs.mkdirSync(at("src"));
  fs.writeFileSync(at("src/A.tsx"), "A old\n");
  fs.writeFileSync(at("src/B.tsx"), "B old\n");
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const both = [
  { file: "src/A.tsx", after: "A new\n" },
  { file: "src/B.tsx", after: "B new\n" },
];
const planned = (apply: ReturnType<typeof createApplyService>, entries: Parameters<typeof apply.planFiles>[0] = both) =>
  (apply.planFiles(entries) as { planId: string }).planId;

/** Renames onto this file fail this way, and so does copying over it. */
const blocked = (file: string, code: string) => {
  const { renameSync, copyFileSync } = fs;
  let left = 1;
  vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (to === at(file) && String(from).includes(".new.")) throw fail(code);
    return renameSync(from, to);
  });
  vi.spyOn(fs, "copyFileSync").mockImplementation((from, to) => {
    if (to === at(file) && left-- > 0) {
      fs.writeFileSync(to, "half");
      throw fail("ENOSPC");
    }
    return copyFileSync(from, to);
  });
};

describe("writing several files", () => {
  it.skipIf(process.getuid?.() === 0)("changes nothing when one of them can't be written, and works once it can", () => {
    const heard: unknown[] = [];
    const apply = createApplyService(root, (c) => heard.push(c));
    const planId = planned(apply);
    const before = all();
    fs.chmodSync(at("src/B.tsx"), 0o444);
    expect(apply.write(planId)).toEqual({ error: "Nothing was written: couldn't write src/B.tsx: it's read-only, or its folder is." });
    expect([read("src/A.tsx"), read("src/B.tsx")]).toEqual(["A old\n", "B old\n"]);
    expect(all()).toEqual(before);
    expect(heard).toEqual([]);

    fs.chmodSync(at("src/B.tsx"), 0o644);
    const written = apply.write(planId) as { applyId: string };
    expect([read("src/A.tsx"), read("src/B.tsx")]).toEqual(["A new\n", "B new\n"]);

    // The same for undo: all or nothing, and it can be tried again.
    fs.chmodSync(at("src/B.tsx"), 0o444);
    expect(apply.handle({ action: "undo", applyId: written.applyId })).toMatchObject({ ok: false, again: true, error: expect.stringContaining("Nothing was undone") });
    expect([read("src/A.tsx"), read("src/B.tsx")]).toEqual(["A new\n", "B new\n"]);
    fs.chmodSync(at("src/B.tsx"), 0o644);
    expect(apply.undo(written.applyId)).toEqual({ files: ["src/A.tsx", "src/B.tsx"] });
    expect([read("src/A.tsx"), read("src/B.tsx")]).toEqual(["A old\n", "B old\n"]);
    expect(all()).toEqual(before);
  });

  it("keeps the whole file when the disk fills up", () => {
    const before = all();
    const { writeFileSync } = fs;
    vi.spyOn(fs, "writeFileSync").mockImplementation((file, text) => {
      writeFileSync(file, String(text).slice(0, 2));
      throw fail("ENOSPC");
    });
    expect(() => writeAll([{ absolute: at("src/A.tsx"), file: "src/A.tsx", text: "A new\n" }])).toThrow("couldn't write src/A.tsx: the disk is full");
    expect(read("src/A.tsx")).toBe("A old\n");
    expect(all()).toEqual(before);
  });

  it.each(["EIO", "EPERM"])("puts back what it swapped, new files and folders too, when a later one fails (%s)", (code) => {
    const apply = createApplyService(root);
    const planId = planned(apply, [{ file: "src/new/C.tsx", after: "C\n", create: true }, ...both]);
    const before = all();
    blocked("src/B.tsx", code);
    expect(apply.write(planId)).toMatchObject({ error: expect.stringContaining("Nothing was written: couldn't write src/B.tsx") });
    expect([read("src/A.tsx"), read("src/B.tsx")]).toEqual(["A old\n", "B old\n"]);
    expect(all()).toEqual(before);
  });

  it("keeps a file's permissions, and writes through a link instead of replacing it", () => {
    fs.chmodSync(at("src/A.tsx"), 0o755);
    fs.symlinkSync(at("src/B.tsx"), at("src/Link.tsx"));
    writeAll([
      { absolute: at("src/A.tsx"), file: "src/A.tsx", text: "A new\n" },
      { absolute: at("src/Link.tsx"), file: "src/Link.tsx", text: "B new\n" },
    ]);
    expect(fs.statSync(at("src/A.tsx")).mode & 0o777).toBe(0o755);
    expect(fs.lstatSync(at("src/Link.tsx")).isSymbolicLink()).toBe(true);
    expect(read("src/B.tsx")).toBe("B new\n");
  });

  it("deletes a link, not the file it names, and puts it back when a later write fails", () => {
    fs.symlinkSync(at("src/B.tsx"), at("src/Link.tsx"));
    const writes = [
      { absolute: at("src/Link.tsx"), file: "src/Link.tsx", text: null },
      { absolute: at("src/A.tsx"), file: "src/A.tsx", text: "A new\n" },
    ];
    const before = all();
    blocked("src/A.tsx", "EIO");
    expect(() => writeAll(writes)).toThrow("couldn't write src/A.tsx");
    expect(all()).toEqual(before);
    expect(fs.lstatSync(at("src/Link.tsx")).isSymbolicLink()).toBe(true);
    vi.restoreAllMocks();
    writeAll(writes);
    expect(fs.existsSync(at("src/Link.tsx"))).toBe(false);
    expect(read("src/B.tsx")).toBe("B old\n");
    expect(all()).toEqual(before.filter((f) => f !== "src/Link.tsx"));
  });

  it("can undo more writes than the overlay lists", () => {
    const apply = createApplyService(root);
    const ids = Array.from({ length: 30 }, (_, i) => {
      const plan = apply.planRewrite("src/A.tsx", `A ${i}\n`) as { planId: string };
      return (apply.write(plan.planId) as { applyId: string }).applyId;
    });
    for (const id of ids.reverse()) expect(apply.undo(id)).toEqual({ files: ["src/A.tsx"] });
    expect(read("src/A.tsx")).toBe("A old\n");
  });

  it.skipIf(process.getuid?.() === 0)("says when a change that doesn't compile couldn't be undone, and how to", async () => {
    const apply = createApplyService(root);
    const result = await writeCodeChange(apply, planned(apply), async () => {
      fs.chmodSync(at("src/B.tsx"), 0o444);
      throw new Error("Transform failed");
    });
    expect(result).toMatchObject({ ok: false, applyId: expect.any(String), error: expect.stringMatching(/didn't compile.*still in your code.*Nothing was undone/) });
    expect(result).not.toHaveProperty("undone");
    fs.chmodSync(at("src/B.tsx"), 0o644);
    expect(apply.undo((result as { applyId: string }).applyId)).toEqual({ files: ["src/A.tsx", "src/B.tsx"] });
  });
});
