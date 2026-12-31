import { randomUUID } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { transformAsync, type NodePath, type PluginObj, type types as BabelTypes } from "@babel/core";
import {
  DEV_AGENT_ENDPOINT,
  DEV_AI_ENDPOINT,
  DEV_APPLY_ENDPOINT,
  DEV_SOURCE_ENDPOINT,
  DEV_EDIT_ENDPOINT,
  type EditRequest,
  DEV_CODE_ENDPOINT,
  DEV_COMPOSE_ENDPOINT,
  type ComposeRequest,
  DEV_CSS_ENDPOINT,
  DEV_DESIGN_ENDPOINT,
  type DesignRequest,
  DEV_MCP_ENDPOINT,
  DEV_SESSION_ENDPOINT,
  DEV_REVIEW_ENDPOINT,
  type ReviewRequest,
  DEV_WORDS_ENDPOINT,
  type WordsRequest,
  DEV_OPEN_ENDPOINT,
  type OpenRequest,
  ACCESS_PARAM,
  NOTES_KEY,
  SHOWN_KEY,
  type AgentRequest,
  type AiResponse,
  type ApplyRequest,
  type ElementContext,
  type SourceViewRequest,
  type CodeEndpointRequest,
  type Ability,
  MOVED_ON,
} from "@point-edit/core";
import {
  type ProviderConfig,
  createGuide,
  compileUtilities,
  createAgentHub,
  createAgentRunner,
  createApplyService,
  createReviewService,
  createWordsService,
  createMcpHandler,
  isInProject,
  openInEditor,
  readSourceView,
  suggestCodeChange,
  createComposeService,
  createDesignService,
  createEditor,
  styleKnowledge,
  suggestPatch,
  usesTailwind,
  writeCodeChange,
  DEFAULT_MODEL,
} from "@point-edit/server";
import { providerSettings } from "./provider.js";
import { loadEnv, type Plugin, type ResolvedConfig } from "vite";
import { createCatchUp, hearLate, noteVersion, withoutReload } from "./catchUp.js";
import { accessToken, hasAccess, isLocal, unlockByLink } from "./access.js";
import { refusal, resolveTeam, type Team, type TeamsOption } from "./teams.js";

/**
 * @point-edit/vite-plugin
 *
 * Stamps every HTML JSX element (styled.div and motion.div included) with `data-pe-id="<file>:<line>:<column>:<Component>"`
 * so the Point-and-Edit overlay can map any DOM node back to its source, even
 * on production builds where React strips component names and source info.
 * On the dev server it also notes where components are written, for elements a
 * library draws: a note kept beside the component, never a prop on it.
 *
 * Runs as its own `enforce: "pre"` transform, so it works alongside either
 * @vitejs/plugin-react or @vitejs/plugin-react-swc without extra config.
 */

export const PE_ATTR = "data-pe-id";

export type PointEditOptions = {
  /** Repository URL for "View on GitHub" links, e.g. https://github.com/me/app */
  repoUrl?: string;
  /** Branch for GitHub links. Default: "main". */
  branch?: string;
  /**
   * Tag elements in production builds too. Default: false, because readable
   * tags expose file paths and component names to anyone who opens DevTools.
   * Turn it on for staging or preview builds that only your team can reach.
   */
  tagInProduction?: boolean;
  /**
   * Who may use Dev Mode. Default: only this computer (localhost), with no
   * setup. Set `network: true` to let other computers in too, for a shared dev
   * box or a remote container: they need the access token, from the unlock
   * link the dev server prints.
   */
  network?: boolean;
  /**
   * The switch for all of Point-and-Edit. Default: false, so installing it
   * changes nothing. `true` puts the Dev Mode button in the app and lets
   * Shift+D and `?pointedit` open it. The other options count only then.
   */
  enabled?: boolean;
  /**
   * Ship Dev Mode in production builds too, for a staging or review build. Needs `enabled: true`.
   * Default: false. A build can't write files: it inspects and previews, and
   * anyone who can load the page can open it, so keep such builds private.
   * Without it, a build has none of Dev Mode's code.
   */
  production?: boolean;
  /**
   * Which team this dev server (or build) is for. Default: POINT_EDIT_TEAM from
   * the environment or .env.local, else "developer". Each team sees only the
   * tools it may use, and the dev server refuses the rest.
   */
  team?: string;
  /**
   * Change the built-in teams (developer, design, product) or add your own, as
   * lists of abilities; `false` turns Dev Mode off for that team.
   * e.g. `{ marketing: ["preview", "text", "review"], product: false }`
   */
  teams?: TeamsOption;
  /**
   * AI in dev. By default the dev server reads POINT_EDIT_API_KEY (and optionally
   * POINT_EDIT_MODEL, POINT_EDIT_BASE_URL for any OpenAI-compatible provider)
   * from your .env files and serves the AI endpoint. The key never reaches the
   * browser. Pass `false` to turn AI off.
   */
  ai?: false | ProviderConfig;
  /** Share project token and component metadata with authorized MCP clients. */
  mcpDesign?: boolean;
  /**
   * AI endpoint for production builds, e.g. a serverless function built with
   * createPointEditHandler from @point-edit/server. Unset means no AI there.
   */
  aiEndpoint?: string;
};

