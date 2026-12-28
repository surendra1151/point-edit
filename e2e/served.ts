import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

/**
 * Waits until the dev server gives out these files of the app as they are on
 * disk. A page opened right after a test put a file back can get the old code,
 * and miss the update too: Vite's watcher leaves out a change that comes within
 * 50 ms of another to the same file, such as a test putting back what was just
 * written. The file is then touched, which is a change of its own.
 */
export async function served(page: Page, files: string[]) {
  const src = path.resolve(process.env.PE_TEST_APP!, "src");
  for (const f of files) {
    let touch = Date.now() + 1_000;
    await expect
      .poll(
        async () => {
          const code = await (await page.request.get(`/src/${f}`)).text();
          if (Date.now() > touch) {
            fs.utimesSync(path.join(src, f), new Date(), new Date());
            touch = Date.now() + 1_000;
          }
          const map = /sourceMappingURL=data:application\/json;base64,([\w+/=]+)\s*$/.exec(code)?.[1];
          return map && JSON.parse(Buffer.from(map, "base64").toString()).sourcesContent?.[0];
        },
        { timeout: 15_000 },
      )
      .toBe(fs.readFileSync(path.join(src, f), "utf8"));
  }
}
