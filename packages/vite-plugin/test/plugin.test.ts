import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { transformAsync } from "@babel/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const suggestPatch = vi.fn();
vi.mock("@point-edit/server", async (original) => ({
  ...(await original<typeof import("@point-edit/server")>()),
  DEFAULT_MODEL: "default-model",
  usesTailwind: () => false,
  suggestPatch: (...args: unknown[]) => suggestPatch(...args),
  compileUtilities: async () => ".x{}",
  createApplyService: () => ({ handle: () => ({ ok: false, error: "mocked" }) }),
  createReviewService: () => ({ handle: async () => ({ ok: false, error: "mocked" }), noteWrites() {} }),
  openInEditor: async () => ({ ok: false, error: "mocked" }),
  createAgentHub: () => ({ handle: () => ({ ok: true, tasks: [] }) }),
  createAgentRunner: () => ({ handle: () => ({ ok: true, tasks: [] }), close() {} }),
  createMcpHandler: () => async () => {},
  readSourceView: () => ({ ok: false, error: "mocked" }),
  createEditor: () => ({ handle: async () => ({ ok: false, reason: "error", error: "mocked" }) }),
  suggestCodeChange: async () => ({ ok: false, error: "mocked" }),
  writeCodeChange: async () => ({ ok: false, error: "mocked" }),
  createDesignService: () => ({ handle: () => ({ ok: false, error: "mocked" }) }),
  createComposeService: () => ({ handle: async () => ({ ok: false, error: "mocked" }) }),
}));

const { default: pointEdit, pointEditBabelPlugin } = await import("../src/index");

const ROOT = "/project";

async function tag(code: string, filename = `${ROOT}/src/Card.tsx`) {
  const result = await transformAsync(code, {
    filename,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["jsx", "typescript"] },
    plugins: [pointEditBabelPlugin(ROOT)],
  });
  return result!.code!;
}

describe("Babel tagging", () => {
  it("tags HTML elements with file, line, column and component", async () => {
    const out = await tag(`export function Card() {\n  return <div className="p-4">\n    <h2>Hi</h2>\n  </div>;\n}`);
    expect(out).toContain('data-pe-id="src/Card.tsx:2:10:Card"');
    expect(out).toContain('data-pe-id="src/Card.tsx:3:5:Card"');
  });

  it("names arrow components and prefers the PascalCase one", async () => {
    const out = await tag(`const List = () => items.map(function render(i) { return <li>{i}</li>; });`);
    expect(out).toContain(":List\"");
  });

  it("leaves components, Three.js intrinsics and tagged elements alone", async () => {
    const out = await tag(`function S() { return <Canvas><mesh><boxGeometry /></mesh><Button /><p data-pe-id="kept" /></Canvas>; }`);
    expect(out.match(/data-pe-id/g)).toHaveLength(1);
    expect(out).toContain('data-pe-id="kept"');
  });

  it("tags styled HTML elements, however they're written", async () => {
    const styledAs = async (definition: string) =>
      (await tag(`import { styled } from '@linaria/react';\n${definition}\nexport const Card = () => <X>hi</X>;`)).includes("data-pe-id");
    for (const html of [
      "const X = styled.div`color: red;`;",
      "const X = styled.div<{ open: boolean }>`color: red;`;",
      "const X = styled('div')({ color: 'red' });",
      "const X = styled.button.attrs({ type: 'button' })`color: red;`;",
      "const X = styled.div.withConfig({ displayName: 'x' })`color: red;`;",
      "const X = styled(motion.div)`color: red;`;",
      "const Base = styled.div`a: b;`;\nconst X = styled(Base)`color: red;`;",
    ])
      expect(await styledAs(html), html).toBe(true);
    for (const other of [
      "const X = styled(Button)`color: red;`;",
      "const X = styled(Card.Content)`color: red;`;",
      "const X = styled.mesh`color: red;`;",
      "const X = styled(X)`color: red;`;",
      "const X = memo(() => null);",
      "import X from './X';",
    ])
      expect(await styledAs(other), other).toBe(false);
  });

  it("knows styled by another name, and names the component that uses it", async () => {
    const out = await tag(
      `import { styled as css } from '@linaria/react';\nexport const Card = () => {\n  return <Box />;\n};\nconst Box = css.div\`a: b;\`;`,
    );
    expect(out).toContain('data-pe-id="src/Card.tsx:3:10:Card"');
  });

  it("tags motion elements, and no other member expression", async () => {
    const out = await tag(`const A = () => <motion.div><m.span /><Menu.Item /><Ctx.Provider /><motion.mesh /></motion.div>;`);
    expect(out.match(/data-pe-id/g)).toHaveLength(2);
  });

  it("skips files outside the project root", async () => {
    const out = await tag(`function A() { return <div />; }`, "/elsewhere/packages/ui/A.tsx");
    expect(out).not.toContain("data-pe-id");
  });

  it("skips files in node_modules", async () => {
    const out = await tag(`function A() { return <div />; }`, `${ROOT}/node_modules/lib/A.tsx`);
    expect(out).not.toContain("data-pe-id");
  });
});

