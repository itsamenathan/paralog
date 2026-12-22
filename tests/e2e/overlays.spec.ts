import { expect, test, type Page } from "@playwright/test";
import { authenticate } from "./editor-fixtures";

const photo = (id: string) => ({ id, width: 640, height: 480, capturedAt: "2026-02-03T10:00:00" });
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function openJournal(page: Page) {
  await authenticate(page);
  await page.goto("/?date=2026-02-03");
  await expect(page.locator(".live-editor-host .cm-editor")).toBeVisible();
}

test("Escape closes the dialog on top and leaves the one behind it open", async ({ page }) => {
  await openJournal(page);
  await page.locator(".side-actions").getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Journal settings" });
  await settings.getByRole("button", { name: "Configure Immich" }).click();
  await expect(page.getByRole("dialog", { name: "Photo settings" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Photo settings" })).toHaveCount(0);
  await expect(settings).toBeVisible();
  // The page behind stays still until the last dialog has gone.
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
});

test("Escape in a suggestion menu or a dialog does not leave focus mode", async ({ page }) => {
  await openJournal(page);
  await page.getByRole("button", { name: "Enter focus mode" }).click();
  const focused = page.locator(".app-shell.focus-mode");
  await page.locator(".live-editor-host .cm-content").click();
  await page.keyboard.type("/");
  await expect(page.getByLabel("Insert Markdown block")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Insert Markdown block")).toHaveCount(0);
  await expect(focused).toHaveCount(1);
  await page.keyboard.press("Backspace");

  await page.getByRole("button", { name: "More tools" }).click();
  await page.getByRole("menuitem", { name: /Add attachment/ }).click();
  await expect(page.getByRole("dialog", { name: "Choose attachments" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Choose attachments" })).toHaveCount(0);
  await expect(focused).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(focused).toHaveCount(0);
});

test("the lightbox moves through its photos with keys and buttons, wrapping at the ends", async ({ page }) => {
  await page.route("**/api/immich/thumbnail/**", (route) => route.fulfill({ contentType: "image/png", body: pixel }));
  await page.route("**/api/activity?*", (route) => route.fulfill({ json: { activities: [{ kind: "photos", provider: "immich", source: "Immich", total: 3, photos: [photo("one"), photo("two"), photo("three")] }] } }));
  await openJournal(page);
  await page.locator(".photo-card:visible").first().click();
  const lightbox = page.getByRole("dialog", { name: /Large photo/ });
  const position = lightbox.locator(".photo-lightbox-position");
  const shown = async () => (await position.textContent())?.match(/(\d) \/ 3/)?.[1];
  const start = Number(await shown());
  await expect(lightbox.locator("img.loaded")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(position).toContainText(`${start % 3 + 1} / 3`);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(position).toContainText(`${(start + 1) % 3 + 1} / 3`);
  await lightbox.getByRole("button", { name: "Next photo" }).click();
  await expect(position).toContainText(`${start} / 3`);
  await expect(lightbox.locator("img.loaded")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(lightbox).toHaveCount(0);
});
