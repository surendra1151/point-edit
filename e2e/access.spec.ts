import { expect, test } from "@playwright/test";

// The other tests send the token with every request; these start without it, like a new visitor.
test("Dev Mode stays hidden and the endpoints refuse until the printed link unlocks it", async ({ browser, baseURL }) => {
  // Test contexts inherit the config's token header; this one goes without.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: {} });
  const page = await context.newPage();
  const locked: string[] = [];
  page.on("console", (m) => m.text().includes("Point-and-Edit is locked") && locked.push(m.text()));

  await page.goto(`${baseURL}/?pointedit`);
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect.poll(() => locked.length).toBe(1);
  await page.keyboard.press("Shift+D");
  await expect(page.getByRole("button", { name: "Open Dev Mode" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toHaveCount(0);
  const refused = await page.evaluate(async () =>
    Promise.all(
      ["/__point-edit/session", "/__point-edit/source", "/__point-edit/edit", "/__point-edit/apply"].map(
        async (url) => (await fetch(url, { method: url.endsWith("session") ? "GET" : "POST", body: url.endsWith("session") ? undefined : "{}" })).status,
      ),
    ),
  );
  expect(refused).toEqual([401, 401, 401, 401]);

  // A wrong token changes nothing.
  await page.goto(`${baseURL}/?pointedit=not-the-token`);
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toHaveCount(0);

  // The printed link: unlocks, opens Dev Mode, and the token leaves the address bar.
  await page.goto(`${baseURL}/?pointedit=e2e-access-token-0123456789`);
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toBeVisible();
  expect(new URL(page.url()).search).toBe("?pointedit");
  const cookie = (await context.cookies()).find((c) => c.name.startsWith("pe_access_"));
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict" });

  // It stays unlocked on later visits.
  await page.goto(`${baseURL}/`);
  await page.keyboard.press("Shift+D");
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toBeVisible();
  await context.close();
});