describe("Babel notes for components", () => {
  const noted = async (code: string, filename = `${ROOT}/src/Form.tsx`) =>
    (await transformAsync(code, {
      filename,
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ["jsx", "typescript"] },
      plugins: [[pointEditBabelPlugin(ROOT, { components: true })]],
    }))!.code!;

  it("keeps a component's line beside it, and gives it no prop", async () => {
    const out = await noted(`export const Form = () => (\n  <Card icon={<Menu.Item />} right=<Icon />>\n    <Button color="blue">Save</Button>\n    <p>Hi</p>\n  </Card>\n);`);
    expect(out).toContain('{__peNote(<Button color="blue">Save</Button>, "src/Form.tsx:3:5:Form", "Button")}');
    expect(out).toContain('icon={__peNote(<Menu.Item />, "src/Form.tsx:2:15:Form", "Menu.Item")}');
    expect(out).toContain('right={__peNote(<Icon />, "src/Form.tsx:2:36:Form", "Icon")}');
    expect(out).toContain('<p data-pe-id="src/Form.tsx:4:5:Form">');
    expect(out.match(/function __peNote/g)).toHaveLength(1);
  });

  it("hands the same element back and notes it by its props", async () => {
    const out = await noted(`const x = 1;\nconst F = () => <A />;`);
    const element = { props: {} };
    const store: { __POINT_EDIT_NOTES__?: { at: WeakMap<object, unknown> } } = globalThis as never;
    const note = new Function(`${out.slice(out.indexOf("function __peNote"))}; return __peNote;`)();
    expect(note(element, "a:1:1:A", "A")).toBe(element);
    expect(store.__POINT_EDIT_NOTES__!.at.get(element.props)).toEqual({ id: "a:1:1:A", tag: "A" });
    expect(note(null, "a:1:1:A", "A")).toBeNull();
    delete store.__POINT_EDIT_NOTES__;
  });

  it("lets a part that shows on a condition be looked at without it", async () => {
    const out = await noted(`export const A = ({ on, x }) => (\n  <div>\n    {on && <p>{x.y}</p>}\n    {on || <b />}\n    {on && x}\n  </div>\n);`);
    expect(out).toContain('{__peShow("src/Form.tsx:3:12", on, () => <p data-pe-id="src/Form.tsx:3:12:A">{x.y}</p>)}');
    expect(out).toContain("{on ||");
    expect(out).toContain("{on && x}");
    expect(out.match(/function __peShow/g)).toHaveLength(1);
    expect(await noted("export async function A() { return <i>{ok && <p>{await go()}</p>}</i>; }")).not.toContain("__peShow");
    const show = new Function(`${out.slice(out.indexOf("function __peShow"))}; return __peShow;`)();
    const world = globalThis as Record<string, unknown>;
    const breaks = () => {
      throw new Error("not there yet");
    };
    expect([show("a", 0, () => 1), show("a", "x", () => 1)]).toEqual([0, 1]);
    world.__POINT_EDIT_SHOWN__ = { a: true, b: false };
    expect([show("a", false, () => 1), show("b", true, () => 1), show("a", false, breaks), show("c", null, () => 1)]).toEqual([1, false, false, null]);
    delete world.__POINT_EDIT_SHOWN__;
  });

  it("leaves plain tags, fragments, other files and compiled text alone", async () => {
    for (const code of [
      `const A = () => <><p>Hi</p></>;`,
      `const A = () => <Fragment key="1"><p /></Fragment>;`,
      `const A = () => <React.Fragment><p /></React.Fragment>;`,
      `const A = () => <motion.div />;`,
      `const X = styled.div\`a: b;\`;\nconst A = () => <X />;`,
    ])
      expect(await noted(code), code).not.toContain("__peNote");
    expect(await noted(`const A = () => <Button />;`, "/elsewhere/ui/A.tsx")).not.toContain("__peNote");
    expect(await noted(`const A = () => <Button />;`, `${ROOT}/node_modules/ui/A.tsx`)).not.toContain("__peNote");
    // Lingui numbers the tags inside Trans when it compiles it.
    const macro = await noted(`import { Trans } from "@lingui/react/macro";\nconst A = () => <Trans>Read <Link>this</Link></Trans>;`);
    expect(macro).toContain("Read <Link>this</Link>");
  });

  it("leaves notes on the dev server only, never in a build", async () => {
    const run = async (command: "serve" | "build", options = {}) => {
      const plugin = pointEdit({ enabled: true, ...options });
      (plugin.configResolved as (c: unknown) => void)({ command, root: ROOT, mode: "test", envDir: os.tmpdir() });
      const result = await (plugin.transform as (c: string, id: string) => Promise<{ code: string } | null>)(`const A = () => <div><Button /></div>;`, `${ROOT}/src/A.tsx`);
      return result?.code ?? "";
    };
    expect(await run("serve")).toContain("__peNote(<Button />");
    expect(await run("build")).toBe("");
    const tagged = await run("build", { tagInProduction: true, production: true });
    expect(tagged).toContain("data-pe-id");
    expect(tagged).not.toContain("__peNote");
  });
});

