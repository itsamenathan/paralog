import { expect, test, type Page } from "@playwright/test";
import { authenticate, seedEntry } from "./editor-fixtures";

const dayFor = (browserName: string) => browserName === "webkit" ? "2092-04-02" : "2092-04-01";
const stored = async (page: Page, date: string) => (await (await page.request.get(`/api/entries?date=${date}`)).json()).content as string;

async function pasteFiles(page: Page, files: { name: string; bytes: number }[]) {
  await page.locator(".live-editor-host .cm-content").evaluate((element, given) => {
    const data = new DataTransfer();
    for (const { name, bytes } of given) data.items.add(new File([new Uint8Array(bytes)], name, { type: "text/plain" }));
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
    // WebKit ignores clipboardData passed to the constructor.
    if (!event.clipboardData?.files.length) Object.defineProperty(event, "clipboardData", { value: data });
    element.dispatchEvent(event);
  }, files);
}

test.beforeEach(async ({ page, browserName }) => {
  await authenticate(page);
  await seedEntry(page, dayFor(browserName), "The first line of this Entry.\n\nThe last line of this Entry.\n");
});

test("a link goes where its file was pasted, however much is written while it uploads", async ({ page, browserName }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/uploads", async (route) => { await held; await route.continue(); });
  const first = page.locator(".cm-line").filter({ hasText: "The first line" });
  await expect(async () => {
    await first.click();
    await expect(page.locator(".live-editor-host .cm-editor")).toHaveClass(/cm-focused/, { timeout: 500 });
  }).toPass();
  await page.keyboard.press("End");
  await pasteFiles(page, [{ name: "note.txt", bytes: 5 }]);
  await expect(page.getByText("Uploading…")).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.type("Written meanwhile. ");
  release();
  await expect.poll(() => stored(page, dayFor(browserName))).toMatch(/^Written meanwhile\. The first line of this Entry\.\n\[note\.txt\]\([^)]+\)\n\n\nThe last line/);
  // The cursor stayed with the writing.
  await page.keyboard.type("Still here. ");
  await expect.poll(() => stored(page, dayFor(browserName))).toContain("Written meanwhile. Still here. The first line");
});

test("a refused file says why, and the ones beside it are still linked", async ({ page, browserName }) => {
  await pasteFiles(page, [{ name: "film.txt", bytes: 26 * 1024 * 1024 }, { name: "kept.txt", bytes: 5 }]);
  await expect(page.locator(".editor-upload-feedback")).toHaveText("film.txt was not uploaded. Files must be 25 MB or smaller.");
  await expect.poll(() => stored(page, dayFor(browserName))).toContain("[kept.txt](");
});

test("the library shows the answer to the latest search, not the slowest one", async ({ page }) => {
  await page.goto("/attachments");
  await expect(page.locator(".attachment-grid[aria-busy=false]")).toBeVisible();
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/attachments?*", async (route) => {
    if (!new URL(route.request().url()).searchParams.get("q")) { await held; }
    await route.continue();
  });
  // Changing the type asks without a search, and that answer is held back.
  await page.getByLabel("File type").selectOption("document");
  await page.getByPlaceholder("Search filenames and paths").fill("nothing-is-called-this");
  await expect(page.getByText("0 results")).toBeVisible();
  const late = page.waitForResponse((response) => response.url().includes("/api/attachments?") && !response.url().includes("q="));
  release();
  await late;
  await page.waitForTimeout(300);
  await expect(page.getByText("0 results")).toBeVisible();
});
