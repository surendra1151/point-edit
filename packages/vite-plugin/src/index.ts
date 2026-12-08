import path from "node:path";
import { transformAsync, type NodePath, type PluginObj, type types as BabelTypes } from "@babel/core";
import type { Plugin, ResolvedConfig } from "vite";

/**
 * @point-edit/vite-plugin
 *
 * Stamps every HTML JSX element with `data-pe-id="<file>:<line>:<column>:<Component>"`
 * so the Point-and-Edit overlay can map any DOM node back to its source, even
 * on production builds where React strips component names and source info.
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
  /** Tag elements in production builds too. Default: true. */
  tagInProduction?: boolean;
};

/** Shape of `window.__POINT_EDIT__`, read by @point-edit/react. */
export type PointEditRuntimeConfig = {
  /** Absolute project root in dev (for editor URL schemes); "" in production. */
  root: string;
  repoUrl?: string;
  branch: string;
};

// Only real HTML tags (plus the <svg> root). Lowercase JSX inside a React Three
// Fiber <Canvas> (mesh, group, line, audio, source, …) are Three.js objects, and
// a dashed prop on them is treated as a nested property path, so any name that
// could be a Three.js intrinsic is left out.
const HTML_TAGS = new Set([
  "a", "abbr", "address", "article", "aside", "b", "bdi", "bdo", "blockquote",
  "body", "button", "canvas", "caption", "cite", "code", "col", "colgroup",
  "data", "datalist", "dd", "del", "details", "dfn", "dialog", "div", "dl", "dt",
  "em", "embed", "fieldset", "figcaption", "figure", "footer", "form", "h1",
  "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "i", "iframe", "img",
  "input", "ins", "kbd", "label", "legend", "li", "main", "map", "mark", "menu",
  "meter", "nav", "object", "ol", "optgroup", "option", "output", "p",
  "picture", "pre", "progress", "q", "rp", "rt", "ruby", "s", "samp", "search",
  "section", "select", "small", "span", "strong", "sub", "summary", "sup",
  "table", "tbody", "td", "textarea", "tfoot", "th", "thead", "time", "tr", "u",
  "ul", "var", "video", "svg",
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

/** The Babel visitor, exported for setups that run their own Babel pipeline. */
export function pointEditBabelPlugin(root: string) {
  return ({ types: t }: { types: typeof BabelTypes }): PluginObj => ({
    name: "point-edit-source",
    visitor: {
      JSXOpeningElement(p, state) {
        const filename = state.filename;
        if (!filename || filename.includes("node_modules")) return;

        const nameNode = p.node.name;
        if (!t.isJSXIdentifier(nameNode) || !HTML_TAGS.has(nameNode.name)) return;

        const alreadyTagged = p.node.attributes.some(
          (a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: PE_ATTR }),
        );
        if (alreadyTagged || !p.node.loc) return;

        const file = path.relative(root, filename).split(path.sep).join("/");
        const component =
          enclosingComponentName(p, t) ?? path.basename(filename).replace(/\.\w+$/, "");
        const { line, column } = p.node.loc.start;

        p.node.attributes.push(
          t.jsxAttribute(
            t.jsxIdentifier(PE_ATTR),
            t.stringLiteral(`${file}:${line}:${column + 1}:${component}`),
          ),
        );
      },
    },
  });
}

/** Safe to embed in an inline <script>. */
const toInlineJson = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

export default function pointEdit(options: PointEditOptions = {}): Plugin {
  const { repoUrl, branch = "main", tagInProduction = true } = options;
  let config: ResolvedConfig;

  return {
    name: "point-edit",
    enforce: "pre",

    configResolved(resolved) {
      config = resolved;
    },

    async transform(code, id) {
      const file = id.split("?")[0];
      if (!JSX_FILE.test(file) || file.includes("/node_modules/")) return null;
      if (config.command === "build" && !tagInProduction) return null;

      const result = await transformAsync(code, {
        filename: file,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        retainLines: true,
        parserOpts: { plugins: file.endsWith(".tsx") ? ["jsx", "typescript"] : ["jsx"] },
        plugins: [pointEditBabelPlugin(config.root)],
      });
      if (!result?.code) return null;
      return { code: result.code, map: result.map };
    },

    transformIndexHtml() {
      const runtime: PointEditRuntimeConfig = {
        // Never ship a local path in a production build.
        root: config.command === "serve" ? config.root : "",
        repoUrl,
        branch,
      };
      return [
        {
          tag: "script",
          children: `window.__POINT_EDIT__=${toInlineJson(runtime)};`,
          injectTo: "head-prepend",
        },
      ];
    },
  };
}