/** Shape of `window.__POINT_EDIT__`, read by @point-edit/react. */
export type PointEditRuntimeConfig = {
  /** Whether Dev Mode is on here: the plugin's `enabled`, `production` and team decide. */
  enabled: boolean;
  undoSession?: string;
  /** The team it's for, and what that team may do (the dev server checks too). */
  team: string;
  abilities: Ability[];
  /** Absolute project root in dev (for editor URL schemes); "" in production. */
  root: string;
  repoUrl?: string;
  branch: string;
  /** Where the overlay sends AI requests; absent when AI is off. */
  aiEndpoint?: string;
  /** Dev only: the model behind it, or the built-in demo answers when there's no key. */
  ai?: { model: string; demo?: boolean };
  /** Dev only: whether the project uses Tailwind (or classes like it), which decides how style changes are written. */
  tailwind?: boolean;
  /** Dev only: compiles CSS for utilities the app's stylesheet lacks. */
  cssEndpoint?: string;
  /** Dev only: plans, writes and undoes Apply to code. */
  applyEndpoint?: string;
  /** Dev only: shares changes with coding agents and reports page checks. */
  agentEndpoint?: string;
  /** Dev only: the code behind the selection. */
  sourceEndpoint?: string;
  /** Dev only: editing that code by hand. */
  editEndpoint?: string;
  /** Dev only: code changes styling can't make (the AI rewrites the file; you review the diff). */
  codeEndpoint?: string;
  composeEndpoint?: string;
  /** Dev only: the components and styles the code uses. Works with AI off too. */
  designEndpoint?: string;
  /** Dev only: Send for review (a pull request with what Point-and-Edit changed). */
  reviewEndpoint?: string;
  /** Dev only: text kept in language files. */
  wordsEndpoint?: string;
};

// Only real HTML tags (plus the <svg> root). Lowercase JSX inside a React Three
// Fiber <Canvas> (mesh, group, line, audio, source, …) are Three.js objects, and
// a dashed prop on them is treated as a nested property path, so any name that
// could be a Three.js intrinsic is left out.
const HTML_TAGS = new Set([
  "a",
  "abbr",
  "address",
  "article",
  "aside",
  "b",
  "bdi",
  "bdo",
  "blockquote",
  "body",
  "button",
  "canvas",
  "caption",
  "cite",
  "code",
  "col",
  "colgroup",
  "data",
  "datalist",
  "dd",
  "del",
  "details",
  "dfn",
  "dialog",
  "div",
  "dl",
  "dt",
  "em",
  "embed",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "i",
  "iframe",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "legend",
  "li",
  "main",
  "map",
  "mark",
  "menu",
  "meter",
  "nav",
  "object",
  "ol",
  "optgroup",
  "option",
  "output",
  "p",
  "picture",
  "pre",
  "progress",
  "q",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "search",
  "section",
  "select",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "textarea",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "u",
  "ul",
  "var",
  "video",
  "svg",
]);

const JSX_FILE = /\.[jt]sx$/;
const isPascalCase = (name: string) => /^[A-Z]/.test(name);

/** Name of the function/class enclosing this JSX, preferring PascalCase components. */
function enclosingComponentName(p: NodePath, t: typeof BabelTypes): string | null {
  const names: string[] = [];
  let current: NodePath | null = p.parentPath;
  while (current) {
    const node = current.node;
    if ((t.isFunctionDeclaration(node) || t.isClassDeclaration(node)) && node.id) {
      names.push(node.id.name);
    } else if (t.isVariableDeclarator(node) && t.isIdentifier(node.id)) {
      names.push(node.id.name);
    }
    current = current.parentPath;
  }
  return names.find(isPascalCase) ?? names[0] ?? null;
}

type Scope = NodePath["scope"];

/** Framer Motion's `motion.div` (or `m.div`): an HTML element that passes data attributes through. */
const isMotionTag = (object: string, property: string) => (object === "motion" || object === "m") && HTML_TAGS.has(property);

/**
 * Whether this expression is a styled HTML element: styled.div`…`, styled("div")(…),
 * styled.div.attrs(…)`…`, styled(motion.div)`…`, or styled() around another one in this
 * file. Linaria, Emotion, styled-components and the rest pass data attributes through
 * to the element. styled(SomeComponent) may not, so it isn't counted.
 */
function isStyledHtml(node: BabelTypes.Node | null | undefined, scope: Scope, t: typeof BabelTypes, depth = 0): boolean {
  if (!node || depth > 20) return false;
  const inner = (n: BabelTypes.Node) => isStyledHtml(n, scope, t, depth + 1);
  if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isTSInstantiationExpression(node)) return inner(node.expression);
  if (t.isTaggedTemplateExpression(node)) return inner(node.tag);
  if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.property)) {
    if (isStyledFactory(node.object, scope, t)) return HTML_TAGS.has(node.property.name);
    // .attrs(…) and .withConfig(…)
    return inner(node.object);
  }
  if (!t.isCallExpression(node)) return false;
  if (!isStyledFactory(node.callee, scope, t)) return t.isExpression(node.callee) && inner(node.callee);
  const [base] = node.arguments;
  if (t.isStringLiteral(base)) return HTML_TAGS.has(base.value);
  if (t.isMemberExpression(base) && t.isIdentifier(base.object) && t.isIdentifier(base.property))
    return isMotionTag(base.object.name, base.property.name);
  return t.isIdentifier(base) && isStyledName(base.name, scope, t, depth + 1);
}

