import type { Page } from "@playwright/test";

const browserOf = (page: Page) => page.context().browser()!.browserType().name();

/** Only Chromium knows these permissions, and only it needs them. */
export async function allowClipboard(page: Page) {
  if (browserOf(page) === "chromium") await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
}

/** What the page copied. Firefox and WebKit don't let a script read it, so it's pasted into a page of its own. */
export async function copied(page: Page): Promise<string> {
  if (browserOf(page) === "chromium")
    // Past the page's own navigator.clipboard, which a test can take away.
    return page.evaluate(() => (Object.getOwnPropertyDescriptor(Navigator.prototype, "clipboard")!.get!.call(navigator) as Clipboard).readText());
  const other = await page.context().newPage();
  try {
    await other.setContent("<textarea autofocus></textarea>");
    await other.locator("textarea").focus();
    await other.keyboard.press("ControlOrMeta+v");
    await other.waitForTimeout(100);
    return await other.locator("textarea").inputValue();
  } finally {
    await other.close();
  }
}
