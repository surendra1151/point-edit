import { expect, test } from "@playwright/test";

test("Send for review shows what changed, then opens a pull request", async ({ page }) => {
  const sent: unknown[] = [];
  let edited = false;
  await page.route("**/__point-edit/review", async (route) => {
    const body = route.request().postDataJSON() as { action: string };
    if (body.action === "look")
      return route.fulfill({
        json: {
          ok: true,
          action: "look",
          team: "design",
          base: "main",
          files: [
            edited
              ? { file: "src/components/Welcome.tsx", status: "modified", seen: "2", mixed: true, diff: "--- a\n+++ b\n@@ -1 +1 @@\n-old title\n+newer title" }
              : { file: "src/components/Welcome.tsx", status: "modified", seen: "1", diff: "--- a\n+++ b\n@@ -1 +1 @@\n-old title\n+new title" },
          ],
        },
      });
    sent.push(body);
    if (!edited) {
      // The file was edited after the dialog opened.
      edited = true;
      return route.fulfill({ status: 422, json: { ok: false, changed: ["src/components/Welcome.tsx"], error: "Not sent: src/components/Welcome.tsx changed after you opened this. Check the new diff, then send again." } });
    }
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

  // Not sent: the new diff is open to look at, and what was typed is still there.
  await expect(dialog.getByRole("alert")).toContainText("changed after you opened this");
  await expect(dialog.getByText("+newer title")).toBeVisible();
  await expect(dialog.getByText("Also has edits made outside Point-and-Edit")).toBeVisible();
  const mixed = dialog.getByRole("checkbox", { name: /Welcome.tsx/ });
  await expect(mixed).not.toBeChecked();
  await mixed.check();
  await expect(dialog.getByRole("textbox", { name: "Note for the reviewer (optional)" })).toHaveValue("New headline");
  await dialog.getByRole("button", { name: "Open pull request" }).click();

  const done = page.getByRole("dialog", { name: "Sent for review" });
  await expect(done).toContainText("point-edit/design/x");
  await expect(done.getByRole("link", { name: "Open the pull request" })).toHaveAttribute("href", "https://github.com/acme/app/pull/7");
  const asked = { action: "send", title: "Design team: changes to Welcome", note: "New headline", requests: [] };
  expect(sent).toEqual(["1", "2"].map((seen) => ({ ...asked, files: [{ file: "src/components/Welcome.tsx", seen }] })));
});
