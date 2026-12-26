import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { transformSync } from "esbuild";

/**
 * The canvas shows copies of the page's components. Each case is one way a copy
 * can end up looking different from what it copies.
 */
const source = path.resolve(import.meta.dirname, "../packages/react/src/inspect/snapshot.ts");
const script = transformSync(readFileSync(source, "utf8"), { loader: "ts", format: "iife", globalName: "Snapshot" }).code;

/** Every part of #c: where it is inside #c, and how it looks. On the page, and in the copy. */
async function compare(page: Page, html: string, max = 2000) {
  await page.setContent(`<!doctype html>${html}<div id="h"></div>`);
  await page.waitForTimeout(150);
  return page.evaluate(
    ([code, max]) => {
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (init) {
        return attach.call(this, { ...init, mode: "open" });
      };
      const { drawSnapshot } = new Function(`${code};return Snapshot`)();
      const host = document.querySelector("#h")!;
      const el = document.querySelector("#c")!;
      drawSnapshot(host, el, max, max);
      const look = (root: Element) => {
        const from = root.getBoundingClientRect();
        const own = root as HTMLElement;
        const scale = own.offsetWidth ? from.width / own.offsetWidth : 1;
        return [root, ...root.querySelectorAll("*")].map((e) => {
          const r = e.getBoundingClientRect();
          const s = getComputedStyle(e);
          const at = [r.left - from.left, r.top - from.top, r.width, r.height].map((n) => Math.round(n / scale));
          return `${e.localName} ${at.join(",")} ${s.color} ${s.backgroundColor} ${s.fontSize} ${s.opacity} ${s.borderTopWidth}`;
        });
      };
      const copy = host.shadowRoot!.querySelector("#c")!;
      const box = host.shadowRoot!.lastElementChild!.getBoundingClientRect();
      const at = copy.getBoundingClientRect();
      return { page: look(el), copy: look(copy), offset: [Math.round(at.left - box.left), Math.round(at.top - box.top)] };
    },
    [script, max] as const,
  );
}

const box = `<div id="root" class="wrap"><div id="c" class="x" style="width:200px;height:80px"><b>Hi</b></div></div>`;
const themed = (open: string, css: string, body = box) => `${open}<style>#c{background:red}${css}</style>${body}`;
const dark = "{--b:#000;--f:#fff}";
const uses = "#c{background:var(--b);color:var(--f)}";

