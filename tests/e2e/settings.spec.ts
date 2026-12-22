import { expect, test, type Page } from "@playwright/test";
import { authenticate } from "./editor-fixtures";

const read = async (page: Page) => (await page.request.get("/api/settings")).json();
let original: unknown;

test.beforeEach(async ({ page }) => {
  await authenticate(page);
  original = await read(page);
  await page.goto("/");
  await expect(page.locator(".live-editor-host .cm-editor")).toBeVisible();
});
test.afterEach(async ({ page }) => { await page.request.put("/api/settings", { data: original }); });

const openSettings = (page: Page) => page.locator(".side-actions").getByRole("button", { name: "Settings" }).click();

test("a refused save says why, keeps the draft and stores nothing", async ({ page }) => {
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: "Journal settings" });
  await dialog.getByLabel("Vim keybindings").check();
  await dialog.getByLabel("Title").fill("");
  await dialog.getByRole("button", { name: "Save settings" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Reminder titles must be");
  expect((await read(page)).vimMode).toBe(false);

  await dialog.getByLabel("Title").fill("Write something");
  await dialog.getByRole("button", { name: "Save settings" }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await read(page);
  expect(saved.vimMode).toBe(true);
  expect(saved.notificationSchedules[0].title).toBe("Write something");
});

test("closing Settings keeps the draft without putting it in force", async ({ page }) => {
  await openSettings(page);
  await page.getByLabel("Vim keybindings").check();
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(page.locator(".cm-vim-panel")).toHaveCount(0);

  // Another device changes something else; saving the draft leaves that alone.
  await page.request.put("/api/settings", { data: { autoLocation: true } });
  await openSettings(page);
  await expect(page.getByLabel("Vim keybindings")).toBeChecked();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.locator(".cm-vim-panel")).toBeVisible();
  expect(await read(page)).toMatchObject({ vimMode: true, autoLocation: true });
});
