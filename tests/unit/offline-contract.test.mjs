import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "vite-plus/test";
import vm from "node:vm";
import {
  CACHE_PREFIX,
  CLEAR_PRIVATE_MESSAGE,
  LIVE_STREAM_PATH,
  NETWORK_FIRST_PATHS,
  OFFLINE_RESPONSE_HEADER,
  RUNTIME_CACHE_PREFIX,
  UNCACHED_API_PATHS,
} from "../../lib/offline-contract.ts";

// The service worker is plain JavaScript with no build step, so it cannot import
// the client's offline contract. Instead of comparing source text, this file
// loads the real public/sw.js into a sandbox and drives it through its event
// interface, so it fails whenever the service worker and the client disagree on
// the offline marker header, the cache names, the clear message or which paths
// are served network-first.

const root = path.resolve(import.meta.dirname, "../..");
const ORIGIN = "https://paralog.test";

function fakeCaches(network) {
  const stores = new Map();
  const keyOf = (request) => typeof request === "string" ? new URL(request, ORIGIN).href : request.url;
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  return {
    stores,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (request) => {
      for (const entries of stores.values()) {
        const found = entries.get(keyOf(request));
        if (found) return found.clone();
      }
      return undefined;
    },
    open: async (name) => ({
      put: async (request, response) => { store(name).set(keyOf(request), response); },
      match: async (request) => store(name).get(keyOf(request))?.clone(),
      addAll: async (requests) => { for (const request of requests) store(name).set(keyOf(request), await network(request)); },
    }),
  };
}

function loadServiceWorker() {
  const listeners = {};
  const state = { online: true };
  const network = async () => {
    if (!state.online) throw new TypeError("Failed to fetch");
    return new Response("{}", { status: 200, headers: { "Content-Length": "2", "Content-Type": "application/json" } });
  };
  const caches = fakeCaches(network);
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, listener) => { (listeners[type] ||= []).push(listener); },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined, matchAll: async () => [] },
  };
  const sandbox = { self, caches, fetch: network, Response, Headers, URL, Request, Promise, Set, Number, Error, Array };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, "public", "sw.js"), "utf8"), sandbox, { filename: "public/sw.js" });

  async function dispatch(type, event) {
    const waits = [];
    let answer;
    const full = { ...event, waitUntil: (promise) => waits.push(promise), respondWith: (promise) => { answer = promise; } };
    for (const listener of listeners[type] || []) listener(full);
    await Promise.all(waits);
    return { intercepted: answer !== undefined, answer };
  }

  return {
    caches,
    state,
    install: () => dispatch("install", {}),
    message: (data) => dispatch("message", { data }),
    // A GET for `pathname` as the browser would make it for the page.
    get: (pathname) => dispatch("fetch", { request: { method: "GET", url: `${ORIGIN}${pathname}`, mode: "cors", headers: new Headers() } }),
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

test("the live change stream is never answered from a cache", async () => {
  const worker = loadServiceWorker();
  const streamed = await worker.get(LIVE_STREAM_PATH);
  assert.ok(streamed.intercepted);
  worker.state.online = false;
  await assert.rejects((await worker.get(LIVE_STREAM_PATH)).answer);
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
  const literals = [OFFLINE_RESPONSE_HEADER, RUNTIME_CACHE_PREFIX, CLEAR_PRIVATE_MESSAGE];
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
  for (const directory of ["app", "client", "components", "lib", "server"]) visit(path.join(root, directory));
  assert.deepEqual(found, []);
});
