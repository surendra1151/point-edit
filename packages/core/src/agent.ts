import type { PatchOp } from "./patch.js";

/**
 * Handoff to coding agents over MCP. The overlay shares changes only when the
 * user clicks "Send to agent" (or types /agent); the dev server holds them
 * for agents, and the overlay checks the page after an agent says it's done.
 */

export type AgentTaskStatus =
  /** Shared, waiting for an agent. */
  | "pending"
  /** The agent says it edited the source; the overlay is checking the page. */
  | "checking"
  /** The reloaded page shows the change. */
  | "verified"
  /** The page doesn't show it (see `check.missing`). */
  | "failed"
  /** Done, but nothing could be checked automatically (a free-form request). */
  | "done";

export type AgentTask = {
  id: string;
  /** "change": a kept preview with exact ops. "request": a free-form request about the selected element. */
  kind: "change" | "request";
  summary: string;
  request: string;
  /** e.g. "ProjectCard (2 of 6)" */
  target: string;
  file?: string;
  line?: number;
  column?: number;
  component?: string;
  tag?: string;
  /** Ops the page previewed; empty for requests. */
  ops: PatchOp[];
  scope: "component" | "instance";
  instances: number;
  instanceIndex: number;
  /** For instance-scoped work: the component that renders this instance, where the edit belongs. */
  usedIn?: { component: string; file: string; line: number };
  /** Why it wasn't written automatically, when Apply to code couldn't. */
  reason?: string;
  note?: string;
  /** Element context for requests: classes, text, computed styles. */
  element?: { classes: string[]; text?: string; chain: string[] };
  status: AgentTaskStatus;
  sharedAt: number;
  /** What the agent said it did. */
  agentSummary?: string;
  check?: AgentCheck;
};

export type AgentCheck = {
  ok: boolean;
  /** What the page still lacks, e.g. "+ring-2 on ProjectCard (2 of 6)". */
  missing: string[];
  /** Instances that changed but shouldn't have (instance-scoped changes). */
  extra: string[];
  checkedAt: number;
};

/** Overlay ↔ dev server messages. */
export type AgentRequest =
  | { action: "share"; tasks: Omit<AgentTask, "status" | "sharedAt">[] }
  | { action: "poll" }
  | { action: "checked"; id: string; check: Omit<AgentCheck, "checkedAt"> }
  | { action: "withdraw"; id: string };

export type AgentPollResponse = { ok: true; tasks: AgentTask[] } | { ok: false; error: string };

export const DEV_AGENT_ENDPOINT = "/__point-edit/agent";
export const DEV_MCP_ENDPOINT = "/__point-edit/mcp";
/** Dev only: answers 200 to a browser or tool that holds the dev server's access token. */
export const DEV_SESSION_ENDPOINT = "/__point-edit/session";
/** The URL parameter that opens Dev Mode; with a value, it's the access token that unlocks it. */
export const ACCESS_PARAM = "pointedit";
