import { expect, test } from "@playwright/test";
import { authenticate } from "./editor-fixtures";

test.beforeEach(async ({ page }) => { await authenticate(page); });

test("an editor that cannot be fetched leaves the Day usable", async ({ page }) => {
  await page.route(/live-markdown-editor/, (route) => route.abort());
  await page.goto("/?date=2092-03-04");
  const alert = page.getByRole("alert").filter({ hasText: "The editor did not load" });
  await expect(alert).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tuesday, March 4, 2092" })).toBeVisible();
  await alert.getByRole("button", { name: "Write in Markdown source" }).click();
  await expect(page.locator("textarea.source-editor, .editor-frame textarea")).toBeVisible();

  await page.unroute(/live-markdown-editor/);
  await page.reload();
  await expect(page.locator(".cm-content")).toBeVisible();
});

test("the theme follows the device until one is chosen", async ({ page }) => {
  const theme = () => page.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem("paralog-theme")]);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?date=2092-03-04");
  await expect(page.locator(".cm-content")).toBeVisible();
  expect(await theme()).toEqual(["dark", null]);
  await page.emulateMedia({ colorScheme: "light" });
  await page.reload();
  await expect(page.locator(".cm-content")).toBeVisible();
  expect(await theme()).toEqual(["light", null]);
});
