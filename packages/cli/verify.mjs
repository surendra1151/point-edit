import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const sizes = [[390, 844], [768, 1024], [1440, 900]];

// Evaluate in a clean tab so application scripts cannot read baseline pixels.
async function compare([before, after]) {
  async function load(data) {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(0, 0, image.width, image.height);
  }
  const a = await load(before);
  const b = await load(after);
  if (a.width !== b.width || a.height !== b.height) return "Image dimensions changed";
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = i; c < i + 3; c++) {
      if (Math.abs(a.data[c] - b.data[c]) > 16) {
        changed++;
        break;
      }
    }
  }
  return changed ? changed + " pixels changed" : null;
}

function layout() {
  const issues = [];
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth + 1) issues.push("Document overflows by " + (root.scrollWidth - innerWidth) + "px");
  for (const el of document.querySelectorAll("button, a, label, h1, h2, h3, [data-pe-id]")) {
    if (issues.length >= 50) break;
    const style = getComputedStyle(el);
    if (!el.clientWidth || style.visibility === "hidden" || style.textOverflow === "ellipsis") continue;
    if (el.scrollWidth > el.clientWidth + 1 && ["hidden", "clip"].includes(style.overflowX)) {
      issues.push("Horizontal clipping at " + (el.getAttribute("data-pe-id") || el.tagName));
    }
  }
  return issues;
}

export async function verify([address, mode, ...rest]) {
  if (!address || rest.length || (mode && mode !== "--update"))
    throw new Error("Use point-edit verify <local-url> [--update]");
  const url = new URL(address);
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password)
    throw new Error("Use a local HTTP URL without credentials.");
  const require = createRequire(path.resolve("package.json"));
  let chromium;
  try {
    chromium = require("playwright").chromium;
  } catch {
    throw new Error("Install Playwright in your app with npm install -D playwright and run npx playwright install chromium.");
  }
  const key = createHash("sha256").update(url.href).digest("hex").slice(0, 16);
  const dir = path.resolve(".point-edit", "verification", key);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const browser = await chromium.launch();
  const report = [];
  const captures = [];
  try {
    const clean = await browser.newPage();
    for (const [width, height] of sizes) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", e => errors.push(e.name));
      await page.route("**/*", route => {
        const req = route.request();
        if (req.isNavigationRequest() && new URL(req.url()).origin !== url.origin) return route.abort();
        return route.continue();
      });
      const response = await page.goto(url.href, { timeout: 20000 });
      if (!response?.ok()) throw new Error("Page load failed at width " + width);
      const ready = process.env.POINT_EDIT_READY || "body";
      await page.locator(ready).first().waitFor({ state: "visible", timeout: 15000 });
      await page.waitForFunction(() => document.fonts.status === "loaded", null, { timeout: 10000 });
      await page.waitForTimeout(300);
      if (page.url() !== url.href) throw new Error("URL changed while loading. Verify the final URL directly.");
      const issues = await page.evaluate(layout);
      const image = await page.screenshot({ animations: "disabled", fullPage: true, timeout: 15000 });
      await page.close();
      issues.push(...errors.map(name => "Page error: " + name));
      const baseline = path.join(dir, width + ".baseline.png");
      await fs.writeFile(path.join(dir, width + ".actual.png"), image);
      captures.push({ baseline, image });
      if (!mode) {
        const expected = await fs.readFile(baseline).catch(e => {
          if (e.code !== "ENOENT") throw e;
        });
        const diff = expected ? await clean.evaluate(compare, [expected.toString("base64"), image.toString("base64")])
          : "Missing baseline. Inspect the actual PNG before running --update.";
        if (diff) issues.push(diff);
      }
      report.push({ width, height, issues });
    }
    const ok = report.every(r => !r.issues.length);
    if (ok && mode) {
      for (const { baseline, image } of captures) await fs.writeFile(baseline, image);
    }
    const result = { ok, mode: mode ? "update" : "compare", report };
    await fs.writeFile(path.join(dir, "report.json"), JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ dir, ...result }, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
