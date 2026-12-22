import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pipeline } from "node:stream";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { assertExcluded } from "./check-production.mjs";
import { plan } from "../packages/cli/setup.mjs";

const browser = await chromium.launch();
const errors = [];
const base = process.argv.includes("--pages") ? "/point-edit/" : "/";

/** Closes something, but never waits on it for long: a shutdown that got stuck once held CI until its time limit. */
async function close(what, closing) {
  let timer;
  const late = new Promise(done => { timer = setTimeout(done, 10000, "late"); });
  if (await Promise.race([closing, late]) === "late") console.warn(`${what} didn't close within 10 seconds; leaving it.`);
  clearTimeout(timer);
}

/** Serves the built docs like GitHub Pages does: under the base path, with "/page" answered by page.html. */
async function serveDocs() {
  const root = path.resolve("apps/docs/dist");
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".webp": "image/webp", ".mp4": "video/mp4", ".woff2": "font/woff2" };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    const name = pathname.startsWith(base) ? decodeURIComponent(pathname.slice(base.length)) || "index.html" : null;
    const file = name && [name, name + ".html"].map(f => path.join(root, f)).find(f => f.startsWith(root + path.sep) && fs.statSync(f, { throwIfNoEntry: false })?.isFile());
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream" });
    pipeline(fs.createReadStream(file), res, () => {}); // A page left early drops its downloads.
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${server.address().port}${base}`, close: () => server.close() };
}

async function checkDocs() {
  const site = await serveDocs();
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });

    await page.goto(site.url);
    await page.getByRole("heading", { name: /Your application is your editor/ }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains("dark")), "The docs open dark, like Dev Mode");

    // Every page in the menu, on a desktop and a phone: it opens by its address, fits, and its pictures load.
    await page.goto(site.url + "start/install");
    const links = await page.locator(".VPSidebar a").evaluateAll(all => all.map(a => a.href));
    assert.ok(links.length > 25, `The menu lists ${links.length} pages`);
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 820 });
      for (const link of links) {
        await page.goto(link);
        await page.locator("main h1").waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${link} is wider than ${width}px`);
        const broken = await page.locator("main img").evaluateAll(all => Promise.all(all.map(img => { img.loading = "eager"; return img.decode().then(() => null, () => img.src); })));
        assert.deepEqual(broken.filter(Boolean), []);
        const missing = await page.locator("main a[href^='#']").evaluateAll(all => all.map(a => decodeURIComponent(a.hash.slice(1))).filter(id => id && !document.getElementById(id)));
        assert.deepEqual(missing, [], link);
      }
    }

    // Search reads whole pages, not only titles.
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.getByRole("button", { name: /Search/ }).first().click();
    await page.locator("#localsearch-input").fill("CODEOWNERS");
    await page.locator("#localsearch-list a").first().click();
    await page.waitForURL("**/teams/send-for-review*");

    // Addresses of the old one-page site still work.
    const old = await context.newPage();
    await old.goto(site.url + "#ai");
    await old.waitForURL("**/ai/setup");
    await old.getByRole("heading", { name: "Set up AI", level: 1 }).waitFor();
    console.log("Passed apps/docs");
  } finally {
    await close("The docs page", context.close());
    site.close();
  }
}

async function visit(folder, check) {
  const server = await createServer({ root: path.resolve(folder), server: { host: "127.0.0.1", port: 0 } });
  try {
    await server.listen();
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(server.resolvedUrls.local[0]);
    await check(page);
    await page.close();
    console.log("Passed", folder);
  } finally {
    await close(`The ${folder} server`, server.close());
  }
}

try {
  await checkDocs();
  for (const [name, button, result] of [
    ["react-vite","Review the launch email","2 of 3 complete"],
    ["react-tailwind","Reserve a spot","Release my spot"],
    ["design-system","Publish","Published."],
  ]) {
    const root = "examples/" + name;
    assertExcluded(root+"/dist");
    const setup = plan(path.resolve(root));
    assert.deepEqual(setup.missing,[]);
    assert.deepEqual(setup.changes,[]);
    await visit(root,async (page)=>{
      await page.getByText(button,{exact:true}).click();
      await page.getByText(result,{exact:true}).waitFor();
      await page.locator("h1[data-pe-id]").waitFor();
      await page.getByRole("button",{name:"Open Dev Mode"}).click();
      await page.getByRole("combobox",{name:"Command bar"}).waitFor();
    });
  }
  assert.deepEqual(errors,[]);
  console.log("All onboarding checks passed");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
await close("The browser", browser.close());
process.exit(); // With the result above; this also ends a browser that didn't close.
