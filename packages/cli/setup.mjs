import { parse } from "@babel/parser";
import traversal from "@babel/traverse";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const traverse = traversal.default ?? traversal;
export const version = createRequire(import.meta.url)("./package.json").version;
const plugin = "@point-edit/vite-plugin";
const overlay = "@point-edit/react";
/** What setting it up writes: running init is asking for it, and the line shows where it is switched off again. */
const ON = "({ enabled: true })";
const fail = (message) => {
  throw new Error(message);
};

/** How this file is written, since many projects' lint rules turn another style into an error. */
function styleOf(text, imports) {
  const last = imports.at(-1);
  const unit = text.match(/^(\t| +)\S/m)?.[1];
  return {
    quote: last?.source.extra?.raw[0] ?? '"',
    end: last && text[last.end - 1] !== ";" ? "" : ";",
    // A lone space starts the middle line of a block comment.
    unit: unit && unit !== " " ? unit : "  ",
  };
}

function transform(text, file, pkg) {
  const config = pkg === plugin;
  const options = { sourceType: "module", plugins: ["typescript", "jsx"] };
  const ast = parse(text, options);
  const imports = ast.program.body.filter((s) => s.type === "ImportDeclaration" && s.importKind !== "type");
  const existing = imports.find((s) => s.source.value === pkg);
  const binding = existing?.specifiers.find(
    (s) =>
      s.type === "ImportDefaultSpecifier" || (!config && s.imported?.name === "PointEdit" && s.importKind !== "type"),
  );
  if (existing && !binding) fail("Unrecognized import in " + file);
  const name = binding?.local.name ?? (config ? "pointEdit" : "PointEdit");
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const { quote, end, unit } = styleOf(text, imports);
  let result = text;
  const insert = (at, value) => {
    result = result.slice(0, at) + value + result.slice(at);
  };
  if (config) {
    const exported = ast.program.body.find((s) => s.type === "ExportDefaultDeclaration");
    let node = exported?.declaration;
    if (node?.type === "CallExpression" && node.callee.name === "defineConfig") node = node.arguments[0];
    if (node?.type === "ArrowFunctionExpression") node = node.body;
    if (node?.type === "TSSatisfiesExpression") node = node.expression;
    if (node?.type !== "ObjectExpression" || node.properties.some((p) => p.computed || p.type === "SpreadElement"))
      fail("Expected a static default Vite config object in " + file);
    const keys = node.properties.filter((p) => (p.key.name ?? p.key.value) === "plugins");
    if (!keys.length) insert(node.start + 1, nl + unit + "plugins: [" + name + ON + "]," + nl);
    else {
      const list = keys[0].value;
      if (keys.length !== 1 || list?.type !== "ArrayExpression") fail("Expected a literal plugins array in " + file);
      if (binding && list.elements.some((e) => e?.type === "CallExpression" && e.callee.name === name)) return text;
      insert(list.start + 1, name + ON + (list.elements.length ? ", " : ""));
    }
  } else {
    const roots = imports.filter((s) => s.source.value === "react-dom/client").flatMap((s) => s.specifiers);
    const isRoot = (e) =>
      e?.type === "CallExpression" &&
      roots.some((r) =>
        r.type === "ImportSpecifier"
          ? r.imported.name === "createRoot" && e.callee.name === r.local.name
          : e.callee.object?.name === r.local.name && e.callee.property?.name === "createRoot",
      );
    const mounts = [];
    traverse(ast, {
      CallExpression(p) {
        const callee = p.node.callee;
        if (callee.type !== "MemberExpression" || callee.property.name !== "render") return;
        const obj = callee.object;
        const init = obj.type === "Identifier" && p.scope.getBinding(obj.name)?.path.node.init;
        if (isRoot(obj) || isRoot(init)) mounts.push(p);
      },
    });
    if (mounts.length !== 1) fail("Expected one React createRoot(...).render(...) in " + file);
    const mount = mounts[0];
    const arg = mount.node.arguments[0];
    if (!["JSXElement", "JSXFragment"].includes(arg?.type)) fail("Expected JSX inside render() in " + file);
    let mounted = false;
    mount.traverse({
      JSXOpeningElement(p) {
        if (p.node.name.name === name) mounted = true;
      },
    });
    if (binding && mounted) return text;
    if (!binding && (mounted || mount.scope.hasBinding(name))) fail("PointEdit is already in use in " + file);
    const indent = text.slice(text.lastIndexOf("\n", arg.start - 1) + 1, arg.start).match(/^\s*/)[0];
    insert(arg.end, nl + indent + unit + "<" + name + " />" + nl + indent + "</>");
    insert(arg.start, "<>" + nl + indent + unit);
  }
  if (!binding) {
    const at = ast.program.body[0].start;
    insert(at, "import " + (config ? name : "{ PointEdit }") + " from " + quote + pkg + quote + end + nl);
  }
  parse(result, options);
  return result;
}