const cases: Record<string, string> = {
  "a dark class on <html>": themed('<html class="dark">', `:root{--b:#fff;--f:#000}.dark${dark}${uses}`),
  ":root.dark": themed('<html class="dark">', `:root{--b:#fff;--f:#000}:root.dark${dark}${uses}`),
  "data-theme on <html>": themed('<html data-theme="dark">', `:root{--b:#fff;--f:#000}[data-theme=dark]${dark}${uses}`),
  "a class on <body>": themed('<html><body class="night">', "body.night #c{background:#000!important}"),
  "a wrapper's class": themed("<html>", ".wrap .x{background:#000!important}"),
  "#root > *": themed("<html>", "#root > *{background:#000!important}"),
  "em text sizes that add up": themed("<html>", "body{font-size:1.25em}.wrap{font-size:1.2em}#c{font-size:1em}"),
  "small code text": themed("<html>", "#c code{font-family:monospace}", `<div id="c" style="width:200px"><code>npm run</code></div>`),
  "a line height without a unit": themed("<html>", "body{line-height:1.6}#c{height:auto!important}#c b{display:block;font-size:40px}"),
  "text aligned from outside": themed("<html>", ".wrap{text-align:right;text-transform:uppercase}"),
  "its place among its siblings": themed(
    "<html>",
    "#c:nth-child(2){background:#00f}#c:not(:last-child){border-top:3px solid}h1 + #c{color:#0f0}",
    `<div><h1>One</h1><div id="c" style="width:200px;height:80px"><b>Hi</b></div><p>Three</p></div>`,
  ),
  "a child placed from further out": themed(
    "<html>",
    ".wrap{position:relative;width:500px;height:300px;padding:40px 0 0 30px}#c b{position:absolute;right:10px;bottom:5px}",
  ),
  "limits that follow its container's size": themed(
    "<html>",
    ".wrap{width:600px;height:400px}#c{position:relative;width:auto!important;height:900px!important;max-width:calc(100% - 160px);max-height:50%}#c b{display:block}",
  ),
  "padding that follows its container's size": themed("<html>", ".wrap{width:900px}#c{padding:5% 10%;box-sizing:border-box}#c b{display:block}"),
  "its place when a child's margin moves it": themed("<html>", "#c b{display:block;margin-top:24px}"),
  "both of those at once": themed(
    "<html>",
    ".wrap{position:relative;width:500px;height:300px;padding:10px}#c b{display:block;margin-top:24px}#c i{position:absolute;top:4px;left:300px}",
    `<div class="wrap"><div id="c" style="width:200px;height:80px"><b>Hi</b><i>Far</i></div></div>`,
  ),
  "percent heights with nothing to go by": themed(
    "<html>",
    "section{height:100%;background:#eee}",
    `<div id="c" style="width:200px"><section>One</section><section>Two</section></div>`,
  ),
  "percent heights with a height to go by": themed("<html>", "#c b{display:block;height:50%}"),
  "a fade-in that has ended": themed("<html>", "@keyframes in{from{opacity:0;transform:translateY(30px)}}#c b{display:block;animation:in 50ms both}"),
  "an element shown at another scale": themed("<html>", "#c{transform:scale(.5);transform-origin:0 0}#c b{display:block;padding:10px}"),
};

for (const [name, html] of Object.entries(cases))
  test(`the canvas copy keeps ${name}`, async ({ page }) => {
    const seen = await compare(page, html);
    expect(seen.copy).toEqual(seen.page);
    expect(seen.offset).toEqual([0, 0]);
  });

test("a fade-in still under way shows its end", async ({ page }) => {
  const seen = await compare(page, themed("<html>", "@keyframes in{from{opacity:0}}#c b{animation:in 60s both}"));
  expect(seen.copy[1]).toMatch(/ 1 0px$/);
});

test("an animation from a script shows as it is", async ({ page }) => {
  const seen = await compare(
    page,
    `${themed("<html>", "#c b{opacity:0}")}<script>document.querySelector("#c b").animate({opacity:[0,1]},{duration:10,fill:"forwards"})</script>`,
  );
  expect(seen.copy).toEqual(seen.page);
});

test("an animation from a script still under way shows its end", async ({ page }) => {
  for (const fill of ["both", "none"]) {
    const seen = await compare(
      page,
      `${themed("<html>", "")}<script>document.querySelector("#c b").animate({opacity:[0,1]},{duration:60000,fill:"${fill}"})</script>`,
    );
    expect(seen.copy[1]).toMatch(/ 1 0px$/);
  }
});

test("a list scrolled on the page is scrolled in the copy", async ({ page }) => {
  const list = `<div id="c" style="width:200px;height:80px;overflow:auto"><p style="height:400px">Long</p></div>
    <script>document.querySelector("#c").scrollTop = 120</script>`;
  const seen = await compare(page, themed("<html>", "", list));
  expect(seen.copy).toEqual(seen.page);
});

test("copying runs nothing of the page's again", async ({ page }) => {
  await page.route("https://example.test/**", (r) => r.fulfill({ body: "window.runs = (window.runs ?? 0) + 1", contentType: "text/javascript" }));
  await compare(
    page,
    `<html><body onload="window.loads = (window.loads ?? 0) + 1"><div><script src="https://example.test/a.js"></script><div id="c">Hi</div></div>`,
  );
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => [(window as never)["runs"], (window as never)["loads"]])).toEqual([1, 1]);
});
