import { expect, test } from "@playwright/test";

test("on this computer Dev Mode opens with no setup; forwarded requests are refused", async ({ page, request }) => {
  await page.goto("/?pointedit");
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible({ timeout: 15_000 }); // The first load of all: the server is still warming up.
  expect((await request.get("/__point-edit/session")).status()).toBe(200);

  // Through a proxy or tunnel anyone would look local, so those are refused.
  const proxied = await request.get("/__point-edit/session", { headers: { "X-Forwarded-For": "203.0.113.9" } });
  expect(proxied.status()).toBe(403);
  expect((await proxied.json()).error).toContain("network: true");
  expect((await request.post("/__point-edit/edit", { headers: { "X-Forwarded-For": "203.0.113.9" }, data: {} })).status()).toBe(403);
});