const locks = {
  npm: ["package-lock.json", "npm-shrinkwrap.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb"],
};
export function plan(root, folder) {
  const at = (file) => path.join(root, file);
  const exists = (file) => fs.existsSync(at(file));
  if (!exists("package.json")) fail("Run from the React app directory containing package.json.");
  const raw = fs.readFileSync(at("package.json"), "utf8");
  const pkg = JSON.parse(raw);
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  for (const dep of ["vite", "react", "react-dom"])
    if (!deps[dep]) fail("Missing " + dep + " in package.json. Use an existing React + Vite app.");
  const managers = Object.keys(locks).filter((m) => locks[m].some(exists));
  const manager = pkg.packageManager?.split("@")[0] ?? managers[0] ?? "npm";
  if (!Object.hasOwn(locks, manager) || managers.some((m) => m !== manager))
    fail("Unknown or conflicting package manager. Check packageManager and lockfiles.");
  const changes = [];
  function change(file, before, after) {
    if (before !== after) changes.push({ file, before, after });
  }
  const configs = ["ts", "js", "mts", "mjs"].map((ext) => "vite.config." + ext).filter(exists);
  if (configs.length > 1 || ["vite.config.cjs", "vite.config.cts"].some(exists)) fail("Use a single ESM Vite config.");
  const config = configs[0] ?? "vite.config.mjs";
  const entries = ["src/main", "src/index", "main", "index"]
    .flatMap((base) => [base + ".tsx", base + ".jsx"])
    .filter(exists);
  if (entries.length !== 1) fail("Expected one main or index .tsx/.jsx entry in src/ or the app root.");
  for (const [file, dep] of [
    [config, plugin],
    [entries[0], overlay],
  ]) {
    if (exists(file) && fs.lstatSync(at(file)).isSymbolicLink()) fail("Configure linked files manually: " + file);
    const before = exists(file) ? fs.readFileSync(at(file), "utf8") : null;
    change(file, before, transform(before ?? "export default {};\n", file, dep));
  }
  let added = false;
  const targets = [[overlay, "dependencies"], [plugin, "devDependencies"]];
  // Both transitive packages must resolve locally before the first registry release.
  if (folder) targets.push(["@point-edit/core", "dependencies"], ["@point-edit/server", "devDependencies"]);
  for (const [dep, field] of targets) {
    const name = dep.slice(1).replace("/", "-") + "-" + version + ".tgz";
    let desired = version;
    if (folder) {
      const tarball = path.resolve(root, folder, name);
      if (!fs.existsSync(tarball)) fail("Missing local package: " + tarball);
      desired = "file:" + path.relative(root, tarball).split(path.sep).join("/");
    }
    const packed = deps[dep]?.startsWith("file:") && path.basename(deps[dep].slice(5)) === name;
    if (deps[dep] && !packed && ![version, "^" + version, "~" + version].includes(deps[dep]))
      fail("Align " + dep + " to " + version + " before running init.");
    if (!deps[dep] || (folder && deps[dep] !== desired)) {
      const section = pkg.dependencies?.[dep] ? "dependencies" : pkg.devDependencies?.[dep] ? "devDependencies" : field;
      (pkg[section] ??= {})[dep] = desired;
      added = true;
    }
  }
  if (added) {
    const indent = raw.match(/\n([ \t]+)"/)?.[1] ?? "  ";
    const nl = raw.includes("\r\n") ? "\r\n" : "\n";
    const json = JSON.stringify(pkg, null, indent).replaceAll("\n", nl);
    change("package.json", raw, json + (raw.endsWith(nl) ? nl : ""));
  }
  const local = createRequire(at("package.json"));
  const missing = [plugin, overlay].filter((dep) => {
    try {
      // Both packages are import-only. CommonJS require.resolve rejects their exports.
      const dir = local.resolve
        .paths(dep)
        .map((base) => path.join(base, dep))
        .find((d) => fs.existsSync(path.join(d, "package.json")));
      if (!dir) return true;
      const installed = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
      return installed.version !== version || !fs.existsSync(path.join(dir, installed.main));
    } catch {
      return true;
    }
  });
  return {
    root,
    changes,
    manager,
    missing,
    locks: locks[manager],
    script: Object.keys(pkg.scripts ?? {}).find((k) => /^vite( |$)/.test(pkg.scripts[k])) ?? "dev",
  };
}

export function apply(plan, install) {
  const { root, changes, locks } = plan;
  const backups = new Map();
  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file) : null);
  for (const { file, before } of changes) {
    const dest = path.join(root, file);
    if ((read(dest)?.toString() ?? null) !== before) fail(file + " changed. Run init again.");
  }
  try {
    for (const { file, after } of changes) {
      const dest = path.join(root, file);
      backups.set(dest, read(dest));
      fs.writeFileSync(dest, after);
    }
    if (install) {
      for (const lock of locks) backups.set(path.join(root, lock), read(path.join(root, lock)));
      install();
    }
  } catch (error) {
    for (const [file, original] of [...backups].reverse()) {
      if (original === null) fs.rmSync(file, { force: true });
      else if (!original.equals(read(file) ?? Buffer.alloc(0))) fs.writeFileSync(file, original);
    }
    throw error;
  }
}

/** Whether the app's Vite config switches it on. True when that can't be told, such as with a variable. */
export function isOn(root) {
  const file = ["js", "mjs", "ts", "mts"].map((e) => path.join(root, "vite.config." + e)).find((f) => fs.existsSync(f));
  if (!file) return false;
  let on = true;
  const ast = parse(fs.readFileSync(file, "utf8"), { sourceType: "module", plugins: ["typescript", "jsx"] });
  const name = ast.program.body.find((s) => s.type === "ImportDeclaration" && s.source.value === plugin)?.specifiers.find((s) => s.type === "ImportDefaultSpecifier")?.local.name;
  traverse(ast, {
    CallExpression({ node }) {
      if (!name || node.callee.name !== name) return;
      const [options] = node.arguments;
      if (!options) on = false;
      else if (options.type === "ObjectExpression" && !options.properties.some((p) => p.type === "SpreadElement")) {
        const value = options.properties.find((p) => (p.key.name ?? p.key.value) === "enabled")?.value;
        on = Boolean(value) && value.value !== false;
      }
    },
  });
  return on;
}