/** The `styled` function itself, whatever it was imported as. */
function isStyledFactory(node: BabelTypes.Node, scope: Scope, t: typeof BabelTypes): boolean {
  if (!t.isIdentifier(node)) return false;
  if (node.name === "styled") return true;
  const imported = scope.getBinding(node.name)?.path.node;
  return t.isImportSpecifier(imported) && t.isIdentifier(imported.imported, { name: "styled" });
}

/** Whether `name` is a styled HTML element defined in this file. */
function isStyledName(name: string, scope: Scope, t: typeof BabelTypes, depth = 0): boolean {
  const binding = scope.getBinding(name)?.path;
  return !!binding?.isVariableDeclarator() && isStyledHtml(binding.node.init, binding.scope, t, depth);
}

/** Whether this JSX tag renders an HTML element that will carry our attribute. */
function rendersHtml(name: BabelTypes.JSXOpeningElement["name"], scope: Scope, t: typeof BabelTypes): boolean {
  if (t.isJSXIdentifier(name)) return HTML_TAGS.has(name.name) || (isPascalCase(name.name) && isStyledName(name.name, scope, t));
  return t.isJSXMemberExpression(name) && t.isJSXIdentifier(name.object) && isMotionTag(name.object.name, name.property.name);
}

const NOTE = "__peNote";
/**
 * Added to a file whose components are noted: writes down which line an element came from, keyed by its
 * props object, and hands the same element back, so the component can't tell. Part of the file itself, so
 * it works wherever the file runs (tests, server rendering) with nothing to load first.
 */
const NOTE_CODE = `function ${NOTE}(e, id, tag) {
  var p = e && e.props;
  if (p && typeof p === "object") {
    var notes = globalThis.${NOTES_KEY} || (globalThis.${NOTES_KEY} = { at: new WeakMap() });
    notes.at.set(p, { id: id, tag: tag });
    if (notes.on) notes.on();
  }
  return e;
}`;

const SHOW = "__peShow";
/** Added where parts show on a condition: the condition decides, unless the canvas asks to see one as it would be. */
const SHOW_CODE = `function ${SHOW}(id, test, make) {
  var asked = globalThis.${SHOWN_KEY};
  if (asked && id in asked) {
    if (!asked[id]) return false;
    try { return make(); } catch (e) {}
  }
  return test && make();
}`;

/** `Button`, `Menu.Item`; null for HTML tags, fragments and namespaced names. */
function componentTag(name: BabelTypes.JSXOpeningElement["name"], t: typeof BabelTypes): string | null {
  const parts: string[] = [];
  let at: typeof name | BabelTypes.JSXMemberExpression["object"] = name;
  while (t.isJSXMemberExpression(at)) {
    parts.unshift(at.property.name);
    at = at.object;
  }
  if (!t.isJSXIdentifier(at) || (!parts.length && !isPascalCase(at.name))) return null;
  parts.unshift(at.name);
  return parts[parts.length - 1] === "Fragment" ? null : parts.join(".");
}

/** Inside a tag that a compiler reads as JSX later on (Babel macros, such as Lingui's Trans), which a call would change. */
function inMacro(p: NodePath, t: typeof BabelTypes): boolean {
  return Boolean(
    p.findParent((up) => {
      if (!up.isJSXElement()) return false;
      let name: BabelTypes.Node = up.node.openingElement.name;
      while (t.isJSXMemberExpression(name)) name = name.object;
      const from = t.isJSXIdentifier(name) ? up.scope.getBinding(name.name)?.path.parent : null;
      return t.isImportDeclaration(from) && /[./]macro(?:\.[cm]?js)?$/.test(from.source.value);
    }),
  );
}

export type BabelPluginOptions = {
  /**
   * Also note where components (a library's Button) are written, for React's development builds. Default: false.
   * A component gets no extra prop: the note is kept beside it.
   */
  components?: boolean;
};