type Middleware = (req: PassThrough & Record<string, unknown>, res: FakeResponse) => Promise<void> | void;
type FakeResponse = { statusCode: number; body: string; setHeader: () => void; end: (b: string) => void };

let tmp: string;
const TOKEN = "test-token-0123456789abcdef";
const routes = new Map<string, Middleware>();

function startPlugin(options: Parameters<typeof pointEdit>[0] = {}) {
  routes.clear();
  const plugin = pointEdit({ enabled: true, ...options });
  const server = {
    config: { root: tmp, mode: "development", envDir: tmp },
    // Route-less middleware (the unlock link) isn't an endpoint.
    watcher: { on: () => {}, emit: () => {} },
    middlewares: { use: (route: string, fn: Middleware) => typeof route === "string" && routes.set(route, fn) },
  };
  (plugin.configureServer as (s: unknown) => void)(server);
}

async function call(route: string, body: unknown, headers: Record<string, string> = {}, method = "POST", from = "127.0.0.1") {
  const req = Object.assign(new PassThrough(), { method, headers: { host: "localhost:5180", ...headers }, socket: { remoteAddress: from } });
  const res: FakeResponse = { statusCode: 0, body: "", setHeader() {}, end(b) { this.body = b; } };
  const done = routes.get(route)!(req, res);
  req.end(typeof body === "string" ? body : JSON.stringify(body));
  await done;
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pe-plugin-")));
  fs.mkdirSync(path.join(tmp, "src"));
  fs.writeFileSync(path.join(tmp, ".env.local"), `POINT_EDIT_TOKEN=${TOKEN}\n`);
  fs.writeFileSync(path.join(tmp, "src/Card.tsx"), Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n"));
  fs.writeFileSync(path.join(path.dirname(tmp), "pe-secret.txt"), "secret");
});
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(path.join(path.dirname(tmp), "pe-secret.txt"), { force: true });
});
beforeEach(() => {
  suggestPatch.mockReset();
  suggestPatch.mockResolvedValue({ ok: true, patch: { summary: "x", ops: [], note: "" }, model: "m" });
});

