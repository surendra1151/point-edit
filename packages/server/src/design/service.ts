import type { DesignAnswer, DesignChange, DesignRequest, DesignSystem } from "@point-edit/core";
import type { createApplyService } from "../apply.js";
import { writeCodeChange } from "../codeChange.js";
import { editTarget, planChange } from "./change.js";
import { createScanner } from "./scan.js";
import { markNearDuplicates } from "./styles.js";
import { readAppTheme } from "./theme.js";

export function createDesignService(
  root: string,
  /** Writes reviewed plans; without it this only reads. */
  apply?: ReturnType<typeof createApplyService>,
  compile?: (file: string) => Promise<void>,
) {
  const scan = createScanner(root);

  function read(): DesignSystem {
    const found = scan();
    const theme = readAppTheme(root);
    const system: DesignSystem = {
      components: found.components.map(({ hash: _, ...component }) => component),
      styles: found.styles.map((s) => {
        const variable = { color: "--color-", text: "--text-", weight: "--font-weight-", font: "--font-", spacing: "--spacing-", radius: "--radius-" }[s.kind] + s.name;
        return {
          ...s,
          ...(s.from !== "code" && typeof editTarget(s.kind, s.name, theme) !== "string" && { editable: true }),
          ...(s.from === "app" && theme.own.has(variable) && theme.defaults.has(variable) && { overrides: true }),
        };
      }),
    };
    markNearDuplicates(system.styles);
    return system;
  }

  function plan(change: DesignChange): DesignAnswer {
    if (!apply) return { ok: false, error: "Changes need the Vite dev server." };
    const planned = planChange(root, change);
    if ("error" in planned) return { ok: false, error: planned.error };
    const result = apply.planDesign(planned.files);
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

  async function handle(request: DesignRequest): Promise<DesignAnswer> {
    if (request.action === "read") return { ok: true, system: read() };
    if (request.action === "plan") return plan(request.change);
    if (request.action === "write" || request.action === "undo" || request.action === "redo") {
      if (!apply) return { ok: false, error: "Changes need the Vite dev server." };
      if (request.action === "write") {
        return writeCodeChange(apply, String(request.planId), async (file) => compile?.(file));
      }
      return apply.answerStep(request);
    }
    return { ok: false, error: "Unknown action." };
  }

  return { handle };
}
