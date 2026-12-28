import {
  ABILITIES,
  TEAMS,
  teamLabel,
  DEV_AGENT_ENDPOINT,
  DEV_AI_ENDPOINT,
  DEV_APPLY_ENDPOINT,
  DEV_CODE_ENDPOINT,
  DEV_COMPOSE_ENDPOINT,
  DEV_DESIGN_ENDPOINT,
  DEV_EDIT_ENDPOINT,
  DEV_MCP_ENDPOINT,
  DEV_SOURCE_ENDPOINT,
  DEV_REVIEW_ENDPOINT,
  DEV_WORDS_ENDPOINT,
  type Ability,
} from "@point-edit/core";

export type TeamsOption = Record<string, readonly Ability[] | false>;
export type Team = { name: string; abilities: Ability[] } | { name: string; off: string };

/** The team this dev server or build is for, and what it may do. */
export function resolveTeam(name: string | undefined, teams: TeamsOption = {}): Team {
  const team = (name ?? "").trim().toLowerCase() || "developer";
  const all: TeamsOption = { ...TEAMS, ...teams };
  const known = Object.keys(all).filter((t) => all[t] !== false);
  const abilities = all[team];
  if (abilities === false) return { name: team, off: `Dev Mode is off for the ${team} team in this project.` };
  if (!abilities)
    return { name: team, off: `There's no team called "${team}". Set POINT_EDIT_TEAM to one of: ${known.join(", ")}.` };
  const unknown = abilities.filter((a) => !ABILITIES.includes(a));
  if (unknown.length)
    return { name: team, off: `The ${team} team lists ${unknown.join(", ")}, which Point-and-Edit doesn't know. Use: ${ABILITIES.join(", ")}.` };
  return { name: team, abilities: [...abilities] };
}

type Body = Record<string, unknown> & { action?: string; edit?: { do?: string; component?: unknown }; edits?: { ops?: { op?: string }[] }[] };

/**
 * What a request needs. Reading, undoing and writing a plan already made are
 * open to every team: a plan can only come from a request that was allowed.
 */
export function needed(route: string, body: Body): Ability | null {
  const action = body?.action;
  switch (route) {
    case DEV_AI_ENDPOINT:
      return "preview";
    case DEV_SOURCE_ENDPOINT:
      return "code:read";
    case DEV_AGENT_ENDPOINT:
    case DEV_MCP_ENDPOINT:
      return "agent";
    case DEV_REVIEW_ENDPOINT:
      return "review";
    case DEV_CODE_ENDPOINT:
      return action === "write" || action === "undo" || action === "redo" ? null : "code";
    case DEV_DESIGN_ENDPOINT:
      return action === "plan" || action === "approve" ? "design" : null;
    case DEV_COMPOSE_ENDPOINT:
      if (action === "list" || action === "undo" || action === "redo") return null;
      if (action === "page-delete") return "code";
      return action === "share" ? "review" : "canvas";
    case DEV_APPLY_ENDPOINT: {
      if (action !== "plan") return null;
      const ops = (body.edits ?? []).flatMap((e) => e?.ops ?? []);
      return ops.every((o) => o?.op === "setText") ? "text" : "style";
    }
    case DEV_WORDS_ENDPOINT:
      return action === "write" || action === "translate" ? "text" : null;
    case DEV_EDIT_ENDPOINT: {
      if (action === "open") return "code:read";
      if (action === "save") return "code";
      if (action === "settings" || action === "actions" || action === "data" || action === "form" || action === "redraw" || action === "pages" || action === "page-facts" || action === "items" || action === "item-lists") return "canvas";
      if (action !== "part") return null;
      const edit = body.edit;
      if (edit?.do === "text") return "text";
      if (edit?.do === "size") return "style";
      return edit?.do === "delete" && edit.component ? "code" : "canvas";
    }
    default:
      return null;
  }
}

const WHAT: Record<Ability, string> = {
  preview: "ask the AI for changes",
  text: "change text in the code",
  style: "change styles in the code",
  canvas: "edit parts on the canvas or draft components",
  design: "change the design system",
  "code:read": "see the code",
  code: "edit code",
  agent: "send changes to a coding agent",
  review: "send work for review",
};

/** Why the team can't, or null when it can. */
export function refusal(team: Team, route: string, body: Body): string | null {
  if ("off" in team) return team.off;
  const need = needed(route, body);
  if (!need || team.abilities.includes(need)) return null;
  const tail = team.abilities.includes("review")
    ? " Keep the change and send it for review: a developer makes it."
    : " Keep the change and share it with a developer.";
  return `The ${teamLabel(team.name)} team can't ${WHAT[need]}.${tail}`;
}