describe("dev AI endpoint", () => {
  const context = { request: "x", tag: "div", classes: [], file: "src/Card.tsx", line: 50 };

  it("adds a numbered source snippet read from disk", async () => {
    startPlugin({ ai: { apiKey: "k" } });
    const { status } = await call("/__point-edit/ai", { context });
    expect(status).toBe(200);
    const sent = suggestPatch.mock.calls[0][0];
    expect(sent.sourceSnippet).toContain("  50| line 50");
    expect(sent.sourceSnippet.split("\n")).toHaveLength(81);
    expect(suggestPatch.mock.calls[0][1]).toMatchObject({ apiKey: "k" });
  });

  it("never reads files outside the project", async () => {
    startPlugin({ ai: { apiKey: "k" } });
    await call("/__point-edit/ai", { context: { ...context, file: "../pe-secret.txt", line: 1 } });
    await call("/__point-edit/ai", { context: { ...context, file: path.join(path.dirname(tmp), "pe-secret.txt"), line: 1 } });
    fs.symlinkSync(path.join(path.dirname(tmp), "pe-secret.txt"), path.join(tmp, "src/Link.tsx"));
    await call("/__point-edit/ai", { context: { ...context, file: "src/Link.tsx", line: 1 } });
    expect(suggestPatch).toHaveBeenCalledTimes(3);
    for (const [sent] of suggestPatch.mock.calls) expect(sent.sourceSnippet).toBeUndefined();
  });

  it("refuses cross-origin requests but allows the app and tools without an Origin", async () => {
    startPlugin({ ai: { apiKey: "k" } });
    expect((await call("/__point-edit/ai", { context }, { origin: "https://evil.test" })).status).toBe(403);
    expect((await call("/__point-edit/css", { classes: ["p-4"] }, { origin: "https://evil.test" })).status).toBe(403);
    expect((await call("/__point-edit/apply", { action: "plan", edits: [] }, { origin: "https://evil.test" })).status).toBe(403);
    expect((await call("/__point-edit/ai", { context }, { origin: "http://localhost:5180" })).status).toBe(200);
    expect(suggestPatch).toHaveBeenCalledTimes(1);
  });

  it("answers 404 when AI is turned off, 405 for GET and 400 for bad JSON", async () => {
    startPlugin({ ai: false });
    expect((await call("/__point-edit/ai", { context })).status).toBe(404);
    startPlugin({ ai: { apiKey: "k" } });
    expect((await call("/__point-edit/ai", "", {}, "GET")).status).toBe(405);
    expect((await call("/__point-edit/ai", "{oops")).status).toBe(400);
  });

  it("says when a request is too large, on every endpoint", async () => {
    startPlugin({ ai: { apiKey: "k" } });
    expect(routes.size).toBe(14);
    for (const route of [...routes.keys()].filter((r) => !r.endsWith("/session"))) {
      const { status, json } = await call(route, "a".repeat(2 * 1024 * 1024 + 1));
      expect([route, status]).toEqual([route, 413]);
      expect(JSON.stringify(json)).toContain(route.endsWith("/edit") ? "the limit is 2 MB" : "the limit is 64 KB");
    }
  });
});

