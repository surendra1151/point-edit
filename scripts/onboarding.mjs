import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createServer, preview } from "vite";
import { assertExcluded } from "./check-production.mjs";
import { plan } from "../packages/cli/setup.mjs";

const browser = await chromium.launch();
const errors = [];
async function visit(folder, check) {
  const root = path.resolve(folder);
  const options = { host: "127.0.0.1", port: 0 };
  const docs = folder === "apps/docs";
  const server = docs ? await preview({ root, base: process.argv.includes("--pages") ? "/point-edit/" : "/", preview: options }) : await createServer({root,server: options});
  try {
    if (!docs) await server.listen();
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(server.resolvedUrls.local[0]);
    await check(page);
    await page.close();
    console.log("Passed", folder);
  } finally {
    if (server.close) await server.close();
    else server.httpServer.close();
  }
}

try {
  await visit("apps/docs", async (page) => {
    for (const width of [1280, 375]) {
      await page.setViewportSize({width,height:820});
      await page.getByRole("heading",{name:"Edit React where it runs."}).waitFor();
      if (process.env.PE_CAPTURE) await page.screenshot({path:path.join(process.env.PE_CAPTURE, "docs-"+width+".png")});
      await page.getByText("Reserve a seat").click();
      await page.getByText("EventCard.tsx:9").waitFor();
      await page.getByText("Preview in blue").click();
      await page.getByText("Undo preview").click();
      const beta = page.getByRole("button", { name: "npm beta", exact: true });
      assert.equal(await beta.getAttribute("aria-pressed"), String(process.argv.includes("--pages")));
      await page.getByRole("button", { name: "From this repo" }).click();
      await beta.click();
      await page.getByText(/npx point-edit@beta init/).waitFor();
      await page.getByLabel("Search docs").click();
      await page.getByLabel("Search pages").fill("diagnose");
      await page.keyboard.press("Enter");
      await page.getByRole("heading",{name:"Inspect & diagnose"}).waitFor();
      for (const link of await page.locator("nav a").all()) {
        if (width < 940) await page.getByLabel("Toggle navigation").click();
        await link.click();
        await page.waitForURL("**/"+await link.getAttribute("href"));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),page.url());
      }
      await page.locator(".brand").click();
    }
  });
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
} finally {
  await browser.close();
}
