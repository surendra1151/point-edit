import { classCandidates, compilePage } from "../tailwind.js";
import { projectKits } from "../design/kits.js";
import { readAppTheme } from "../design/theme.js";
import { findWrapper, type Wrapper } from "../design/wrapper.js";
import { aliased, readAliases } from "../code/aliases.js";
import { fileAt } from "../code/checks.js";
import { checkClose, opensOver, checkPopups, opensList, checkRemoval, checkStart, checkToggles, promisesRemoval, startingTexts, checkConfirmation, checkTotal, checkUndo, pressEverything, promisesConfirmation, promisesTotal, promisesUndo } from "./behavior.js";
import { wiring } from "./wiring.js";
import { interact } from "./interact.js";
import type { Finding, Fresh } from "./observer.js";
import { checkRecovery, runCheck, type PlanCheck, type Trail } from "./plan.js";
import { readMap, runtimeProblem } from "./runtime.js";
import fs from "node:fs";
import path from "node:path";
import { build, type Loader, type Plugin } from "esbuild";
import { chromium, type Page } from "playwright";
import type { CodeCheck } from "@point-edit/core";

const sizes = [[390, 844], [720, 900], [768, 1024], [1440, 900]];

const HOME = "http://localhost/";
/** Dialogs and menus are often drawn beside the app, at the end of the page. The frame is the page, so they count too. */
const ROOT = "[data-frame] > pe-root";
const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; form-action 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:"><body data-frame><pe-root></pe-root></body>`;
const ASSETS: Record<string, Loader> = Object.fromEntries([".woff", ".woff2", ".ttf", ".otf", ".eot", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif"].map(e => [e, "dataurl"]));

/**
 * Puts styles or code in the page. Playwright's own way for it fails when anything is blocked at that moment, and here
 * everything from outside is: a project with a font file of its own would be turned down at random.
 */
const add = (page: Page, tag: "style" | "script", content: string) => page.evaluate(([tag, content]) => {
  document.head.appendChild(Object.assign(document.createElement(tag), { textContent: content }));
}, [tag, content]);

type Wrap = { imports: string; around: (inner: string) => string; plugin: Plugin; note?: string; failed?: boolean };
const wraps = new Map<string, Promise<boolean>>();

function wrapWith(modules: Wrapper["modules"], root: string, note?: string, failed?: boolean): Wrap {
  const aliases = readAliases(root);
  return {
    imports: modules.map((_, i) => `import Wrap${i} from "point-edit:wrapper/${i}";`).join("\n"),
    around: inner => modules.reduceRight((all, _, i) => `<Wrap${i}>${all}</Wrap${i}>`, inner),
    plugin: { name: "wrapper", setup(builder) {
      builder.onResolve({ filter: /^point-edit:wrapper\// }, args => ({ path: args.path.split("/").at(-1)!, namespace: "wrapper" }));
      builder.onLoad({ filter: /.*/, namespace: "wrapper" }, args => ({ contents: modules[Number(args.path)].code, loader: "tsx", resolveDir: modules[Number(args.path)].dir }));
      builder.onResolve({ filter: /^[^.]/ }, args => {
        const file = args.namespace === "wrapper" && aliased(aliases, args.path).map(base => fileAt(base)).find(Boolean);
        return file ? { path: file } : undefined;
      });
    } },
    ...(note && { note }), ...(failed && { failed }),
  };
}

/** What the app wraps itself in, if that works on its own here. Some need a sign-in or live data. */
async function workingWrapper(root: string, kits: string[]): Promise<Wrap> {
  const { modules, missing } = findWrapper(root, kits);
  if (!modules.length) return wrapWith([], root);
  const wrap = wrapWith(modules, root, missing.length ? `drawn without the app's ${missing.join(" and ")}, which is only known while it runs` : undefined);
  const key = JSON.stringify([root, modules]);
  const works = wraps.get(key) ?? tryWrapper(root, wrap);
  wraps.set(key, works);
  return await works.catch(() => (wraps.delete(key), false)) ? wrap : wrapWith([], root, "drawn without the app's theme, which couldn't be used on its own", true);
}

async function tryWrapper(root: string, wrap: Wrap): Promise<boolean> {
  const bundle = await build({
    absWorkingDir: root, write: false, bundle: true, platform: "browser", jsx: "automatic", outdir: "out", logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' }, loader: ASSETS, plugins: [wrap.plugin],
    stdin: { resolveDir: root, loader: "tsx", contents: `import { createRoot } from "react-dom/client";\n${wrap.imports}\ncreateRoot(document.querySelector("${ROOT}")).render(${wrap.around('<p id="pe-inside">x</p>')});` },
  }).catch(() => null);
  if (!bundle) return false;
  const browser = await chromium.launch({ timeout: 15000 });
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: "block" });
    let broke = false;
    page.on("pageerror", () => { broke = true; });
    await page.route("**/*", route => route.request().url() === HOME ? route.fulfill({ contentType: "text/html", body: PAGE }) : route.abort());
    await page.goto(HOME);
    await add(page, "script", bundle.outputFiles.find(f => f.path.endsWith(".js"))!.text);
    await page.locator("#pe-inside").waitFor({ timeout: 3000 }).catch(() => { broke = true; });
    return !broke;
  } finally {
    await browser.close();
  }
}

// Runs inside Chromium. Keep diagnostics structural so private rendered text never goes to the model.
function inspectFrame() {
  const frame = document.querySelector("[data-frame]")!;
  const problems = new Set<string>();
  let visible = false;
  /** What a cut-off thing is in, when that isn't a plain box. */
  const within = (el: Element) => {
    const holder = el.parentElement?.closest("button,a,label,li,td,th,h1,h2,h3,h4,p,[role=tab],[role=button]");
    return holder && frame.contains(holder) && holder !== frame ? ` inside <${holder.localName}>` : "";
  };
  /** Things that share a row too narrow for them are the usual cause, and they are often far above what gets cut. */
  const squeezed = (el: Element) => {
    for (let at: Element | null = el; at?.parentElement && at !== frame; at = at.parentElement) {
      const [own, row] = [at.getBoundingClientRect(), at.parentElement.getBoundingClientRect()];
      const beside = Array.from(at.parentElement.children).filter(o => {
        const b = o.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && b.top < own.bottom - 1 && b.bottom > own.top + 1;
      });
      if (beside.length > 1 && own.width < row.width * 0.7)
        return ` It is in one of ${beside.length} items that share a row ${Math.round(row.width)}px wide, so it gets only ${Math.round(own.width)}px. Stack those items or let them wrap at this width, for example with a larger minimum width for each.`;
    }
    return " Let text wrap and the container grow.";
  };
  // A preview that ends early on purpose comes with something to open it.
  const opens = !!frame.querySelector("[aria-expanded=false]");
  if (document.documentElement.scrollWidth > innerWidth + 2)
    problems.add(`Horizontal overflow by ${document.documentElement.scrollWidth - innerWidth}px. Include padding and borders in widths with border-box. Check minimum widths and wrapping.`);
  for (const el of Array.from(frame.querySelectorAll("*"))) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    if (box.right > 0 && box.left < innerWidth && box.bottom > 0) visible = true;
    const css = getComputedStyle(el);
    // A box that cuts through what's in it. What is wholly outside, such as the next slide, is there on purpose.
    if (!opens && /hidden|clip/.test(css.overflowY) && el.clientHeight > 8 && el.scrollHeight > el.clientHeight + 4) {
      const end = box.top + el.clientTop + el.clientHeight;
      const cut = Array.from(el.querySelectorAll("button,input,select,textarea,a[href],p,li,h1,h2,h3,h4,td,label")).find(c => {
        const b = c.getBoundingClientRect();
        const its = getComputedStyle(c);
        return b.height > 8 && b.width > 8 && b.top < end - 1 && b.bottom > end + 4 && its.position !== "absolute" && its.position !== "fixed" && c.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      });
      if (cut) problems.add(`Cut off: the bottom of a <${cut.localName}> is hidden, because the <${el.localName}> around it is lower than its content and hides the rest. Let that box take the height of its content: no fixed height, and in a column no flex-basis or shrinking (a flex-basis meant as a width becomes a height there).`);
    }
    if (css.textOverflow === "ellipsis" || css.webkitLineClamp !== "none" || css.position === "absolute") continue;
    const text = Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent?.trim());
    if (!text) continue;
    if ((/hidden|clip/.test(css.overflowX) && el.scrollWidth > el.clientWidth + 2) ||
        (/hidden|clip/.test(css.overflowY) && el.scrollHeight > el.clientHeight + 2))
      problems.add(`Clipped text in <${el.localName}>${within(el)}.${squeezed(el)}`);
  }
  if (Array.from(document.querySelectorAll("dialog:not([open])")).some(el => el.checkVisibility()))
    problems.add("A closed <dialog> is on screen, because its style sets display. Set display only while it is open, or render its content only then.");
  if (frame.querySelector(":is(button, a[href]) :is(button, a[href], input, select, textarea)"))
    problems.add("A button or link has another control inside it, which browsers don't allow: only one of them can be pressed or reached by keyboard. If the outer one comes from a component, let it use the inner one as its own element (such as asChild or render, where it takes that), or put the words and the look directly on the outer one.");
  if (!visible) problems.add("No visible component rendered. Provide default props and visible content.");
  return Array.from(problems).slice(0, 4);
}

