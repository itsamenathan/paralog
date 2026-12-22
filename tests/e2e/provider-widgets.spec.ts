import { expect, test } from "@playwright/test";
import { authenticate } from "./editor-fixtures";

test("the journal asks only for the Activity of Providers whose Widget is shown, and shows it", async ({ page }) => {
  await authenticate(page);
  const original = await (await page.request.get("/api/settings")).json();
  const requested: string[][] = [];
  await page.route("**/api/activity?*", (route) => {
    const providers = new URL(route.request().url()).searchParams.getAll("provider");
    requested.push(providers);
    return route.fulfill({ json: { activities: providers.map((provider) => ({ provider, source: `From ${provider}`, title: "Activity", kind: "summary", total: 1, totalLabel: "1 thing", itemUnit: { singular: "thing", plural: "things" }, items: [{ id: "a", label: `${provider} item`, count: 1 }] })) } });
  });
  try {
    await page.goto("/?date=2026-02-04");
    await expect(page.getByText("github item").first()).toBeVisible();
    await expect(page.getByText("immich item").first()).toBeVisible();
    // Rendering again does not ask again.
    await page.locator(".live-editor-host .cm-content").click();
    await page.waitForTimeout(500);
    expect(new Set(requested.map(String))).toEqual(new Set(["immich,github"]));
    const asked = requested.length;
    expect(asked).toBeLessThanOrEqual(2);

    await page.request.put("/api/settings", { data: { widgetLayout: { ...original.widgetLayout, hidden: ["immich"] } } });
    await page.goto("/?date=2026-02-05");
    await expect(page.getByText("github item").first()).toBeVisible();
    await expect(page.getByText("immich item")).toHaveCount(0);
    expect(new Set(requested.slice(asked).map(String))).toEqual(new Set(["github"]));
  } finally {
    await page.request.put("/api/settings", { data: { widgetLayout: original.widgetLayout } });
  }
});