describe("runtime config", () => {
  const html = (command: "serve" | "build", options = {}) => {
    const plugin = pointEdit({ enabled: true, repoUrl: "https://github.com/me/app", ...options });
    (plugin.configResolved as (c: unknown) => void)({ command, root: "/secret/path" });
    const [script] = (plugin.transformIndexHtml as () => { children: string }[])();
    return JSON.parse(script.children.replace(/^window.__POINT_EDIT__=|;$/g, ""));
  };

  it("never ships the local path or dev endpoints in a build", () => {
    expect(html("build", { production: true })).toEqual({
      enabled: true,
      team: "developer",
      abilities: ["preview", "text", "style", "canvas", "design", "code:read", "code", "agent", "review"],
      root: "",
      repoUrl: "https://github.com/me/app",
      branch: "main",
    });
    expect(html("build", { production: true, aiEndpoint: "/api/point-edit" }).aiEndpoint).toBe("/api/point-edit");
    expect(html("serve")).toMatchObject({
      root: "/secret/path",
      aiEndpoint: "/__point-edit/ai",
      cssEndpoint: "/__point-edit/css",
      applyEndpoint: "/__point-edit/apply",
      agentEndpoint: "/__point-edit/agent",
      sourceEndpoint: "/__point-edit/source",
      codeEndpoint: "/__point-edit/code", composeEndpoint: "/__point-edit/compose",
      designEndpoint: "/__point-edit/design",
    });
  });

  it("is off in production builds unless `production` is set, and off everywhere with enabled: false", () => {
    expect(html("serve").enabled).toBe(true);
    expect(html("build", { production: true })).toMatchObject({ enabled: true, root: "" });
    expect(html("serve", { enabled: false }).enabled).toBe(false);
  });

  it("leaves Dev Mode out of a build where it's off, page script included", () => {
    const resolved = (command: "serve" | "build", options = {}) => {
      const plugin = pointEdit({ enabled: true, ...options });
      (plugin.configResolved as (c: unknown) => void)({ command, root: "/" });
      return {
        id: (plugin.resolveId as (id: string) => string | undefined)("@point-edit/react"),
        other: (plugin.resolveId as (id: string) => string | undefined)("react"),
        tags: (plugin.transformIndexHtml as () => unknown[])().length,
        code: (id: string) => (plugin.load as (id: string) => string | undefined)(id),
      };
    };
    for (const options of [{}, { production: true, enabled: false }, { production: true, team: "product", teams: { product: false as const } }]) {
      const off = resolved("build", options);
      expect(off.id).toBeTruthy();
      expect(off.other).toBeUndefined();
      expect(off.tags).toBe(0);
      expect(off.code(off.id!)).toContain("export default PointEdit");
    }
    for (const on of [resolved("build", { production: true }), resolved("serve"), resolved("serve", { enabled: false })]) {
      expect(on.id).toBeUndefined();
      expect(on.tags).toBeGreaterThan(0);
    }
  });

  it("says which team it's for and what that team may do; a team turned off or unknown is off", () => {
    expect(html("serve", { team: "Design" })).toMatchObject({
      enabled: true,
      team: "design",
      abilities: ["preview", "text", "style", "canvas", "design", "code:read", "review"],
    });
    expect(html("serve", { team: "marketing", teams: { marketing: ["preview", "text"] } })).toMatchObject({ enabled: true, abilities: ["preview", "text"] });
    expect(html("serve", { team: "product", teams: { product: false } })).toMatchObject({ enabled: false, abilities: [] });
    expect(html("serve", { team: "sales" }).enabled).toBe(false);
  });

  it("is off until it's switched on: no marks, no endpoints, nothing in a build, and one line that says how", async () => {
    const at = (options: Parameters<typeof pointEdit>[0], command: "serve" | "build" = "serve") => {
      const said: string[] = [];
      const log = (line: string) => void said.push(line);
      const used: unknown[] = [];
      const plugin = pointEdit(options);
      const config = { command, root: ROOT, mode: "development", envDir: os.tmpdir(), base: "/", server: {}, logger: { info: log, warn: log } };
      (plugin.configResolved as (c: unknown) => void)(config);
      if (command === "serve")
        (plugin.configureServer as (s: unknown) => void)({
          config,
          watcher: { on: () => {} },
          middlewares: { use: (...a: unknown[]) => used.push(a) },
          httpServer: { once: (_: string, go: () => void) => go(), address: () => ({ port: 5173 }) },
        });
      const tags = (plugin.transformIndexHtml as () => { children: string }[])();
      const code = (plugin.transform as (c: string, id: string) => Promise<unknown>)("const A = () => <div />;", `${ROOT}/src/A.tsx`);
      return { said: said.join("\n"), used: used.length, enabled: tags[0]?.children.includes('"enabled":true') ?? false, code };
    };
    for (const options of [undefined, {}, { network: true, tagInProduction: true }]) {
      const off = at(options);
      expect(off).toMatchObject({ used: 0, enabled: false });
      expect(off.said).toContain("pointEdit({ enabled: true })");
      expect(await off.code).toBeNull();
      expect(await at(options, "build").code).toBeNull();
    }
    expect(at({ enabled: false })).toMatchObject({ used: 0, said: "" });
    expect(at({ production: true }, "build").said).toContain("needs enabled: true");
    const on = at({ enabled: true });
    expect(on.enabled).toBe(true);
    expect(on.used).toBeGreaterThan(5);
    expect(on.said).toContain("http://localhost:5173/?pointedit");
    expect(await on.code).not.toBeNull();
  });

  it("escapes < so the inline script can't be broken out of", () => {
    const plugin = pointEdit({ enabled: true, production: true, repoUrl: "</script><script>alert(1)</script>" });
    (plugin.configResolved as (c: unknown) => void)({ command: "build", root: "/" });
    const [script] = (plugin.transformIndexHtml as () => { children: string }[])();
    expect(script.children).not.toContain("</script>");
  });

  it("does not tag production builds unless asked", async () => {
    const plugin = pointEdit({ enabled: true });
    (plugin.configResolved as (c: unknown) => void)({ command: "build", root: ROOT });
    const transform = plugin.transform as (code: string, id: string) => Promise<unknown>;
    expect(await transform("const A = () => <div />;", `${ROOT}/src/A.tsx`)).toBeNull();
  });

  it("tags the dev server's pages only while Dev Mode is on", async () => {
    const tagged = async (command: "serve" | "build", options: Parameters<typeof pointEdit>[0]) => {
      const plugin = pointEdit({ enabled: true, ...options });
      (plugin.configResolved as (c: unknown) => void)({ command, root: ROOT });
      const transform = plugin.transform as (code: string, id: string) => Promise<{ code: string } | null>;
      return Boolean((await transform("const A = () => <div />;", `${ROOT}/src/A.tsx`))?.code.includes("data-pe-id"));
    };
    expect(await tagged("serve", {})).toBe(true);
    expect(await tagged("serve", { enabled: false })).toBe(false);
    expect(await tagged("serve", { team: "product", teams: { product: false } })).toBe(false);
    expect(await tagged("build", { tagInProduction: true })).toBe(true);
    expect(await tagged("build", { tagInProduction: true, enabled: false })).toBe(false);
  });
});

