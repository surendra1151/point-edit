/** Constants shared by the overlay. */
export const POINT_EDIT = {
  /** Attribute stamped on HTML elements by @point-edit/vite-plugin. */
  attr: "data-pe-id",
  /** Marks the overlay's own DOM (the shadow host) so the picker ignores it. */
  overlayAttr: "data-pe-overlay",
  /** Above anything a host app is likely to render. */
  zIndex: 2147483000,
} as const;

export type RuntimeConfig = {
  /** Absolute project root in dev (from the Vite plugin); "" in production. */
  root: string;
  repoUrl?: string;
  branch: string;
  /** Where AI requests go: the Vite plugin's dev endpoint, or your own function in production. */
  aiEndpoint?: string;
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
};

declare global {
  interface Window {
    __POINT_EDIT__?: Partial<RuntimeConfig>;
  }
}

let overrides: Partial<RuntimeConfig> = {};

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

export function runtimeConfig(): RuntimeConfig {
  const injected = typeof window !== "undefined" ? (window.__POINT_EDIT__ ?? {}) : {};
  return {
    root: overrides.root ?? injected.root ?? "",
    repoUrl: overrides.repoUrl ?? injected.repoUrl,
    branch: overrides.branch ?? injected.branch ?? "main",
    aiEndpoint: overrides.aiEndpoint ?? injected.aiEndpoint,
    cssEndpoint: overrides.cssEndpoint ?? injected.cssEndpoint,
    applyEndpoint: overrides.applyEndpoint ?? injected.applyEndpoint,
    agentEndpoint: overrides.agentEndpoint ?? injected.agentEndpoint,
    sourceEndpoint: overrides.sourceEndpoint ?? injected.sourceEndpoint,
    editEndpoint: overrides.editEndpoint ?? injected.editEndpoint,
    codeEndpoint: overrides.codeEndpoint ?? injected.codeEndpoint,
    composeEndpoint: overrides.composeEndpoint ?? injected.composeEndpoint,
    designEndpoint: overrides.designEndpoint ?? injected.designEndpoint,
  };
}
