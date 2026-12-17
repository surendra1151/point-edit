import { expect, test } from "@playwright/test";

test("Send for review shows what changed, then opens a pull request", async ({ page }) => {
  const sent: unknown[] = [];
  await page.route("**/__point-edit/review", async (route) => {
    const body = route.request().postDataJSON() as { action: string };
    if (body.action === "look")
      return route.fulfill({
        json: {
          ok: true,
          action: "look",
          team: "design",
          base: "main",
          files: [{ file: "src/components/Welcome.tsx", status: "modified", diff: "--- a\n+++ b\n@@ -1 +1 @@\n-old title\n+new title" }],
        },
      });
    sent.push(body);
    return route.fulfill({
      json: { ok: true, action: "send", kind: "pr", branch: "point-edit/design/x", url: "https://github.com/acme/app/pull/7", opened: true },
    });
  });
  await page.addInitScript(() => localStorage.setItem("pe:view", "page"));
  await page.goto("/?pointedit");
  const bar = page.getByRole("combobox", { name: "Command bar" });
  await bar.fill("/review");
  await bar.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Send for review" });
  await expect(dialog.getByText("src/components/Welcome.tsx")).toBeVisible();
  await dialog.getByText("Diff").click();
  await expect(dialog.getByText("+new title")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue("Design team: changes to Welcome");
  await dialog.getByRole("textbox", { name: "Note for the reviewer (optional)" }).fill("New headline");
  await dialog.getByRole("button", { name: "Open pull request" }).click();

  const done = page.getByRole("dialog", { name: "Sent for review" });
  await expect(done).toContainText("point-edit/design/x");
  await expect(done.getByRole("link", { name: "Open the pull request" })).toHaveAttribute("href", "https://github.com/acme/app/pull/7");
  expect(sent).toEqual([
    { action: "send", title: "Design team: changes to Welcome", note: "New headline", files: ["src/components/Welcome.tsx"], requests: [] },
  ]);
});
