import { expect, test, type Page } from "@playwright/test";

/** Opens Dev Mode as if the Vite plugin were set for `team` (the dev server's own checks are unit-tested). */
async function openAs(page: Page, team: string, abilities: string[]) {
  await page.addInitScript(
    ([team, abilities]) => {
      let value: Record<string, unknown> = {};
      Object.defineProperty(window, "__POINT_EDIT__", {
        configurable: true,
        get: () => value,
        set: (v) => (value = { ...v, team, abilities }),
      });
      localStorage.setItem("pe:view", "page");
    },
    [team, abilities] as const,
  );
  await page.goto("/?pointedit");
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible();
}

const dock = (page: Page) => page.getByRole("dialog", { name: "Point and Edit inspector" });

test("the Product team sees its own tools: no code, no canvas editing, no agent", async ({ page }) => {
  await openAs(page, "product", ["preview", "text", "review"]);
  await expect(page.getByText("· Product team")).toBeVisible();
  const button = page.getByRole("button", { name: "New project", exact: true });
  await button.scrollIntoViewIfNeeded();
  await button.dispatchEvent("click");
  await expect(dock(page)).toBeVisible();
  await expect(dock(page).getByRole("tab", { name: "Code" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New component" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Command bar" })).toBeVisible();
});

test("the Design team can see code but not edit it", async ({ page }) => {
  await openAs(page, "design", ["preview", "text", "style", "canvas", "design", "code:read", "review"]);
  await expect(page.getByText("· Design team")).toBeVisible();
  const button = page.getByRole("button", { name: "New project", exact: true });
  await button.scrollIntoViewIfNeeded();
  await button.dispatchEvent("click");
  await dock(page).getByRole("tab", { name: "Code" }).click();
  await expect(dock(page).getByRole("heading", { name: "Code" })).toBeVisible();
  await expect(dock(page).getByRole("button", { name: /^Edit/ })).toHaveCount(0);
});

test("developers see no team label", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pe:view", "page"));
  await page.goto("/?pointedit");
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(page.getByText(/· \w+ team/)).toHaveCount(0);
  const button = page.getByRole("button", { name: "New project", exact: true });
  await button.scrollIntoViewIfNeeded();
  await button.dispatchEvent("click");
  await dock(page).getByRole("tab", { name: "Code" }).click();
  // The tools the other teams don't get are here.
  await expect(dock(page).getByRole("button", { name: /^Edit/ })).toBeVisible();
  await expect(dock(page).getByRole("heading", { name: "Code" })).toBeVisible();
});
