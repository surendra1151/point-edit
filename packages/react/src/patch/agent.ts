import type { AgentCheck, AgentPollResponse, AgentRequest, AgentTask } from "@point-edit/core";
import { runtimeConfig } from "../config";
import type { ChangeRecord } from "./changes";
import { writeIssueOf } from "./applyToCode";

/**
 * Send to agent: the overlay's side of the MCP handoff. Changes go to the dev
 * server only when the user sends them; while any are with an agent, the
 * overlay polls, and checks the page whenever an agent says it's done.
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
