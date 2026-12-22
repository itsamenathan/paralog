import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "vite-plus/test";
import { serveOffline } from "../../worker/serve-offline.ts";
import {
  APP_FILES_PATH,
  CACHE_PREFIX,
  CLEAR_PRIVATE_MESSAGE,
  LIVE_STREAM_PATH,
  NETWORK_FIRST_PATHS,
  OFFLINE_RESPONSE_HEADER,
  RUNTIME_CACHE_PREFIX,
  UNCACHED_API_PATHS,
} from "../../lib/offline-contract.ts";

// Drives the service worker's offline rules through its events, with an
// in-memory Cache Storage and a network that can be taken away.

const root = path.resolve(import.meta.dirname, "../..");
const ORIGIN = "https://paralog.test";
const EDITOR_CHUNK = `${APP_FILES_PATH}editor-abc123.js`;

const keyOf = (request) => typeof request === "string" ? new URL(request, ORIGIN).href : request.url;

function fakeCaches(network) {
  const stores = new Map();
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  return {
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    open: async (name) => {
      const entries = store(name);
      return {
        put: async (request, response) => { entries.set(keyOf(request), response); },
        match: async (request) => entries.get(keyOf(request))?.clone(),
        keys: async () => [...entries.keys()].map((url) => ({ url })),
        delete: async (request) => entries.delete(keyOf(request)),
        addAll: async (requests) => { for (const request of requests) entries.set(keyOf(request), await network(request)); },
      };
    },
  };
}

function loadServiceWorker({ appFiles = [EDITOR_CHUNK], caches } = {}) {
  const listeners = {};
  const state = { online: true, requests: [], answer: () => "{}" };
  const network = async (request) => {
    const { pathname } = new URL(keyOf(request));
    state.requests.push(pathname);
    if (!state.online) throw new TypeError("Failed to fetch");
    const body = state.answer(pathname);
    return new Response(body, { status: 200, headers: { "Content-Length": String(body.length), "Content-Type": "application/json" } });
  };
  caches ??= fakeCaches(network);
  serveOffline({
    location: { origin: ORIGIN },
    addEventListener: (type, listener) => { (listeners[type] ||= []).push(listener); },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
    caches,
    fetch: network,
  }, appFiles);

  async function dispatch(type, event) {
    const waits = [];
    let answer;
    const full = { ...event, waitUntil: (promise) => waits.push(promise), respondWith: (promise) => { answer = promise; } };
    for (const listener of listeners[type] || []) listener(full);
    await Promise.all(waits);
    return { intercepted: answer !== undefined, answer };
  }
  const get = (pathname, mode = "cors", headers = {}) => dispatch("fetch", { request: { method: "GET", url: `${ORIGIN}${pathname}`, mode, headers: new Headers(headers) } });

  return {
    caches,
    state,
    install: async () => { await dispatch("install", {}); await dispatch("activate", {}); },
    message: (data) => dispatch("message", { data }),
    // A GET for `pathname` as the page would make it.
    get,
    range: (pathname) => get(pathname, "cors", { range: "bytes=0-1" }),
    // Opening a page, as a link, the address bar or the installed app does.
    open: async (pathname) => (await get(pathname, "navigate")).answer,
  };
}