describe("requests that aren't a JSON object", () => {
  it("get an answer from every endpoint", async () => {
    startPlugin();
    for (const route of ["ai", "css", "apply", "agent", "edit", "compose", "design", "code", "review", "source", "open"])
      for (const body of ["null", "[]", "7", '"x"', "{", ""]) {
        const { status, json } = await call(`/__point-edit/${route}`, body);
        expect([route, body, status]).toEqual([route, body, 400]);
        expect(json.error).toMatch(/^The request (isn't valid JSON|must be a JSON object)\.$/);
      }
  });
});

describe("access", () => {
  const LAN = "192.168.1.20";
  it("lets in only this computer by default, with no token", async () => {
    startPlugin();
    expect(await call("/__point-edit/session", {}, {}, "GET")).toEqual({ status: 200, json: { ok: true, team: "developer" } });
    for (const route of ["/__point-edit/session", "/__point-edit/edit", "/__point-edit/apply", "/__point-edit/mcp"]) {
      // Another computer, even with a token, a host name that isn't local, or a proxy or tunnel in between.
      expect((await call(route, {}, { authorization: `Bearer ${TOKEN}` }, "POST", LAN)).status).toBe(403);
      expect((await call(route, {}, { host: "my-app.ngrok.app" })).status).toBe(403);
      expect((await call(route, {}, { "x-forwarded-for": "203.0.113.9" })).status).toBe(403);
    }
    expect((await call("/__point-edit/session", {}, { host: "[::1]:5180" }, "GET", "::1")).status).toBe(200);
    expect((await call("/__point-edit/session", {}, {}, "GET", LAN)).json.error).toContain("network: true");
  });

  it("with network on, other computers need the token, by header or cookie", async () => {
    startPlugin({ network: true });
    expect(await call("/__point-edit/session", {}, {}, "GET")).toEqual({ status: 200, json: { ok: true, team: "developer", token: TOKEN } });
    expect((await call("/__point-edit/edit", {}, {}, "POST", LAN)).status).toBe(403);
    expect((await call("/__point-edit/edit", {}, { authorization: "Bearer wrong" }, "POST", LAN)).status).toBe(403);
    expect((await call("/__point-edit/session", {}, { authorization: `Bearer ${TOKEN}` }, "GET", LAN)).status).toBe(200);
    expect((await call("/__point-edit/session", {}, { cookie: `x=1; pe_access_5180=${TOKEN}` }, "GET", LAN)).status).toBe(200);
    // A damaged cookie is refused like a wrong one.
    expect((await call("/__point-edit/session", {}, { cookie: "pe_access_5180=%E0%A4%A" }, "GET", LAN)).status).toBe(403);
    // A cookie for another dev server's port doesn't count.
    expect((await call("/__point-edit/session", {}, { cookie: `pe_access_3000=${TOKEN}` }, "GET", LAN)).status).toBe(403);
  });

  it("the unlock link sets the cookie and drops the token from the address", async () => {
    const { unlockByLink } = await import("../src/access");
    const res = { statusCode: 0, headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v; }, end() {} };
    const req = (url: string) => ({ method: "GET", url, headers: { host: "localhost:5180" } }) as never;
    expect(unlockByLink(req(`/settings?tab=2&pointedit=${TOKEN}#top`), res as never, TOKEN)).toBe(true);
    expect(res.statusCode).toBe(302);
    expect(res.headers.Location).toBe("/settings?pointedit&tab=2#top");
    expect(res.headers["Set-Cookie"]).toMatch(new RegExp(`^pe_access_5180=${TOKEN}; Path=/; HttpOnly; SameSite=Strict`));
    expect(unlockByLink(req("/?pointedit=wrong"), res as never, TOKEN)).toBe(false);
    expect(unlockByLink(req("/?pointedit"), res as never, TOKEN)).toBe(false);
  });

  it("makes a token once and keeps it, unless POINT_EDIT_TOKEN is set", async () => {
    const { accessToken } = await import("../src/access");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pe-token-"));
    const made = accessToken(dir);
    expect(made.length).toBeGreaterThanOrEqual(32);
    expect(accessToken(dir)).toBe(made);
    expect(fs.statSync(path.join(dir, "node_modules/.cache/point-edit/token")).mode & 0o077).toBe(0);
    expect(accessToken(dir, " mine ")).toBe("mine");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("teams", () => {
  it("the dev server refuses what the team may not do, and allows the rest", async () => {
    startPlugin({ team: "product", ai: { apiKey: "k" } });
    const refused = async (route: string, body: unknown) => (await call(route, body)).json.error as string | undefined;
    // Past the team check, the mocked services answer (or fail on the fake server): either way, not refused.
    const ALLOWED = expect.not.stringContaining("team can't");
    // Product: AI previews and text, nothing else.
    expect(await refused("/__point-edit/apply", { action: "plan", edits: [{ ops: [{ op: "addClass", classes: ["p-2"] }] }] })).toBe(
      "The Product team can't change styles in the code. Keep the change and send it for review: a developer makes it.",
    );
    expect(await refused("/__point-edit/apply", { action: "plan", edits: [{ ops: [{ op: "setText", text: "Hi" }] }] })).toEqual(ALLOWED);
    expect(await refused("/__point-edit/edit", { action: "part", edit: { do: "text", from: "a", to: "b" } })).toEqual(ALLOWED);
    expect(await refused("/__point-edit/words", { action: "write", changes: [] })).toEqual(ALLOWED);
    expect(await refused("/__point-edit/edit", { action: "part", edit: { do: "duplicate" } })).toContain("can't edit parts on the canvas");
    expect(await refused("/__point-edit/edit", { action: "settings", target: { file: "src/Card.tsx", line: 1, column: 1 } })).toContain("can't edit parts on the canvas");
    for (const action of ["data", "form", "redraw", "pages", "page-facts", "items", "item-lists"]) expect(await refused("/__point-edit/edit", { action, target: { file: "src/Card.tsx", line: 1, column: 1 } })).toContain("can't edit parts on the canvas");
    expect(await refused("/__point-edit/edit", { action: "actions", target: { file: "src/Card.tsx", line: 1, column: 1 } })).toContain("can't edit parts on the canvas");
    expect(await refused("/__point-edit/edit", { action: "open", file: "src/Card.tsx" })).toContain("can't see the code");
    expect(await refused("/__point-edit/source", { file: "src/Card.tsx", line: 1, column: 1 })).toContain("can't see the code");
    expect(await refused("/__point-edit/code", { request: "x" })).toContain("can't edit code");
    expect(await refused("/__point-edit/design", { action: "plan", change: {} })).toContain("can't change the design system");
    expect(await refused("/__point-edit/design", { action: "read" })).toEqual(ALLOWED);
    expect(await refused("/__point-edit/agent", { action: "poll" })).toContain("can't send changes to a coding agent");
    expect(await refused("/__point-edit/review", { action: "look" })).toEqual(ALLOWED);
    expect((await call("/__point-edit/ai", { context: { request: "x", tag: "div", classes: [] } })).status).toBe(200);
    // Undoing your own writes is always allowed.
    expect(await refused("/__point-edit/edit", { action: "undo", applyId: "x" })).toEqual(ALLOWED);

    startPlugin({ team: "copy", teams: { copy: ["preview"] }, ai: { apiKey: "k" } });
    expect(await refused("/__point-edit/words", { action: "write", changes: [] })).toContain("can't change text in the code");
    expect(await refused("/__point-edit/words", { action: "undo", applyId: "x" })).toEqual(ALLOWED);

    startPlugin({ team: "design", ai: { apiKey: "k" } });
    expect(await refused("/__point-edit/edit", { action: "part", edit: { do: "duplicate" } })).toEqual(ALLOWED);
    expect(await refused("/__point-edit/edit", { action: "part", edit: { do: "delete", component: { file: "a", name: "A" } } })).toContain("can't edit code");
    expect(await refused("/__point-edit/compose", { action: "page-delete", address: "/about" })).toContain("can't edit code");
    expect(await refused("/__point-edit/compose", { action: "page-address", address: "/about", to: "/team" })).toEqual(ALLOWED);
    expect(await refused("/__point-edit/edit", { action: "save", file: "src/Card.tsx", revision: "r", code: "" })).toContain("can't edit code");
    expect(await refused("/__point-edit/source", { file: "src/Card.tsx", line: 1, column: 1 })).toEqual(ALLOWED);
  });

  it("reads the team from POINT_EDIT_TEAM in .env.local", async () => {
    const env = path.join(tmp, ".env.local");
    const before = fs.readFileSync(env, "utf8");
    fs.writeFileSync(env, `${before}POINT_EDIT_TEAM=product\n`);
    try {
      startPlugin();
      expect((await call("/__point-edit/session", {}, {}, "GET")).json.team).toBe("product");
    } finally {
      fs.writeFileSync(env, before);
    }
  });

  it("a team that's off, or unknown, gets nothing", async () => {
    startPlugin({ team: "product", teams: { product: false } });
    expect((await call("/__point-edit/design", { action: "read" })).json.error).toBe("Dev Mode is off for the product team in this project.");
    startPlugin({ team: "sales" });
    expect((await call("/__point-edit/apply", { action: "look", at: [] })).json.error).toContain('There\'s no team called "sales"');
    // The session still answers, so the page can say why.
    expect((await call("/__point-edit/session", {}, {}, "GET")).status).toBe(200);
  });
});
