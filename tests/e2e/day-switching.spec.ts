import { expect, test, type Page } from "@playwright/test";
import { authenticate, seedEntry } from "./editor-fixtures";

const monday = (browserName: string) => browserName === "webkit" ? "2096-03-12" : "2096-03-05";
const tuesday = (browserName: string) => browserName === "webkit" ? "2096-03-13" : "2096-03-06";
const mondayText = "Monday has writing of its own.\n";
const tuesdayText = "Tuesday has different writing entirely.\n";
const line = (page: Page, text: string) => page.locator(".cm-line").filter({ hasText: text });
const stored = async (page: Page, date: string) => (await (await page.request.get(`/api/entries?date=${date}`)).json()).content as string;

test.beforeEach(async ({ page, browserName }) => {
  await authenticate(page);
  await page.request.put(`/api/entries?date=${tuesday(browserName)}`, { data: { content: tuesdayText } });
  await seedEntry(page, monday(browserName), mondayText);
});

async function openTuesday(page: Page) {
  await page.getByRole("button", { name: "Next day", exact: true }).click();
  await expect(line(page, "Tuesday has different")).toBeVisible();
}

test("undo after changing Day leaves the open Entry alone, and the cursor starts at its end", async ({ page, browserName }) => {
  await openTuesday(page);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(line(page, "Tuesday has different")).toBeVisible();
  await expect(line(page, "Monday has writing")).toHaveCount(0);
  // Longer than the autosave pause.
  await page.waitForTimeout(1_500);
  expect(await stored(page, tuesday(browserName))).toBe(tuesdayText);
  await page.locator(".live-editor-host .cm-content").focus();
  await page.keyboard.type("Typed at the end.");
  await expect.poll(() => stored(page, tuesday(browserName))).toBe(`${tuesdayText}Typed at the end.\n`);
});

test("a file still uploading when the Day changes is linked from the Day it was pasted into", async ({ page, browserName }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/uploads", async (route) => { await held; await route.continue(); });
  await page.locator(".live-editor-host .cm-content").evaluate((element) => {
    const data = new DataTransfer();
    data.items.add(new File(["hello"], "note.txt", { type: "text/plain" }));
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
    // WebKit ignores clipboardData passed to the constructor.
    if (!event.clipboardData?.files.length) Object.defineProperty(event, "clipboardData", { value: data });
    element.dispatchEvent(event);
  });
  await openTuesday(page);
  release();
  await expect.poll(() => stored(page, monday(browserName))).toContain("[note.txt](");
  expect(await stored(page, tuesday(browserName))).toBe(tuesdayText);
});

test("a location found after the Day changes is added to the Day it was asked for", async ({ page, context, browserName }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 45.5, longitude: -122.6 });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/location?*", async (route) => { await held; await route.fulfill({ json: { label: "Portland, Oregon" } }); });
  const asked = page.waitForRequest("**/api/location?*");
  await page.getByRole("button", { name: "More tools" }).click();
  await page.getByRole("menuitem", { name: /Add location/ }).click();
  await asked;
  await openTuesday(page);
  release();
  await expect.poll(() => stored(page, monday(browserName))).toContain("location: Portland, Oregon");
  expect(await stored(page, tuesday(browserName))).toBe(tuesdayText);
  await expect(page.locator(".location-feedback")).toHaveCount(0);
});
