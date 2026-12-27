import type { Ability } from "@point-edit/core";

/** Constants shared by the overlay. */
export const POINT_EDIT = {
  /** Attribute stamped on HTML elements by @point-edit/vite-plugin. */
  attr: "data-pe-id",
  /** Marks the overlay's own DOM (the shadow host) so the picker ignores it. */
  overlayAttr: "data-pe-overlay",
  /** Marks styles Dev Mode puts on the page itself, so Diagnose doesn't blame the app for them. */
  styleAttr: "data-pe-style",
  /** Above anything a host app is likely to render. */
  zIndex: 2147483000,
} as const;

export type RuntimeConfig = {
  /** From the Vite plugin: whether Dev Mode is on here, for which team, and what it may do. */
  enabled?: boolean;
  undoSession?: string;
  team: string;
  abilities?: readonly Ability[];
  /** Absolute project root in dev (from the Vite plugin); "" in production. */
  root: string;
  repoUrl?: string;
  branch: string;
  /** Where AI requests go: the Vite plugin's dev endpoint, or your own function in production. */
  aiEndpoint?: string;
  /** Dev only: who answers it, the model or the built-in demo answers (no API key). */
  ai?: { model: string; demo?: boolean };
  /** Dev only: false when classes like `p-4` mean nothing in this project. */
  tailwind?: boolean;
  /** Dev only: compiles CSS for utilities the app's stylesheet lacks. */
  cssEndpoint?: string;
  /** Dev only: Apply to code (plan, write, undo). */
  applyEndpoint?: string;
  /** Dev only: Send to agent (MCP handoff). */
  agentEndpoint?: string;
  /** Dev only: the code behind the selection. */
  sourceEndpoint?: string;
  /** Dev only: editing that code by hand. */
  editEndpoint?: string;
  /** Dev only: code changes styling can't make, reviewed as a diff. */
  codeEndpoint?: string;
  composeEndpoint?: string;
  /** Dev only: the design system, read from the code. */
  designEndpoint?: string;
  /** Dev only: Send for review. */
  reviewEndpoint?: string;
  /** Dev only: text kept in language files. */
  wordsEndpoint?: string;
};

declare global {
  interface Window {
    __POINT_EDIT__?: Partial<RuntimeConfig>;
  }
}

let overrides: Partial<RuntimeConfig> = {};

/** Whether this team may do it. Inspecting, keeping changes and undoing are always open. */
export const can = (ability: Ability) => {
  const list = runtimeConfig().abilities;
  return !list || list.includes(ability);
};

/** On the dev server, which decides who may use Dev Mode (see @point-edit/vite-plugin). */
export const onDevServer = () => Boolean(runtimeConfig().editEndpoint);

let token: string | undefined;
/** The dev server's access token, with its `network` option on; agents on other computers need it. */
export const accessTokenOf = () => token;
export const setAccessToken = (next: string | undefined) => {
  token = next;
};

/** Props passed to <PointEdit> win over what the Vite plugin injected. */
export function configure(next: Partial<RuntimeConfig>) {
  overrides = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
}

/** A tool the team may not use gets no endpoint, so the overlay leaves it out, as it does when it's turned off. */
const allows = (injected: Partial<RuntimeConfig>, ability: Ability) => {
  const list = overrides.abilities ?? injected.abilities;
  return !list || list.includes(ability);
};

export function runtimeConfig(): RuntimeConfig {
  const injected = typeof window !== "undefined" ? (window.__POINT_EDIT__ ?? {}) : {};
  return {
    enabled: overrides.enabled ?? injected.enabled,
    undoSession: injected.undoSession,
    team: overrides.team ?? injected.team ?? "developer",
    // Without the plugin's list (an older plugin, or none), every tool shows; the dev server still decides.
    abilities: overrides.abilities ?? injected.abilities,
    root: overrides.root ?? injected.root ?? "",
    repoUrl: overrides.repoUrl ?? injected.repoUrl,
    branch: overrides.branch ?? injected.branch ?? "main",
    aiEndpoint: allows(injected, "preview") ? (overrides.aiEndpoint ?? injected.aiEndpoint) : undefined,
    ai: allows(injected, "preview") ? injected.ai : undefined,
    tailwind: injected.tailwind,
    cssEndpoint: overrides.cssEndpoint ?? injected.cssEndpoint,
    applyEndpoint: overrides.applyEndpoint ?? injected.applyEndpoint,
    agentEndpoint: allows(injected, "agent") ? (overrides.agentEndpoint ?? injected.agentEndpoint) : undefined,
    sourceEndpoint: allows(injected, "code:read") ? (overrides.sourceEndpoint ?? injected.sourceEndpoint) : undefined,
    editEndpoint: overrides.editEndpoint ?? injected.editEndpoint,
    codeEndpoint: overrides.codeEndpoint ?? injected.codeEndpoint,
    composeEndpoint: allows(injected, "canvas") ? (overrides.composeEndpoint ?? injected.composeEndpoint) : undefined,
    designEndpoint: overrides.designEndpoint ?? injected.designEndpoint,
    reviewEndpoint: allows(injected, "review") ? (overrides.reviewEndpoint ?? injected.reviewEndpoint) : undefined,
    wordsEndpoint: allows(injected, "text") ? (overrides.wordsEndpoint ?? injected.wordsEndpoint) : undefined,
  };
}