/** The Babel visitor, exported for setups that run their own Babel pipeline. */
export function pointEditBabelPlugin(root: string, { components = false }: BabelPluginOptions = {}) {
  /** Where this tag is written, when it's in one of the project's own files (not linked packages or monorepo siblings outside the root). */
  const idOf = (p: NodePath, opening: BabelTypes.JSXOpeningElement, filename: string, t: typeof BabelTypes): string | null => {
    const file = path.relative(root, filename).split(path.sep).join("/");
    if (!opening.loc || file.startsWith("../") || path.isAbsolute(file)) return null;
    const component = enclosingComponentName(p, t) ?? path.basename(filename).replace(/\.\w+$/, "");
    const { line, column } = opening.loc.start;
    return `${file}:${line}:${column + 1}:${component}`;
  };
  return ({ types: t, template }: typeof import("@babel/core")): PluginObj => ({
    name: "point-edit-source",
    visitor: {
      Program: {
        exit(p) {
          if (p.getData(NOTE)) p.node.body.push(template.statement.ast(NOTE_CODE));
          if (p.getData(SHOW)) p.node.body.push(template.statement.ast(SHOW_CODE));
        },
      },
      LogicalExpression: {
        // On the way in the part is still as written; it's wrapped on the way out.
        enter(p, state) {
          const { filename } = state;
          const { right } = p.node;
          if (!components || !filename || filename.includes("node_modules") || p.node.operator !== "&&" || !t.isJSXElement(right)) return;
          if (inMacro(p, t) || !enclosingComponentName(p, t)) return;
          let waits = false;
          p.get("right").traverse({ AwaitExpression: () => void (waits = true), YieldExpression: () => void (waits = true) });
          const id = !waits && idOf(p, right.openingElement, filename, t);
          if (id) p.setData(SHOW, id.replace(/:[^:]*$/, ""));
        },
        exit(p) {
          const id = p.getData(SHOW);
          if (!id) return;
          p.setData(SHOW, null);
          p.replaceWith(t.callExpression(t.identifier(SHOW), [t.stringLiteral(id), p.node.left, t.arrowFunctionExpression([], p.node.right)]));
          p.scope.getProgramParent().path.setData(SHOW, true);
          p.skip();
        },
      },
      JSXElement: {
        // On the way out, so the elements inside are done.
        exit(p, state) {
          const { filename } = state;
          if (!components || !filename || filename.includes("node_modules")) return;
          const opening = p.node.openingElement;
          const tag = componentTag(opening.name, t);
          if (!tag || rendersHtml(opening.name, p.scope, t) || inMacro(p, t)) return;
          const id = idOf(p, opening, filename, t);
          if (!id) return;
          const call = t.callExpression(t.identifier(NOTE), [p.node, t.stringLiteral(id), t.stringLiteral(tag)]);
          const inJsx = p.parentPath.isJSXElement() || p.parentPath.isJSXFragment() || p.parentPath.isJSXAttribute();
          p.replaceWith(inJsx ? t.jsxExpressionContainer(call) : call);
          p.skip();
          p.scope.getProgramParent().path.setData(NOTE, true);
        },
      },
      JSXOpeningElement(p, state) {
        const filename = state.filename;
        if (!filename || filename.includes("node_modules")) return;

        if (!rendersHtml(p.node.name, p.scope, t)) return;

        const alreadyTagged = p.node.attributes.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: PE_ATTR }));
        const id = alreadyTagged ? null : idOf(p, p.node, filename, t);
        if (id) p.node.attributes.push(t.jsxAttribute(t.jsxIdentifier(PE_ATTR), t.stringLiteral(id)));
      },
    },
  });
}

const SNIPPET_RADIUS = 40;
const MAX_BODY = 64 * 1024;
/** The editor sends whole files. */
const MAX_FILE_BODY = 2 * 1024 * 1024;

/** Numbered source lines around the element, read from disk. Only for files inside the project. */
function sourceSnippet(root: string, file: string | undefined, line: number | undefined): string | undefined {
  if (!file || !line) return undefined;
  const absolute = path.resolve(root, file);
  if (!isInProject(root, absolute)) return undefined;
  try {
    const lines = fs.readFileSync(absolute, "utf8").split("\n");
    const start = Math.max(0, line - 1 - SNIPPET_RADIUS);
    const end = Math.min(lines.length, line + SNIPPET_RADIUS);
    return lines
      .slice(start, end)
      .map((text, i) => `${String(start + i + 1).padStart(4)}| ${text}`)
      .join("\n");
  } catch {
    return undefined;
  }
}

class TooLarge extends Error {
  constructor(max: number) {
    super(`That request is too large (the limit is ${max >= 1024 * 1024 ? `${max / 1024 / 1024} MB` : `${max / 1024} KB`}).`);
  }
}
/** Read past the limit this far, so the answer gets through; hanging up at once would lose it. */
const MAX_DRAIN = 32 * 1024 * 1024;

