import fs from "node:fs";
import type { AgentCheck, AgentRequest, AgentTask, AgentTaskStatus } from "@point-edit/core";
import { resolveProjectFile } from "./apply.js";

/**
 * Holds what the user sent to coding agents, for this dev server session.
 *
 * The overlay shares tasks and polls; agents read them over MCP and say when
 * they've edited the source; the overlay then checks the reloaded page and
 * reports back, which completes the agent's call. Nothing is stored on disk.
 */

const MAX_TASKS = 50;
/** The overlay polls about once a second while Dev Mode is open. */
const OVERLAY_GONE_MS = 5000;

export type AgentHub = ReturnType<typeof createAgentHub>;

export function createAgentHub(root: string, options: { checkTimeoutMs?: number } = {}) {
  const checkTimeoutMs = options.checkTimeoutMs ?? 15000;
  const tasks = new Map<string, AgentTask>();
  const waiters = new Map<string, Set<() => void>>();
  let lastPoll = 0;

  const wake = (id: string) => {
    waiters.get(id)?.forEach((fn) => fn());
    waiters.delete(id);
  };

  /** Resolves when the task leaves "checking", or after the timeout. */
  const waitForCheck = (id: string, timeoutMs: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        waiters.get(id)?.delete(done);
        resolve();
      }, timeoutMs);
      if (!waiters.has(id)) waiters.set(id, new Set());
      waiters.get(id)!.add(done);
    });

  /** Is a page with Dev Mode open polling right now? */
  const overlayConnected = () => Date.now() - lastPoll < OVERLAY_GONE_MS;

  /** Numbered source lines around the element, read fresh so agents see the file as it is now. */
  function snippet(task: AgentTask, radius = 12): string | undefined {
    if (!task.file || !task.line) return undefined;
    const absolute = resolveProjectFile(root, task.file);
    if (!absolute) return undefined;
    try {
      const lines = fs.readFileSync(absolute, "utf8").split("\n");
      const start = Math.max(0, task.line - 1 - radius);
      const end = Math.min(lines.length, task.line + radius);
      return lines
        .slice(start, end)
        .map((text, i) => `${String(start + i + 1).padStart(4)}| ${text}`)
        .join("\n");
    } catch {
      return undefined;
    }
  }

  function list(filter: "open" | "all" = "open"): AgentTask[] {
    const all = [...tasks.values()].sort((a, b) => a.sharedAt - b.sharedAt);
    return filter === "all" ? all : all.filter((t) => t.status === "pending" || t.status === "failed");
  }

  /**
   * The agent says it edited the source. Changes with exact ops wait for the
   * overlay to check the page; free-form requests are just marked done.
   */
  async function complete(id: string, agentSummary: string): Promise<{ task: AgentTask } | { error: string }> {
    const task = tasks.get(id);
    if (!task) return { error: `No task ${id}. Call list_changes for current ids.` };
    task.agentSummary = agentSummary;
    if (task.kind === "request" || task.ops.length === 0) {
      task.status = "done";
      return { task };
    }
    if (!overlayConnected()) {
      task.status = "checking";
      return {
        error:
          "Recorded, but the page isn't open in Dev Mode, so the change can't be checked. Ask the user to open the app with ?pointedit; the check runs when it reconnects.",
      };
    }
    task.status = "checking";
    task.check = undefined;
    await waitForCheck(id, checkTimeoutMs);
    if (task.status === "checking") {
      return { error: "The page didn't report a check in time. Is the dev server reloading? Try complete_change again." };
    }
    return { task };
  }

  /** Overlay messages. */
  function handle(request: AgentRequest): { ok: true; tasks: AgentTask[] } | { ok: false; error: string } {
    switch (request.action) {
      case "share": {
        if (!Array.isArray(request.tasks)) return { ok: false, error: "No tasks." };
        for (const t of request.tasks.slice(0, MAX_TASKS)) {
          if (typeof t?.id !== "string" || typeof t.summary !== "string") continue;
          tasks.set(t.id, { ...t, status: "pending", sharedAt: Date.now() });
        }
        while (tasks.size > MAX_TASKS) tasks.delete(tasks.keys().next().value as string);
        return { ok: true, tasks: list("all") };
      }
      case "poll":
        lastPoll = Date.now();
        return { ok: true, tasks: list("all") };
      case "checked": {
        const task = tasks.get(request.id);
        if (!task) return { ok: false, error: "Unknown task." };
        const check: AgentCheck = { ...request.check, checkedAt: Date.now() };
        task.check = check;
        task.status = check.ok ? "verified" : "failed";
        wake(task.id);
        return { ok: true, tasks: list("all") };
      }
      case "withdraw":
        tasks.delete(request.id);
        wake(request.id);
        return { ok: true, tasks: list("all") };
      default:
        return { ok: false, error: "Unknown action." };
    }
  }

  /** An agent the dev server started took it on, or gave it back. */
  function mark(id: string, status: AgentTaskStatus, summary?: string) {
    const task = tasks.get(id);
    if (task) Object.assign(task, { status, check: undefined, agentSummary: summary });
  }

  return { handle, list, mark, complete, snippet, overlayConnected, get: (id: string) => tasks.get(id) };
}
