import net from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { OFFLINE_RESPONSE_HEADER, RUNTIME_CACHE_PREFIX } from "../../lib/offline-contract";
import { authenticate, seedEntry } from "./editor-fixtures";

// Every other spec runs with the service worker blocked and fakes the offline
// marker by hand. This one runs the real worker to check what the offline
// device contract promises: opened Entries and calendar months stay readable
// without a network, live data is fetched network-first, and signing out leaves
// no journal text on the device. The app only registers the worker when built for
// production, so playwright.config.ts runs this spec in its own "-service-worker"
// projects against a server serving the build (run `vp build` first), with
// service workers allowed.

const writtenText = "The lighthouse keeper logged a quiet tide and a single ferry before dusk.";
const documentText = `${writtenText}\n\nSecond paragraph about the supper that followed.\n`;
const dayFor = (browserName: string) => browserName === "webkit" ? "2094-05-02" : "2094-05-01";

type Answer = { status: number; offline: string | null; body: string };

// What the page itself sees for a GET: the same path the app takes, through the
// service worker that controls it.
async function get(page: Page, url: string): Promise<Answer> {
  return page.evaluate(async ({ target, header }) => {
    const response = await fetch(target);
    return { status: response.status, offline: response.headers.get(header), body: await response.text() };
  }, { target: url, header: OFFLINE_RESPONSE_HEADER });
}

// The text of every response held in Cache Storage, with the cache it is in.
async function cachedBodies(page: Page): Promise<{ cache: string; url: string; body: string }[]> {
  return page.evaluate(async () => {
    const found: { cache: string; url: string; body: string }[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        found.push({ cache: name, url: request.url, body: response ? await response.text() : "" });
      }
    }
    return found;
  });
}

// Opens the Day with the worker in control of the page, and waits until the
// worker has kept the Entry and the month's calendar for offline use.
async function openWithWorker(page: Page, date: string) {
  await authenticate(page);
  await page.setViewportSize({ width: 900, height: 700 });
  await seedEntry(page, date, documentText);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // The first load happened before the worker took control, so open the Day
  // again through it.
  await page.reload();
  await expect(page.locator(".live-editor-host .cm-editor")).toBeVisible();
  await expect(page.locator(".cm-line").filter({ hasText: writtenText }).first()).toBeVisible();
  expect((await get(page, `/api/calendar?month=${date.slice(0, 7)}`)).status).toBe(200);
  await expect.poll(async () => (await cachedBodies(page)).map((item) => item.url).join("\n")).toContain(`/api/entries?date=${date}`);
  await expect.poll(async () => (await cachedBodies(page)).map((item) => item.url).join("\n")).toContain(`/api/calendar?month=${date.slice(0, 7)}`);
}

// A second address for the server that can be taken away, which is what a lost
// network looks like to the worker. Playwright's own offline switch will not do:
// in WebKit it fails the page's requests before the service worker sees them.
async function serverThatCanGoAway(target: string) {
  const { hostname, port } = new URL(target);
  const sockets = new Set<net.Socket>();
  const relay = net.createServer((incoming) => {
    const outgoing = net.connect(Number(port), hostname);
    for (const socket of [incoming, outgoing]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
      socket.on("close", () => { sockets.delete(socket); incoming.destroy(); outgoing.destroy(); });
    }
    incoming.pipe(outgoing).pipe(incoming);
  });
  await new Promise<void>((resolve) => { relay.listen(0, "127.0.0.1", resolve); });
  return {
    url: `http://127.0.0.1:${(relay.address() as net.AddressInfo).port}`,
    goAway() {
      relay.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

test("serves an opened Entry and its calendar month from the device when the network is down, marked offline", async ({ browser, baseURL, browserName }) => {
  const date = dayFor(browserName);
  const server = await serverThatCanGoAway(baseURL!);
  const page = await browser.newPage({ baseURL: server.url });
  await openWithWorker(page, date);

  const online = await get(page, `/api/entries?date=${date}`);
  expect(online.status).toBe(200);
  expect(online.offline).toBeNull();

  server.goAway();

  const entry = await get(page, `/api/entries?date=${date}`);
  expect(entry.status).toBe(200);
  expect(entry.offline).toBe("1");
  expect(JSON.parse(entry.body).content).toContain(writtenText);

  const calendar = await get(page, `/api/calendar?month=${date.slice(0, 7)}`);
  expect(calendar.offline).toBe("1");
  expect(calendar.body).toContain(date);

  // The app itself opens offline too, and shows the Entry it kept.
  await page.reload();
  await expect(page.locator(".live-editor-host .cm-editor")).toBeVisible();
  await expect(page.locator(".cm-line").filter({ hasText: writtenText }).first()).toBeVisible();
  await page.close();
});

test("one visit is enough to write offline, and the app opens on the journal after visiting Attachments", async ({ browser, baseURL }) => {
  const server = await serverThatCanGoAway(baseURL!);
  const page = await browser.newPage({ baseURL: server.url });
  await authenticate(page);
  // Signing in reloads the page once; no page is loaded again after the worker takes over.
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await expect.poll(async () => (await cachedBodies(page)).some((item) => new URL(item.url).pathname === "/" && item.body.includes('"page":"journal"'))).toBe(true);
  await page.goto("/attachments");
  await expect(page.getByRole("heading", { name: "Files and photos" })).toBeVisible();

  server.goAway();
  await page.goto("/");
  await expect(page.locator(".live-editor-host .cm-editor")).toBeVisible();
  await page.locator(".live-editor-host .cm-content").click();
  await page.keyboard.type("Written without a network.");
  await expect(page.locator(".save-control")).toHaveText("Saved offline");
  await page.close();
});

test("asks the server first, so a change made elsewhere is not hidden by the device copy", async ({ page, browserName }) => {
  const date = dayFor(browserName);
  await openWithWorker(page, date);

  const changed = "The ferry came back at midnight and the keeper wrote that down instead.";
  const saved = await page.request.put(`/api/entries?date=${date}`, { data: { content: `${changed}\n` } });
  expect(saved.ok()).toBeTruthy();

  const answer = await get(page, `/api/entries?date=${date}`);
  expect(answer.offline).toBeNull();
  expect(JSON.parse(answer.body).content).toContain(changed);
  expect(answer.body).not.toContain(writtenText);
});

test("signing out leaves no readable journal text in the device caches", async ({ page, browserName }) => {
  const date = dayFor(browserName);
  // Signing out first looks up this device's push subscription. Playwright's
  // WebKit for Linux has no push service, and there that lookup freezes the
  // whole page, so it is answered with "none" as on a device without one.
  if (browserName === "webkit") await page.addInitScript(() => {
    PushManager.prototype.getSubscription = () => Promise.resolve(null);
  });
  await openWithWorker(page, date);

  // The copies exist before signing out, so the check below cannot pass for lack of any.
  const before = await cachedBodies(page);
  expect(before.some((item) => item.body.includes(writtenText))).toBe(true);

  const reloaded = page.waitForNavigation();
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await reloaded;
  await page.waitForLoadState("load");

  const after = await cachedBodies(page);
  expect(after.filter((item) => item.body.includes(writtenText)).map((item) => `${item.cache} ${item.url}`)).toEqual([]);
  expect(after.filter((item) => item.cache.startsWith(RUNTIME_CACHE_PREFIX) && item.url.includes("/api/")).map((item) => item.url)).toEqual([]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("paralog:entry:")))).toEqual([]);
});
