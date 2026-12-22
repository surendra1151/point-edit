import fs from "node:fs";
import path from "node:path";
import type { Approval, DesignAnswer, DesignChange, DesignKind, DesignRequest, DesignSystem } from "@point-edit/core";
import { STYLE_KINDS } from "@point-edit/core";
import type { createApplyService } from "../apply.js";
import { writeCodeChange } from "../codeChange.js";
import { gitName, hashOf } from "../compose/share.js";
import { editTarget, planChange } from "./change.js";
import { writeFile } from "../files.js";
import { createScanner } from "./scan.js";
import { markNearDuplicates } from "./styles.js";
import { readAppTheme } from "./theme.js";

/** What's stored when something is approved: one file each, so approvals on two branches don't conflict. */
type Stored = { kind: DesignKind; name: string; file?: string; /** Its value, or a fingerprint of the component's code. */ is: string; by?: string; at: string };

const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

export function createDesignService(
  root: string,
  /** Writes reviewed plans; without it this only reads and approves. */
  apply?: ReturnType<typeof createApplyService>,
  compile?: (file: string) => Promise<void>,
) {
  const dir = path.join(root, ".point-edit", "design");
  const scan = createScanner(root);

  /** The name is for people; the fingerprint keeps `1.5` and `1-5`, or two files' `Card`, apart. */
  const fileOf = (kind: DesignKind, name: string, file = "") =>
    path.join(dir, `${kind}-${name.replace(/[^\w-]+/g, "_").slice(0, 40)}-${hashOf(`${kind}:${name}:${file}`).slice(0, 6)}.json`);

  function stored(): { path: string; entry: Stored }[] {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).sort().flatMap((f) => {
      if (!f.endsWith(".json")) return [];
      try {
        const entry = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Stored;
        return typeof entry?.name === "string" && typeof entry.kind === "string" && typeof entry.is === "string" ? [{ path: path.join(dir, f), entry }] : [];
      } catch {
        // Mid-merge, say: not approved until it's readable again.
        return [];
      }
    });
  }

  /** `found`: a scan just made, when only approvals changed since. */
  function read(found = scan()) {
    const approvals = stored();
    const approval = (entry: Stored, is: string): Approval => ({ by: entry.by, at: entry.at, changed: entry.is !== is });
    const theme = readAppTheme(root);
    const used = new Map<object, (typeof approvals)[number]>();
    for (const a of approvals) {
      const { kind, name, file } = a.entry;
      if (kind === "component") {
        const same = found.components.filter((c) => c.name === name);
        // Moved to another file: still the same component if no other has its name.
        const hit = same.find((c) => c.file === file) ?? (same.length === 1 ? same[0] : undefined);
        if (hit && !used.has(hit)) used.set(hit, a);
      } else {
        const hit = found.styles.find((s) => s.kind === kind && s.name === name);
        if (hit) used.set(hit, a);
      }
    }
    const system: DesignSystem = {
      components: found.components.map((c) => {
        const { hash, ...rest } = c;
        const a = used.get(c);
        return a ? { ...rest, approved: approval(a.entry, hash) } : rest;
      }),
      styles: found.styles.map((s) => {
        const a = used.get(s);
        const variable = { color: "--color-", text: "--text-", weight: "--font-weight-", font: "--font-", spacing: "--spacing-", radius: "--radius-" }[s.kind] + s.name;
        return {
          ...s,
          ...(a && { approved: approval(a.entry, s.value) }),
          ...(s.from !== "code" && typeof editTarget(s.kind, s.name, theme) !== "string" && { editable: true }),
          ...(s.from === "app" && theme.own.has(variable) && theme.defaults.has(variable) && { overrides: true }),
        };
      }),
    };
    markNearDuplicates(system.styles);
    return { system, found, used };
  }

  function plan(change: DesignChange): DesignAnswer {
    if (!apply) return { ok: false, error: "Changes need the Vite dev server." };
    const planned = planChange(root, change);
    if ("error" in planned) return { ok: false, error: planned.error };
    const files = [...planned.files];
    if (planned.gone) {
      const { used } = read();
      for (const [item, a] of used) {
        const { kind, name } = a.entry;
        if (kind !== change.kind || name !== change.name || (change.kind === "component" && (item as { file: string }).file !== change.file)) continue;
        files.push({ file: path.relative(root, a.path).split(path.sep).join("/"), before: fs.readFileSync(a.path, "utf8"), after: null });
      }
    }
    const result = apply.planDesign(files);
    if ("error" in result) return { ok: false, error: result.error };
    return {
      ok: true,
      ...result,
      summary: planned.summary,
      model: "worked out from your code, no AI",
      attempts: 1,
      checks: [{ id: "parse", label: "Parses", status: "pass", problems: [] }],
      review: { verdict: "unavailable", issues: planned.notes.map((message) => ({ severity: "warning" as const, message })) },
      context: [],
    };
  }

  /** Approvals are saved in the order they were asked for, so taking one straight back isn't overtaken by it. */
  let saving: Promise<unknown> = Promise.resolve();
  function handle(request: DesignRequest): Promise<DesignAnswer> {
    if (request.action !== "approve") return answer(request);
    const next = saving.then(() => answer(request));
    saving = next.catch(() => {});
    return next;
  }

  async function answer(request: DesignRequest): Promise<DesignAnswer> {
    if (request.action === "read") return { ok: true, system: read().system };
    if (request.action === "plan") return plan(request.change);
    if (request.action === "write" || request.action === "undo") {
      if (!apply) return { ok: false, error: "Changes need the Vite dev server." };
      if (request.action === "write") {
        return writeCodeChange(apply, String(request.planId), async (file) => {
          if (!file.endsWith(".json")) await compile?.(file);
        });
      }
      const result = apply.undo(String(request.applyId));
      return "error" in result ? { ok: false, ...result } : { ok: true, action: "undo", ...result };
    }
    if (request.action !== "approve") return { ok: false, error: "Unknown action." };
    const { kind, name, file, approved } = request;
    if (kind !== "component" && !STYLE_KINDS.includes(kind)) return { ok: false, error: "Unknown kind." };
    const by = approved ? (await gitName(root).catch(() => "")) || undefined : undefined;
    const { found, used } = read();
    const hit =
      kind === "component"
        ? found.components.find((c) => c.name === name && c.file === file)
        : found.styles.find((s) => s.kind === kind && s.name === name);
    if (!hit) return { ok: false, error: `${name} isn't in the code any more.` };
    const before = used.get(hit);
    if (approved) {
      const is = "hash" in hit ? hit.hash : hit.value;
      const entry: Stored = { kind, name, ...("hash" in hit && { file: hit.file }), is, by, at: today() };
      const file = fileOf(kind, name, entry.file);
      writeFile(file, `${JSON.stringify(entry, null, 2)}\n`);
      if (before && before.path !== file) fs.rmSync(before.path, { force: true });
    } else if (before) fs.rmSync(before.path, { force: true });
    return { ok: true, system: read(found).system };
  }

  return { handle };
}
