import fs from "node:fs";
import path from "node:path";
import type { Approval, DesignKind, DesignRequest, DesignResponse, DesignSystem } from "@point-edit/core";
import { STYLE_KINDS } from "@point-edit/core";
import { gitName, hashOf } from "../compose/share.js";
import { createScanner } from "./scan.js";
import { markNearDuplicates } from "./styles.js";

/** What's stored when something is approved: one file each, so approvals on two branches don't conflict. */
type Stored = { kind: DesignKind; name: string; file?: string; /** Its value, or a fingerprint of the component's code. */ is: string; by?: string; at: string };

const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

export function createDesignService(root: string) {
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

  function read() {
    const found = scan();
    const approvals = stored();
    const approval = (entry: Stored, is: string): Approval => ({ by: entry.by, at: entry.at, changed: entry.is !== is });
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
        return a ? { ...s, approved: approval(a.entry, s.value) } : s;
      }),
    };
    markNearDuplicates(system.styles);
    return { system, found, used };
  }

  async function handle(request: DesignRequest): Promise<DesignResponse> {
    if (request.action === "read") return { ok: true, system: read().system };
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
    if (before) fs.rmSync(before.path, { force: true });
    if (approved) {
      const is = "hash" in hit ? hit.hash : hit.value;
      const entry: Stored = { kind, name, ...("hash" in hit && { file: hit.file }), is, by, at: today() };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fileOf(kind, name, entry.file), `${JSON.stringify(entry, null, 2)}\n`);
    }
    return { ok: true, system: read().system };
  }

  return { handle };
}
