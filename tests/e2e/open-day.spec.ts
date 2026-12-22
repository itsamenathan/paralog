import { expect, test, type Page } from "@playwright/test";
import { authenticate, seedEntry } from "./editor-fixtures";

const dayFor = (browserName: string) => browserName === "webkit" ? "2093-06-12" : "2093-06-10";

test.beforeEach(async ({ page }) => { await authenticate(page); });

const heatmapCell = (page: Page, label: string) => page.locator(".widget-calendar").getByRole("button", { name: label });

test("Today follows the clock past midnight, and the open Day stays open", async ({ page }) => {
  await page.clock.install({ time: new Date("2093-05-31T23:58:00") });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sunday, May 31, 2093" })).toBeVisible();
  await page.clock.fastForward("05:00");
  await expect(page.getByRole("heading", { name: "Sunday, May 31, 2093" })).toBeVisible();
  await page.locator(".today-button").click();
  await expect(page.getByRole("heading", { name: "Monday, June 1, 2093" })).toBeVisible();
  await expect(page).toHaveURL(/date=2093-06-01/);
});

test("the calendar and Writing stats follow a save made on another device", async ({ page, browserName }) => {
  const date = dayFor(browserName);
  await seedEntry(page, date, "Only these words were here.\n");
  const next = String(Number(date.slice(-2)) + 1);
  await expect(heatmapCell(page, `June ${next}, 2093: 0 words`)).toBeVisible();
  const words = page.locator(".widget-stats dl div").filter({ hasText: "Words this month" }).locator("dd");
  const before = Number(await words.first().textContent());
  await page.request.put(`/api/entries?date=2093-06-${next}`, { data: { content: "Three more words.\n" } });
  await expect(heatmapCell(page, `June ${next}, 2093: 3 words`)).toBeVisible();
  await expect(words.first()).toHaveText(String(before + 3));
});

test("Revisions belong to the Day they were opened for, and a failure says so", async ({ page, browserName }) => {
  const date = dayFor(browserName);
  await seedEntry(page, date, `First draft of the day ${Date.now()}.\n`);
  await page.request.put(`/api/entries?date=${date}`, { data: { content: "Second draft.\n" } });
  const openRevisions = async () => {
    await page.getByRole("button", { name: "More tools" }).click();
    await page.getByRole("menuitem", { name: /Revisions/ }).click();
  };
  await openRevisions();
  await expect(page.getByRole("dialog").getByText("First draft of the day").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Previous day" }).click();
  await page.route("**/api/revisions?*", (route) => route.abort());
  await openRevisions();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Could not load the revisions.");
  await expect(page.getByRole("dialog").getByText("First draft of the day")).toHaveCount(0);
});

test("settings load once the server answers, after a first attempt that failed", async ({ page }) => {
  let failing = true;
  await page.route("**/api/settings", (route) => failing ? route.abort() : route.continue());
  await page.goto("/");
  await expect(page.locator(".live-editor-host .cm-editor")).toBeVisible();
  failing = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(async () => {
    await page.locator(".side-actions").getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 500 });
  }).toPass();
});