/** Says a problem once when every width has it. */
function everyWidth(issues: string[]) {
  const by = new Map<string, Set<string>>();
  for (const issue of issues) {
    const m = /^(\d+px): (.+)$/s.exec(issue);
    if (m) by.set(m[2], (by.get(m[2]) ?? new Set()).add(m[1]));
  }
  const all = new Set([...by].filter(([, widths]) => widths.size === sizes.length).map(([text]) => text));
  return [...all].map(text => `At every width: ${text}`).concat(issues.filter(i => !all.has(i.replace(/^\d+px: /, ""))));
}

/** `planned` has one entry for each check of the plan: its problem, or null. Missing when the component didn't get that far. */
export type VisualCheck = CodeCheck & { incomplete?: number; planned?: (string | null)[]; findings?: Finding[] };

export async function verifyVisual(root: string, absolute: string, code: string, extra: Map<string, string>, css: string, topic = "", plan: PlanCheck[] = [], observer?: (fresh: Fresh) => Promise<Finding[]>): Promise<VisualCheck> {
  const kits = projectKits(root);
  const wrap = await workingWrapper(root, kits);
  const label = "Chromium preview (390, 720, 768, 1440px)";
  let note = "Interaction checks skipped";
  const about = wrap.note ? `; ${wrap.note}` : "";
  note += about;
  const result = (problems: string[]): CodeCheck => ({ id: "layout", label, note, status: problems.length ? "fail" : "pass", problems });
  const files = new Map(extra).set(absolute, code);
  const aliases = readAliases(root);
  // In-memory entry and children. Never execute generated JavaScript in Node or write it to the draft store.
  const bundle = await build({
    absWorkingDir: root, write: false, bundle: true, platform: "browser", jsx: "automatic",
    outdir: "out", logLevel: "silent", sourcemap: "external", metafile: true, define: { "process.env.NODE_ENV": '"production"' },
    stdin: { resolveDir: root, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import Candidate from "point-edit:candidate";
      ${wrap.imports}
      createRoot(document.querySelector("${ROOT}")).render(${wrap.around("<Candidate />")});
    ` },
    loader: ASSETS,
    plugins: [wrap.plugin, { name: "candidate", setup(builder) {
      builder.onResolve({ filter: /^point-edit:candidate$/ }, () => ({ path: absolute, namespace: "candidate" }));
      builder.onResolve({ filter: /^\./ }, args => {
        const base = path.resolve(args.resolveDir, args.path);
        const file = [base, base + ".tsx", base + ".jsx"].find(f => files.has(f));
        if (file) return { path: file, namespace: "candidate" };
      });
      builder.onResolve({ filter: /^[^.]/ }, args => {
        const file = aliased(aliases, args.path).map(base => fileAt(base, files)).find(Boolean);
        if (file) return files.has(file) ? { path: file, namespace: "candidate" } : { path: file };
      });
      builder.onLoad({ filter: /.*/, namespace: "candidate" }, args => ({
        contents: files.get(args.path), loader: "tsx", resolveDir: path.dirname(args.path),
      }));
    } }],
  }).catch(() => null);
  if (!bundle) return result(["Browser bundle failed. Check imports and exports and use browser-compatible project modules."]);
  // Wherever the project keeps its theme: without it, its colors are missing here.
  const styles = [...new Set(["src/index.css", "src/main.css", "src/globals.css", "src/App.css", ...readAppTheme(root).files])]
    .map(file => path.join(root, file)).filter(file => fs.existsSync(file))
    .map(file => fs.readFileSync(file, "utf8")).join("\n");
  // Styled as the app would: its own stylesheet, with the classes of the draft and of the components it uses.
  const own = Object.keys(bundle.metafile.inputs).filter(f => /\.[jt]sx?$/.test(f) && !f.includes("node_modules") && !f.startsWith("candidate:"));
  const sources = [...files.values(), ...own.map(f => fs.readFileSync(path.resolve(root, f), "utf8"))];
  const sheet = await compilePage([...new Set(sources.flatMap(classCandidates))], root);
  const script = bundle.outputFiles.find(f => f.path.endsWith(".js"))!.text;
  const map = readMap(bundle.outputFiles.find(f => f.path.endsWith(".js.map"))?.text);
  const crash = (error: Error) => runtimeProblem(error, map, code, absolute.split(path.sep).join("/"));
  const prepare = async (page: Page) => {
    // An address of its own, so storage works as on a real page. Nothing is ever requested from it.
    await page.unrouteAll();
    await page.route("**/*", route => route.request().url() === HOME && route.request().isNavigationRequest()
      ? route.fulfill({ contentType: "text/html", body: PAGE }) : route.abort());
    await page.goto(HOME);
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await add(page, "style", [
      "body{margin:0} [data-frame]{padding:24px;box-sizing:border-box;width:100%} pe-root{display:block;width:100%}",
      ...(sheet ? [sheet] : [styles, css]), ...bundle.outputFiles.filter(f => f.path.endsWith(".css")).map(f => f.text),
      // Over at once, not left out: some libraries show a dialog only once its animation has ended.
      "*,*::before,*::after{animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:.001ms!important;transition-delay:0s!important}",
    ].join("\n"));
  };
  const start = async (page: Page) => {
    await add(page, "script", script);
    await page.evaluate(() => new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  };
  const browser = await chromium.launch({ timeout: 15000 }).catch(() => {
    throw new Error("Visual verification requires Chromium. Run npx playwright install chromium and retry.");
  });
  try {
    const results = await Promise.all(sizes.map(async ([width, height]) => {
      const issues: string[] = [];
      const page = await browser.newPage({ viewport: { width, height }, offline: true, serviceWorkers: "block" });
      const timer = setTimeout(() => void page.close().catch(() => {}), 6000);
      try {
        page.on("pageerror", error => issues.push(`${width}px: ${crash(error)}`));
        await prepare(page);
        const empty = await page.screenshot({ timeout: 3000 });
        await start(page);
        // The rest only repeats that nothing was drawn.
        if (issues.length) return issues;
        const rendered = await page.screenshot({ timeout: 3000 });
        if (rendered.equals(empty)) issues.push(`${width}px: No visible pixels in the initial viewport. Check contrast and positioning.`);
        for (const problem of await page.evaluate(inspectFrame)) issues.push(`${width}px: ${problem}`);
        if (width === 720 && !issues.length) {
          note = "Interaction checks failed" + about;
          const test = await interact(page);
          note = test.actions.length ? "Interactions: " + test.actions.join(", ") : "No eligible controls";
          note += about;
          issues.push(...test.problems.map(p => "Interaction: " + p));
          if (test.actions.length && await page.locator(`${ROOT} > *`).count())
            for (const p of await page.evaluate(inspectFrame)) {
              if (!p.startsWith("No visible")) issues.push("After interaction: " + p);
            }
        }
      } catch {
        issues.push(`${width}px: Render failed or timed out. Simplify the component and check for render loops.`);
      } finally {
        clearTimeout(timer);
        await page.close().catch(() => {});
      }
      return issues;
    }));
    // Then use it, on fresh pages, once it draws.
    const drawn = !results.some(r => r.length);
    const fresh: Fresh = async (use) => {
      let broke = false;
      const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, offline: true, serviceWorkers: "block" });
      const timer = setTimeout(() => void page.close().catch(() => {}), 20_000);
      try {
        page.on("pageerror", () => { broke = true; });
        await prepare(page);
        await start(page);
        return await use(page, () => broke, async () => {
          await prepare(page);
          await start(page);
        });
      } catch {
        return undefined;
      } finally {
        clearTimeout(timer);
        await page.close().catch(() => {});
      }
    };
    // Many libraries can't draw at all outside their provider. That says nothing about the component.
    if (wrap.failed && kits.length && results.flat().some(p => /px: (?!Horizontal|Clipped|Cut off|No visible|A closed)/.test(p)))
      return { ...result([]), status: "skipped", note: `Not checked in a browser: ${wrap.note}` };
    const findings = drawn && observer ? await observer(fresh) : undefined;
    const planned: (string | null)[] = [];
    let incomplete = 0;
    const used = !drawn ? [] : (await Promise.all([
      (page: Page, crashed: () => boolean) => pressEverything(page, crashed).then(() => [] as string[]),
      ...(promisesTotal(topic) ? [checkTotal] : []),
      ...(/checkout/i.test(topic) && /confirm/i.test(topic)
        ? [(page: Page, crashed: () => boolean) => checkConfirmation(page, crashed, true)]
        : promisesConfirmation(topic) ? [checkConfirmation] : []),
      ...(promisesUndo(topic) ? [checkUndo] : []),
      ...(startingTexts(topic).length ? [(page: Page) => checkStart(page, topic)] : []),
      ...(/type=.checkbox|Checkbox|Switch|role=.switch/.test(code) ? [checkToggles] : []),
      ...(promisesRemoval(topic) ? [checkRemoval] : []),
      ...(opensList(code) ? [checkPopups] : []),
      ...(opensOver(code) ? [checkClose] : []),
      ...plan.map((check, i) => async (page: Page, crashed: () => boolean) => {
        planned[i] = `"${check.requirement}": trying it took more than 10 seconds.`;
        const trail: Trail = {};
        planned[i] = await runCheck(page, check, crashed, trail);
        return planned[i] === null ? checkRecovery(page, check, trail, crashed) : [];
      }),
    ].map(async test => {
      const issues: string[] = [];
      const page = await browser.newPage({ viewport: { width: 768, height: 1024 }, offline: true, serviceWorkers: "block" });
      const timer = setTimeout(() => void page.close().catch(() => {}), 10000);
      try {
        page.on("pageerror", error => issues.push("When used: " + crash(error)));
        await prepare(page);
        await start(page);
        issues.push(...await test(page, () => issues.length > 0));
      } catch {
        if (!issues.length) incomplete++;
      } finally {
        clearTimeout(timer);
        await page.close().catch(() => {});
      }
      return issues;
    }))).flat();
    if (topic) used.push(...wiring(code, absolute, topic));
    if (incomplete) note += `; browser checks not tested to completion: ${incomplete}`;
    if (promisesTotal(topic) && !/quantit|qty|count|amount/i.test(code))
      used.push("Behavior: the request needs a quantity people can change, but there is none. Add a labelled quantity control.");
    return { ...result([...new Set([...everyWidth(results.flat()), ...used])].slice(0, 12)), ...(drawn && plan.length && { planned }), ...(findings && { findings }), ...(incomplete ? { incomplete } : {}) };
  } finally {
    await browser.close();
  }
}