function readBody(req: IncomingMessage, max = MAX_BODY): Promise<string> {
  return new Promise((resolve, reject) => {
    // Joined before decoding: a character can be split between two chunks.
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= max) chunks.push(chunk);
      else {
        chunks.length = 0;
        reject(new TooLarge(max));
        if (size > max + MAX_DRAIN) req.destroy();
      }
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Dev endpoints answer only the app itself. A page on another site can still
 * send a "simple" POST to localhost, which would spend your AI quota, so a
 * cross-origin Origin header is refused. (Tools like curl send no Origin.)
 */
function isSameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

/** What a request that couldn't be read or handled gets back. */
function sendError(res: ServerResponse, err: unknown, extra: object = { ok: false }) {
  sendJson(res, err instanceof TooLarge ? 413 : 400, { ...extra, error: err instanceof Error ? err.message : "Bad request" });
}

/** Drafts (and their manifest) live in `.point-edit/`. */
const isDraftFile = (root: string, file: string) => path.relative(root, file).split(path.sep)[0] === ".point-edit";

/** Every endpoint takes a JSON object; anything else is refused here, so no handler has to expect it. */
async function readJson<T>(req: IncomingMessage, max?: number): Promise<T> {
  const text = await readBody(req, max);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error("The request isn't valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("The request must be a JSON object.");
  return body as T;
}

const LOCAL_ONLY = "Point-and-Edit answers only on the computer running the dev server. To use it from others, set network: true in the plugin options.";
const LOCKED = "From another computer, Point-and-Edit needs the access token: open the link the dev server printed, or send Authorization: Bearer <token>.";

/** Safe to embed in an inline <script>. */
const toInlineJson = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * Runs before the app. When Dev Mode is about to open on the canvas, the canvas's background is there
 * from the start, so the app doesn't show for a moment first. Dev Mode says when it's drawn
 * (`pe:ready`). The cover never outlasts a build error or an app that doesn't get
 * that far. A big app can take many seconds to load; then it says what it's waiting for.
 */
const LOADING_NOTE = `(function(){try{
if(frameElement&&frameElement.hasAttribute("data-pe-frame"))return;
if(!new URLSearchParams(location.search).has("pointedit")&&!(sessionStorage.getItem("pe:open")==="1"&&((performance.getEntriesByType("navigation")[0]||{}).type==="reload"||sessionStorage.getItem("pe:going"))))return;
var from=Date.now(),loaded=0,note=null,cover=null,page=document.documentElement,view=null;
try{view=localStorage.getItem("pe:view")}catch(e){}
function uncover(){if(cover){cover.remove();cover=null}}
function done(){clearInterval(timer);removeEventListener("pe:ready",done);uncover();if(note)note.remove()}
if(view!=="preview"&&view!=="page"){
  cover=document.createElement("div");cover.id="pe-cover";
  cover.style.cssText="position:fixed;inset:0;z-index:2147483646;background:#18181b radial-gradient(rgba(255,255,255,.09) 1px,transparent 1px) 0 0/24px 24px";
  page.appendChild(cover);
}
addEventListener("pe:ready",done);
var timer=setInterval(function(){
  var now=Date.now();
  if(!loaded&&document.readyState==="complete")loaded=now;
  if((!cover&&page.hasAttribute("data-pe-active"))||(loaded&&now-loaded>60000))return done();
  if(cover&&((loaded&&now-loaded>5000)||document.querySelector("vite-error-overlay")))uncover();
  if(now-from<800)return;
  if(!note){
    note=document.createElement("div");note.id="pe-loading";note.setAttribute("role","status");
    note.style.cssText="position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;padding:8px 14px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:#0a0a0a;color:#fff;font:500 12px/1.4 system-ui,sans-serif";
    page.appendChild(note);
  }
  note.textContent="Loading your app\u2026 "+Math.round((now-from)/1000)+" s. Dev Mode opens when it's ready.";
},100)}catch(e){}})();`;

/**
 * What a build gets in place of @point-edit/react while Dev Mode is off there, so visitors
 * download none of it and the build has none of its files.
 */
const REACT_PACKAGE = "@point-edit/react";
const LEFT_OUT_ID = "\0point-edit:left-out";
const LEFT_OUT = `export function PointEdit(props) {
  if (props && props.enabled) console.warn("Point-and-Edit isn't in this build. To ship it, set production: true in its Vite plugin options.");
  return null;
}
PointEdit.open = PointEdit.close = PointEdit.toggle = () => {};
export default PointEdit;
`;

export default function pointEdit(options: PointEditOptions = {}): Plugin {
  const { repoUrl, branch = "main", tagInProduction = false, network = false, ai = {}, aiEndpoint } = options;
  const { enabled = false, production = false, teams } = options;
  let team: Team = resolveTeam("developer");
  const teamNow = (mode: string, envDir: string) => {
    const env = loadEnv(mode, envDir, "");
    team = resolveTeam(options.team ?? env.POINT_EDIT_TEAM ?? process.env.POINT_EDIT_TEAM, teams);
    return team;
  };
  let config: ResolvedConfig;
  /** Components made from the overlay since the server started. */
  const madeHere = new Set<string>();
  let undoSession: string | undefined;
  const isOn = () => enabled && !("off" in team) && (config.command === "serve" || production);
  const leftOut = () => config.command === "build" && !isOn();
  /** Shown in Dev Mode, so it's clear who answers. Never the key. */
  let answeredBy: PointEditRuntimeConfig["ai"];

  return {
    name: "point-edit",
    enforce: "pre",

    configResolved(resolved) {
      config = resolved;
      teamNow(resolved.mode, resolved.envDir || resolved.root);
      if (production && options.enabled === undefined && resolved.command === "build") resolved.logger?.warn("  Point-and-Edit isn't in this build: production: true needs enabled: true too.");
      if ("off" in team && enabled) resolved.logger?.warn(`  Point-and-Edit: ${team.off}`);
    },

    // Dev-only endpoints. They exist only on the local dev server, never in a build.
    configureServer(server) {
      if (!enabled) {
        // Installed and never switched on: say how. Not to someone who switched it off.
        if (options.enabled === undefined)
          server.httpServer?.once("listening", () => server.config.logger.info("  \u279c  Point-and-Edit is off. To use it, set pointEdit({ enabled: true }) in your Vite config."));
        return;
      }
      undoSession = randomUUID();
      const root = server.config.root;
      teamNow(server.config.mode, server.config.envDir || root);
      const env = loadEnv(server.config.mode, server.config.envDir || root, "");
      const provider = ai === false ? null : providerSettings(ai, env);
      const guide = createGuide(root);
      if (provider?.apiKey) answeredBy = { model: provider.model ?? DEFAULT_MODEL };
      else if (provider && provider.demo !== false) answeredBy = { model: "demo", demo: true };

      // The endpoints read and write the project: only this computer gets in, or with `network`,
      // whoever holds the access token.
      const token = network ? accessToken(root, env.POINT_EDIT_TOKEN ?? process.env.POINT_EDIT_TOKEN) : null;
      if (token)
        server.middlewares.use((req, res, next) => {
          if (!unlockByLink(req, res, token)) next();
        });
      // What a team may do is decided here too, not only by which tools the overlay shows.
      const whole = [DEV_AI_ENDPOINT, DEV_SOURCE_ENDPOINT, DEV_AGENT_ENDPOINT, DEV_MCP_ENDPOINT];
      const guarded = (route: string, handle: (req: IncomingMessage, res: ServerResponse) => unknown) =>
        server.middlewares.use(route, (req, res) => {
          if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
          if (!isLocal(req) && !(token && hasAccess(req, token)))
            return sendJson(res, 403, { ok: false, error: token ? LOCKED : LOCAL_ONLY });
          const no = route === DEV_SESSION_ENDPOINT ? null : "off" in team || whole.includes(route) ? refusal(team, route, {}) : null;
          if (no) return sendJson(res, 403, { ok: false, error: no });
          return handle(req, res);
        });
      /** The request's body, or null when the team may not make it (the refusal is sent). */
      const catchUp = createCatchUp(root, server.watcher);
      // Only what the app loaded.
      hearLate(server.watcher, (file) => Boolean(server.moduleGraph.getModulesByFile(file.split(path.sep).join("/"))?.size));
      const bodyFor = async <T>(route: string, req: IncomingMessage, res: ServerResponse, limit?: number): Promise<T | null> => {
        const body = await readJson<T>(req, limit);
        const no = refusal(team, route, body as Record<string, unknown>);
        if (no) sendJson(res, 403, { ok: false, error: no });
        else if (catchUp.isBehind(body as Record<string, unknown>)) sendJson(res, 422, { ok: false, reason: "error", error: MOVED_ON });
        else return body;
        return null;
      };
      // Agents on other computers need the token, so a browser that's in may show it.
      guarded(DEV_SESSION_ENDPOINT, (_req, res) => sendJson(res, 200, { ok: true, team: team.name, ...(token ? { token } : {}) }));

      /** The same request on the same element gets the same answer, until "Try again" asks for another. */
      const answers = new Map<string, AiResponse>();
      guarded(DEV_AI_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        if (!provider) return sendJson(res, 404, { ok: false, error: "AI is turned off in the Vite plugin options." });
        try {
          const { context, again } = await readJson<{ context: ElementContext; again?: boolean }>(req);
          // The browser never sends file contents; the dev server adds them from disk.
          const enriched: ElementContext = { ...context, sourceSnippet: sourceSnippet(root, context?.file, context?.line) };
          const knowledge = provider.apiKey && context?.file && context.line ? styleKnowledge(root, { file: context.file, line: context.line, component: context.component }) : "";
          const patterns = provider.apiKey ? [(await guide()).text, knowledge].filter(Boolean).join("\n") : "";
          const key = JSON.stringify([enriched, patterns]);
          const result: AiResponse = (!again && answers.get(key)) || (await suggestPatch(enriched, provider, again === true, patterns));
          if (result.ok) answers.set(key, result);
          if (answers.size > 50) answers.delete(answers.keys().next().value!);
          sendJson(res, result.ok ? 200 : 422, result);
        } catch (err) {
          sendError(res, err);
        }
      });

      // Apply to code. Writes only files inside the project, only after the overlay shows the diff.
      // Send for review: what Point-and-Edit wrote, as a pull request.
      const review = createReviewService(root, () => team.name);
      const apply = createApplyService(root, (changes) => {
        review.noteWrites(changes);
        for (const { absolute, before } of changes) if (before === null) madeHere.add(absolute.split(path.sep).join("/"));
        // A page loaded right after a write has the new code, also when Vite's watcher hasn't seen it yet.
        for (const { absolute } of changes) for (const mod of server.moduleGraph.getModulesByFile(absolute.split(path.sep).join("/")) ?? []) server.moduleGraph.invalidateModule(mod);
      });

      /** Compiles a written file through Vite's own pipeline; a failure undoes the write. */
      const compile = async (file: string) => {
        const absolute = path.resolve(root, file);
        for (const mod of server.moduleGraph.getModulesByFile(absolute) ?? []) server.moduleGraph.invalidateModule(mod);
        await server.transformRequest(`/${path.relative(root, absolute).split(path.sep).join("/")}`);
      };

      // New components drafted by the AI, previewed live, then placed or wired through reviewed plans.
      const compose = provider ? createComposeService(root, provider, apply) : null;
      // The canvas imports a draft as soon as it hears back, before Vite's watcher has seen the new file.
      const draftTimes = new Map<string, number>();
      const refreshDrafts = () => {
        for (const [file, modules] of server.moduleGraph.fileToModulesMap) {
          if (!isDraftFile(root, file)) continue;
          const changed = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
          if (draftTimes.get(file) === changed) continue;
          draftTimes.set(file, changed);
          // Marked as a hot update, so drafts that import this one get its new version too.
          for (const mod of modules) server.moduleGraph.invalidateModule(mod, new Set(), Date.now(), true);
        }
      };
      guarded(DEV_COMPOSE_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        if (!compose) return sendJson(res, 404, { ok: false, error: "AI is turned off in the Vite plugin options." });
        try {
          const body = await bodyFor<ComposeRequest>(DEV_COMPOSE_ENDPOINT, req, res);
          if (!body) return;
          const result = await compose.handle(body);
          refreshDrafts();
          sendJson(res, result.ok ? 200 : 422, result);
        } catch (err) {
          sendError(res, err);
        }
      });

      const design = createDesignService(root, apply, compile);
      guarded(DEV_DESIGN_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        try {
          const body = await bodyFor<DesignRequest>(DEV_DESIGN_ENDPOINT, req, res);
          if (!body) return;
          const result = await design.handle(body);
          sendJson(res, result.ok ? 200 : 422, result);
        } catch (err) {
          sendError(res, err);
        }
      });

      // Code changes styling can't make: the AI rewrites the file into a plan; writing goes through `apply`.
      guarded(DEV_CODE_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        if (!provider) return sendJson(res, 404, { ok: false, error: "AI is turned off in the Vite plugin options." });
        try {
          const body = await bodyFor<CodeEndpointRequest>(DEV_CODE_ENDPOINT, req, res);
          if (!body) return;
          if (body.action === "write") {
            const result = await writeCodeChange(apply, String(body.planId), compile);
            return sendJson(res, result.ok ? 200 : 409, result);
          }
          if (body.action === "undo" || body.action === "redo") {
            const result = apply.answerStep(body);
            return sendJson(res, result.ok ? 200 : 409, result);
          }
          const result = await suggestCodeChange(root, body, provider, apply);
          sendJson(res, result.ok ? 200 : 422, result);
        } catch (err) {
          sendError(res, err);
        }
      });
      guarded(DEV_APPLY_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        try {
          const body = await bodyFor<ApplyRequest>(DEV_APPLY_ENDPOINT, req, res);
          if (!body) return;
          const result = apply.handle(body);
          sendJson(res, result.ok ? 200 : 409, result);
        } catch (err) {
          sendError(res, err);
        }
      });

      // The code behind the selection, read-only.
      guarded(DEV_SOURCE_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        try {
          const result = readSourceView(root, await readJson<SourceViewRequest>(req));
          sendJson(res, result.ok ? 200 : 404, result);
        } catch (err) {
          sendError(res, err);
        }
      });

      // Editing that code by hand: checked, compiled, undoable. Works with AI off too.
      const editor = createEditor({
        root,
        apply,
        compose,
        compile,
        redraw: async (file) => {
          for (const mod of server.moduleGraph.getModulesByFile(file) ?? []) await server.reloadModule(mod);
        },
      });
      guarded(DEV_EDIT_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        try {
          const body = await bodyFor<EditRequest>(DEV_EDIT_ENDPOINT, req, res, MAX_FILE_BODY);
          if (!body) return;
          const result = await editor.handle(body);
          refreshDrafts();
          sendJson(res, result.ok ? 200 : result.reason === "conflict" ? 409 : 422, result);
        } catch (err) {
          sendError(res, err, { ok: false, reason: "error" });
        }
      });

      // Text kept in language files: found, translated and written there.
      const words = createWordsService(root, apply, provider);
      guarded(DEV_WORDS_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        try {
          const body = await bodyFor<WordsRequest>(DEV_WORDS_ENDPOINT, req, res);
          if (!body) return;
          const result = await words.handle(body);
          sendJson(res, result.ok ? 200 : 422, result);
        } catch (err) {
          sendError(res, err);
        }
      });

      guarded(DEV_REVIEW_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        try {
          const body = await bodyFor<ReviewRequest>(DEV_REVIEW_ENDPOINT, req, res);
          if (!body) return;
          const result = await review.handle(body);
          sendJson(res, result.ok ? 200 : 422, result);
        } catch (err) {
          sendError(res, err);
        }
      });

      // "Open in editor" with a named editor: its own command, so the browser doesn't ask.
      guarded(DEV_OPEN_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        try {
          const body = await bodyFor<OpenRequest>(DEV_OPEN_ENDPOINT, req, res);
          if (!body) return;
          const result = await openInEditor(root, body);
          sendJson(res, result.ok ? 200 : 422, result);
        } catch (err) {
          sendError(res, err);
        }
      });

      // Coding agents: the overlay shares what the user sends; agents connect over MCP.
      const hub = createAgentHub(root);
      const runner = createAgentRunner(root, hub, apply, { compile });
      server.httpServer?.once("close", runner.close);
      guarded(DEV_AGENT_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { ok: false, error: "Cross-origin requests are refused." });
        try {
          const result = runner.handle(await readJson<AgentRequest>(req), isLocal(req));
          sendJson(res, result.ok ? 200 : 400, result);
        } catch (err) {
          sendError(res, err);
        }
      });
      const mcp = createMcpHandler(hub, undefined, options.mcpDesign ? async () => {
        const response = await design.handle({ action: "read" });
        if (!response.ok || !("system" in response)) throw new Error("Project metadata unavailable.");
        return response.system;
      } : undefined);
      guarded(DEV_MCP_ENDPOINT, async (req, res) => {
        // Agents send no Origin; a web page would. Vite's allowedHosts already guards against DNS rebinding.
        if (!isSameOrigin(req)) return sendJson(res, 403, { error: "Cross-origin requests are refused." });
        try {
          const raw = req.method === "POST" ? await readBody(req) : "";
          await mcp(req, res, raw ? JSON.parse(raw) : undefined);
        } catch (err) {
          if (!res.headersSent)
            sendJson(res, err instanceof TooLarge ? 413 : 400, {
              jsonrpc: "2.0",
              error: { code: -32700, message: err instanceof Error ? err.message : "Bad request" },
              id: null,
            });
        }
      });
      server.httpServer?.once("listening", () => {
        const address = server.httpServer?.address();
        const port = address && typeof address === "object" ? address.port : server.config.server.port;
        const base = `http${server.config.server.https ? "s" : ""}://localhost:${port}`;
        if (!("off" in team)) server.config.logger.info(`  \u279c  Point-and-Edit: ${base}${server.config.base ?? "/"}?${ACCESS_PARAM}`);
        if (!token) return server.config.logger.info(`  \u279c  Point-and-Edit MCP: ${base}${DEV_MCP_ENDPOINT}`);
        // From another computer, use this server's network address in place of localhost.
        server.config.logger.info(`  \u279c  Point-and-Edit for other computers: ${base}/?${ACCESS_PARAM}=${token}  (open once in each browser)`);
        server.config.logger.info(`  \u279c  Point-and-Edit MCP: ${base}${DEV_MCP_ENDPOINT}  (from another computer: header Authorization: Bearer ${token})`);
      });

      guarded(DEV_CSS_ENDPOINT, async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST." });
        if (!isSameOrigin(req)) return sendJson(res, 403, { error: "Cross-origin requests are refused." });
        try {
          const { classes } = await readJson<{ classes: string[] }>(req);
          const css = Array.isArray(classes) ? await compileUtilities(classes.slice(0, 100), root) : null;
          sendJson(res, 200, { css });
        } catch (err) {
          sendError(res, err, {});
        }
      });
    },

    // Tailwind watches every file it scans, so saving a draft would reload the whole page and lose
    // what's open on the canvas. The canvas loads a draft's new code itself.
    hotUpdate: {
      order: "pre",
      handler({ file, modules }) {
        if (isDraftFile(config.root, file)) return [];
        if (!madeHere.has(file)) return;
        const graph = this.environment.moduleGraph;
        const kept = withoutReload(modules, () => graph.idToModuleMap.values());
        // Vite only forgets the old code of what it's given.
        if (kept) for (const m of modules) if (!kept.includes(m)) graph.invalidateModule(m);
        return kept;
      },
    },

    resolveId(id) {
      if (id === REACT_PACKAGE && leftOut()) return LEFT_OUT_ID;
    },
    load(id) {
      if (id === LEFT_OUT_ID) return LEFT_OUT;
    },

    async transform(code, id, options) {
      const file = id.split("?")[0];
      if (!JSX_FILE.test(file) || file.includes("/node_modules/")) return null;
      if (!enabled || (config.command === "build" ? !tagInProduction : !isOn())) return null;

      const result = await transformAsync(code, {
        filename: file,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        retainLines: true,
        parserOpts: { plugins: file.endsWith(".tsx") ? ["jsx", "typescript"] : ["jsx"] },
        // Never in a build: only React's development builds are read.
        plugins: [pointEditBabelPlugin(config.root, { components: config.command === "serve" })],
      });
      if (!result?.code) return null;
      const name = path.relative(config.root, file).split(path.sep).join("/");
      // Drafts are loaded by the canvas itself, which knows their versions.
      const note = config.command === "serve" && !options?.ssr && !isDraftFile(config.root, file) ? noteVersion(name, file) : "";
      return { code: result.code + note, map: result.map };
    },

    transformIndexHtml() {
      if (leftOut()) return [];
      const on = isOn();
      const runtime: PointEditRuntimeConfig = {
        enabled: on,
        undoSession: config.command === "serve" ? undoSession : undefined,
        team: team.name,
        abilities: "off" in team ? [] : team.abilities,
        // Never ship a local path in a production build.
        root: config.command === "serve" ? config.root : "",
        repoUrl,
        branch,
        aiEndpoint: config.command === "serve" ? (ai === false ? undefined : DEV_AI_ENDPOINT) : aiEndpoint,
        ai: config.command === "serve" ? answeredBy : undefined,
        tailwind: config.command === "serve" ? usesTailwind(config.root) : undefined,
        cssEndpoint: config.command === "serve" ? DEV_CSS_ENDPOINT : undefined,
        applyEndpoint: config.command === "serve" ? DEV_APPLY_ENDPOINT : undefined,
        agentEndpoint: config.command === "serve" ? DEV_AGENT_ENDPOINT : undefined,
        sourceEndpoint: config.command === "serve" ? DEV_SOURCE_ENDPOINT : undefined,
        editEndpoint: config.command === "serve" ? DEV_EDIT_ENDPOINT : undefined,
        codeEndpoint: config.command === "serve" && ai !== false ? DEV_CODE_ENDPOINT : undefined,
        composeEndpoint: config.command === "serve" && ai !== false ? DEV_COMPOSE_ENDPOINT : undefined,
        designEndpoint: config.command === "serve" ? DEV_DESIGN_ENDPOINT : undefined,
        reviewEndpoint: config.command === "serve" ? DEV_REVIEW_ENDPOINT : undefined,
        wordsEndpoint: config.command === "serve" ? DEV_WORDS_ENDPOINT : undefined,
      };
      return [
        {
          tag: "script",
          children: `window.__POINT_EDIT__=${toInlineJson(runtime)};`,
          injectTo: "head-prepend",
        },
        ...(on && config.command === "serve" ? [{ tag: "script", children: LOADING_NOTE, injectTo: "head-prepend" as const }] : []),
      ];
    },
  };
}
