import type { AgentCheck, AgentName, AgentPollResponse, AgentRequest, AgentTask } from "@point-edit/core";
import { runtimeConfig } from "../config";
import type { ChangeRecord } from "./changes";
import { writeIssueOf } from "./applyToCode";
import { readSaved, save } from "../inspect/storage";

/**
 * Send to agent: the overlay's side of the MCP handoff. Changes go to the dev
 * server only when the user sends them; while any are with an agent, the
 * overlay polls, and checks the page whenever an agent says it's done. The dev
 * server can also start the person's own Claude Code or Codex on them.
 */

export const agentAvailable = () => Boolean(runtimeConfig().agentEndpoint);

async function call(request: AgentRequest): Promise<AgentPollResponse> {
  const endpoint = runtimeConfig().agentEndpoint;
  if (!endpoint) return { ok: false, error: "Send to agent needs the Vite dev server (@point-edit/vite-plugin)." };
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    return ((await res.json().catch(() => null)) as AgentPollResponse | null) ?? { ok: false, error: `The dev server answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the dev server." };
  }
}

export function taskOf(change: ChangeRecord, element?: AgentTask["element"]): Omit<AgentTask, "status" | "sharedAt"> {
  return {
    id: change.id,
    kind: change.kind ?? "change",
    summary: change.patch.summary,
    request: change.request,
    target: change.target,
    file: change.file,
    line: change.line,
    column: change.column,
    component: change.component,
    tag: change.tag,
    ops: change.patch.ops,
    scope: change.scope,
    instances: change.instances,
    instanceIndex: change.instanceIndex,
    usedIn: change.usedIn,
    reason: change.kind === "request" ? undefined : (change.writeIssue ?? writeIssueOf(change) ?? undefined),
    note: change.patch.note || undefined,
    element,
  };
}

export const shareTasks = (tasks: Omit<AgentTask, "status" | "sharedAt">[]) => call({ action: "share", tasks });
export const pollTasks = () => call({ action: "poll" });
export const reportCheck = (id: string, check: Omit<AgentCheck, "checkedAt">) => call({ action: "checked", id, check });
export const withdrawTask = (id: string) => call({ action: "withdraw", id });

export const AGENT_LABELS: Record<AgentName, string> = { claude: "Claude Code", codex: "Codex" };
export const runAgent = (agent: AgentName, ids: string[]) => call({ action: "run", agent, ids });
export const stopAgent = () => call({ action: "stop" });
/** The finished run was seen, so a reload doesn't show it again. */
export const clearRun = () => call({ action: "clear" });

const AUTO_KEY = "pe:agent";
/** The agent to start whenever something is sent, or null to let it wait for one connected over MCP. */
export function autoAgent(): AgentName | null {
  const saved = readSaved(AUTO_KEY);
  return saved && Object.hasOwn(AGENT_LABELS, saved) ? (saved as AgentName) : null;
}
export const setAutoAgent = (agent: AgentName | null) => save(AUTO_KEY, agent ?? "");