const probe = (prefix) => prefix.endsWith("/") ? `${prefix}probe` : `${prefix}?probe=1`;
const apiDirectories = fs.readdirSync(path.join(root, "app", "api"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
const matches = (prefix, pathname) => pathname.startsWith(prefix);

test("every network-first path is answered from the offline copy, marked as offline, when the network fails", async () => {
  for (const prefix of NETWORK_FIRST_PATHS) {
    const worker = loadServiceWorker();
    const pathname = probe(prefix);

    const online = await worker.get(pathname);
    assert.ok(online.intercepted, `${prefix} is not handled by the service worker`);
    const fresh = await online.answer;
    assert.equal(fresh.headers.get(OFFLINE_RESPONSE_HEADER), null, `${prefix}: a live answer must not carry the offline marker`);

    worker.state.online = false;
    const offline = await worker.get(pathname);
    const copy = await offline.answer;
    assert.equal(copy.headers.get(OFFLINE_RESPONSE_HEADER), "1", `${prefix}: the offline copy must carry ${OFFLINE_RESPONSE_HEADER}`);
  }
});

test("paths declared uncached are left to the network", async () => {
  const worker = loadServiceWorker();
  for (const prefix of UNCACHED_API_PATHS) {
    assert.equal((await worker.get(probe(prefix))).intercepted, false, `${prefix} must not be intercepted by the service worker`);
  }
});

test("the live change stream is left to the network", async () => {
  assert.equal((await loadServiceWorker().get(LIVE_STREAM_PATH)).intercepted, false);
});

// Pages by what they hold, as the server would answer them.
const pages = (pathname) => pathname === "/" ? "journal" : pathname === "/attachments" ? "attachments" : "{}";

test("the first visit is enough to open the journal and its editor offline", async () => {
  const worker = loadServiceWorker();
  worker.state.answer = pages;
  await worker.install();
  worker.state.online = false;
  assert.equal(await (await worker.open("/")).text(), "journal");
  assert.equal(await (await worker.open("/?date=2026-07-11")).text(), "journal", "a Day never opened before");
  assert.equal(await (await (await worker.get(EDITOR_CHUNK)).answer).text(), "{}");
});

test("the installed app opens offline on the journal whatever page was open last", async () => {
  const worker = loadServiceWorker();
  worker.state.answer = () => "sign in";
  await worker.install();
  worker.state.answer = pages;
  await worker.open("/?date=2026-07-11");
  await worker.open("/attachments?entry=2026-07-11");
  worker.state.online = false;
  assert.equal(await (await worker.open("/")).text(), "journal", "neither the sign-in page nor Attachments");
  assert.equal(await (await worker.open("/attachments")).text(), "attachments");
  const elsewhere = await worker.open("/tags/never-opened");
  assert.equal(elsewhere.headers.get("location"), `${ORIGIN}/`);
});

test("built files come from the device without asking the network, and a new version drops the old ones", async () => {
  const worker = loadServiceWorker();
  const runtime = await worker.caches.open(`${RUNTIME_CACHE_PREFIX}-v6`);
  await runtime.put(`${APP_FILES_PATH}from-an-old-build.js`, new Response("old"));
  await runtime.put("/api/entries?date=2026-07-11", new Response("kept"));
  await worker.install();
  worker.state.requests.length = 0;
  await (await worker.get(EDITOR_CHUNK)).answer;
  assert.deepEqual(worker.state.requests, []);

  const newChunk = `${APP_FILES_PATH}editor-def456.js`;
  await loadServiceWorker({ appFiles: [newChunk], caches: worker.caches }).install();
  const stored = [];
  for (const name of await worker.caches.keys()) stored.push(...(await (await worker.caches.open(name)).keys()).map(({ url }) => new URL(url).pathname));
  assert.deepEqual(stored.filter((pathname) => pathname.startsWith("/_next/")), [newChunk]);
  assert.ok(stored.includes("/api/entries"), "updating keeps the journal's offline copies");
});

test("a complete offline copy answers a request for part of a file, and large files are not kept", async () => {
  const worker = loadServiceWorker();
  worker.state.answer = (pathname) => "x".repeat(pathname.includes("large") ? 10 * 1024 * 1024 + 1 : 10);
  for (const name of ["small", "large"]) await (await worker.get(`/attachments/${name}.mp4`)).answer;
  worker.state.online = false;
  assert.equal((await (await worker.range("/attachments/small.mp4")).answer).status, 200);
  assert.equal((await (await worker.range("/attachments/large.mp4")).answer).type, "error");
});

test("every API route directory is either network-first or declared uncached, never both", () => {
  assert.ok(apiDirectories.length > 0);
  for (const directory of apiDirectories) {
    const route = `/api/${directory}`;
    const networkFirst = NETWORK_FIRST_PATHS.some((prefix) => matches(prefix, route));
    const uncached = UNCACHED_API_PATHS.some((prefix) => matches(prefix, route));
    assert.ok(networkFirst || uncached, `${route} is in neither NETWORK_FIRST_PATHS nor UNCACHED_API_PATHS in lib/offline-contract.ts; decide whether it is kept for offline use`);
    assert.ok(!(networkFirst && uncached), `${route} is both network-first and uncached`);
  }
  for (const prefix of UNCACHED_API_PATHS) {
    assert.ok(apiDirectories.includes(prefix.replace("/api/", "")), `${prefix} is declared uncached but is not an API route directory`);
  }
});

test("the clear message removes every offline copy of the journal and leaves only paralog caches behind", async () => {
  const worker = loadServiceWorker();
  await worker.install();
  await (await worker.get(probe(NETWORK_FIRST_PATHS[0]))).answer;

  const before = await worker.caches.keys();
  assert.ok(before.some((name) => name.startsWith(RUNTIME_CACHE_PREFIX)), "the service worker keeps its offline copies under the runtime cache prefix");
  assert.ok(before.every((name) => name.startsWith(CACHE_PREFIX)), `every service worker cache name starts with ${CACHE_PREFIX}`);

  await worker.message({ type: CLEAR_PRIVATE_MESSAGE });
  const after = await worker.caches.keys();
  assert.ok(!after.some((name) => name.startsWith(RUNTIME_CACHE_PREFIX)), `${CLEAR_PRIVATE_MESSAGE} must delete the runtime cache`);
});

test("the client names the offline contract only in lib/offline-contract.ts", () => {
  const literals = [OFFLINE_RESPONSE_HEADER, RUNTIME_CACHE_PREFIX, CLEAR_PRIVATE_MESSAGE, APP_FILES_PATH];
  const found = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (/\.(ts|tsx)$/.test(entry.name) && file !== path.join(root, "lib", "offline-contract.ts")) {
        const source = fs.readFileSync(file, "utf8");
        for (const literal of literals) if (source.includes(`"${literal}"`)) found.push(`${path.relative(root, file)} spells out ${literal}`);
      }
    }
  };
  for (const directory of ["app", "client", "components", "lib", "server", "worker"]) visit(path.join(root, directory));
  assert.deepEqual(found, []);
});
