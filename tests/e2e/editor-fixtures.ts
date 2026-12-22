import { expect, type Page } from "@playwright/test";

// Where the server under test keeps its journal; set per group by scripts/test-browsers.mjs.
export const dataDir = process.env.PARALOG_E2E_DATA_DIR || ".test-data/e2e";

export async function authenticate(page: Page) {
  await page.goto("/");
  const response = await page.request.post("/api/auth/login", { data: { password: "paralog" } });
  expect(response.ok()).toBeTruthy();
}

export async function seedEntry(page: Page, date: string, content: string) {
  // Disconnect the open entry before replacing its server-side fixture. Otherwise
  // the synchronization channel correctly reports the fixture reset as a remote
  // edit and presents the conflict UI. Leaving sends any writing still waiting,
  // so the reset waits for that save to land rather than racing it. The page
  // left on is outside the app but shares its origin, so the writing the app
  // cached locally can be cleared too: reopening would otherwise rightly offer
  // it as a conflict with the fixture.
  await page.goto("/icon.svg");
  await page.waitForTimeout(500);
  const response = await page.request.put(`/api/entries?date=${date}`, {
    data: { content },
  });
  expect(response.ok()).toBeTruthy();
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("paralog:entry:") || key.startsWith("paralog:calendar:")) localStorage.removeItem(key);
    }
  });
  // Reopening from a blank page keeps load timing the same as a fresh visit.
  await page.goto("about:blank");
  await page.goto(`/?date=${date}`);
  await expect(page.locator(".live-editor-host .cm-editor")).toBeVisible();
  // Live Preview hides heading, quote, and list markers on every line but the
  // one holding the cursor, so the rendered line is matched without them.
  const sample = content.split("\n").find((line) => line.length > 20)?.replace(/^(#{1,6}\s+|>\s+|[-*+]\s+(\[[ xX]\]\s+)?)/, "") ?? "";
  await expect(page.locator(".cm-line").filter({ hasText: sample }).first()).toBeVisible();
}

export async function sourceValue(page: Page) {
  await setEditorView(page, "source");
  const value = await page.locator("textarea.source-editor").inputValue();
  await setEditorView(page, "rich");
  await expect(page.locator(".live-editor-host .cm-editor")).toBeVisible();
  return value;
}

export async function setEditorView(page: Page, target: "rich" | "source" | "preview") {
  const control = page.locator(".view-cycle");
  for (let step = 0; step < 3; step += 1) {
    if (await control.getAttribute("data-view") === target) return;
    await control.click();
  }
  await expect(control).toHaveAttribute("data-view", target);
}

// Clicking at a point measured earlier can miss. The entry is re-seeded between
// passes, and on a loaded machine the surrounding layout can still be settling
// when the click is dispatched. A missed click leaves the editor unfocused and
// silently drops whatever is typed next, which surfaces much later as a
// confusing assertion about text that never arrived. Re-measuring the point and
// retrying until the editor holds focus keeps that from being a coin flip.
export async function clickInEditor(page: Page, point: () => Promise<{ x: number; y: number }>) {
  await expect(async () => {
    const { x, y } = await point();
    await page.mouse.click(x, y);
    // Short, so a miss is retried against freshly measured coordinates rather
    // than spending the whole budget waiting on the click that already missed.
    await expect(page.locator(".live-editor-host .cm-editor")).toHaveClass(/cm-focused/, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}

export async function lineTextRects(page: Page, startsWith: string) {
  return page.locator(".cm-line").evaluateAll((lines, prefix) => {
    const line = lines.find((candidate) => candidate.textContent?.startsWith(prefix));
    if (!line) throw new Error(`Could not find editor line starting with ${prefix}`);
    const range = document.createRange();
    range.selectNodeContents(line);
    return [...range.getClientRects()]
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => ({
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      }));
  }, startsWith);
}

export async function pointAtTextOffset(
  page: Page,
  startsWith: string,
  offset: number,
) {
  return page.locator(".cm-line").evaluateAll((lines, args) => {
    const line = lines.find((candidate) => candidate.textContent?.startsWith(args.startsWith));
    if (!line) throw new Error(`Could not find editor line starting with ${args.startsWith}`);

    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let remaining = args.offset;
    let textNode = walker.nextNode();
    while (textNode) {
      const length = textNode.textContent?.length ?? 0;
      if (remaining < length) {
        const range = document.createRange();
        range.setStart(textNode, remaining);
        range.setEnd(textNode, Math.min(remaining + 1, length));
        const rect = range.getBoundingClientRect();
        return { x: rect.left + 0.5, y: rect.top + rect.height / 2 };
      }
      remaining -= length;
      textNode = walker.nextNode();
    }
    throw new Error(`Text offset ${args.offset} is outside the matching editor line`);
  }, { startsWith, offset });
}
