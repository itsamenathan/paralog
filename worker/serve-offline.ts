import {
  APP_FILES_PATH,
  CLEAR_PRIVATE_MESSAGE,
  LIVE_STREAM_PATH,
  NETWORK_FIRST_PATHS,
  OFFLINE_RESPONSE_HEADER,
  RUNTIME_CACHE_PREFIX,
  SHELL_CACHE_PREFIX,
} from "../lib/offline-contract";

// Attachments larger than this are still served, but not kept for offline use:
// a handful of videos would otherwise fill the device's storage quota.
const MAX_CACHED_FILE_BYTES = 10 * 1024 * 1024;

// Copies of journal answers. The name only changes when their format does,
// because a new name discards what every device keeps.
const RUNTIME_CACHE = `${RUNTIME_CACHE_PREFIX}-v6`;

const FIXED_FILES = ["/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png", "/notification-badge.png"];

// What the worker uses of its global scope, so tests can hand it another.
export type OfflineScope = Pick<ServiceWorkerGlobalScope, "addEventListener" | "caches" | "fetch" | "location" | "skipWaiting"> & { clients: Pick<Clients, "claim"> };

// One name per build, so a new version is stored whole beside the one in use.
function shellCacheName(files: string[]) {
  let hash = 0;
  for (const character of files.join("\n")) hash = (Math.imul(hash, 31) + character.codePointAt(0)!) | 0;
  return `${SHELL_CACHE_PREFIX}-${(hash >>> 0).toString(36)}`;
}

// A cached copy keeps the journal readable offline, but it describes an earlier
// visit rather than what the server holds now. The marker lets the app tell the
// two apart, so a single failed request cannot pass an old entry off as the
// current one and replace newer writing with it.
function offlineCopy(response: Response | undefined) {
  if (!response) return undefined;
  const headers = new Headers(response.headers);
  headers.set(OFFLINE_RESPONSE_HEADER, "1");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function cacheable(url: URL, response: Response) {
  // The Cache API only stores complete responses; partial content makes it throw.
  if (response.status !== 200) return false;
  if (!url.pathname.startsWith("/api/files") && !url.pathname.startsWith("/attachments/")) return true;
  const length = Number(response.headers.get("Content-Length"));
  return Number.isFinite(length) && length > 0 && length <= MAX_CACHED_FILE_BYTES;
}

export function serveOffline(worker: OfflineScope, appFiles: string[]) {
  const { caches } = worker;
  const shellFiles = [...FIXED_FILES, ...appFiles];
  const shellCache = shellCacheName(shellFiles);

  // The whole app is stored on installing, including the parts it only loads when
  // needed: the visit that installs the worker may be the last one online.
  async function install() {
    await (await caches.open(shellCache)).addAll(shellFiles);
    await worker.skipWaiting();
  }

  async function activate() {
    for (const name of await caches.keys()) {
      if (name !== shellCache && name !== RUNTIME_CACHE) await caches.delete(name);
    }
    const runtime = await caches.open(RUNTIME_CACHE);
    // Earlier versions kept every build's scripts among the journal's answers.
    for (const request of await runtime.keys()) {
      if (new URL(request.url).pathname.startsWith("/_next/")) await runtime.delete(request);
    }
    await worker.clients.claim();
    // The page that installed this worker was loaded without it.
    try {
      const home = await worker.fetch("/");
      if (home.status === 200) await runtime.put("/", home);
    } catch { /* Opening the journal again stores it. */ }
  }

  // Keeping an offline copy is best-effort. A failure here must not turn a
  // response the network already delivered into an error.
  async function keep(cacheName: string, key: string, response: Response) {
    try {
      await (await caches.open(cacheName)).put(key, response.clone());
    } catch { /* The next request can store it. */ }
  }

  const kept = async (key: string) => offlineCopy(await (await caches.open(RUNTIME_CACHE)).match(key));

  // Pages differ by path, never by query: which Day is open is up to the client.
  async function page(request: Request, url: URL) {
    try {
      const response = await worker.fetch(request);
      if (response.status === 200) await keep(RUNTIME_CACHE, url.pathname, response);
      return response;
    } catch {
      return await kept(url.pathname) ?? (url.pathname === "/" ? Response.error() : Response.redirect(new URL("/", url).href));
    }
  }

  async function networkFirst(request: Request, url: URL) {
    try {
      const response = await worker.fetch(request);
      if (cacheable(url, response)) await keep(RUNTIME_CACHE, request.url, response);
      return response;
    } catch {
      return await kept(request.url) ?? Response.error();
    }
  }

  // The name of a built file changes with its content, so a copy is never stale.
  async function appFile(request: Request) {
    const stored = await (await caches.open(shellCache)).match(request.url);
    if (stored) return stored;
    const response = await worker.fetch(request);
    if (response.status === 200) await keep(shellCache, request.url, response);
    return response;
  }

  function answer(request: Request): Promise<Response> | undefined {
    if (request.method !== "GET") return undefined;
    const url = new URL(request.url);
    if (url.origin !== worker.location.origin || url.pathname === LIVE_STREAM_PATH) return undefined;
    // Following an attachment link is a navigation too, but its answer is a file.
    const isFile = url.pathname.startsWith("/attachments/") || url.pathname.startsWith("/api/");
    if (request.mode === "navigate" && !isFile) return page(request, url);
    // Byte ranges are asked for by media players and PDF viewers. Partial
    // answers cannot be cached; a complete copy still answers them offline, as a
    // server without range support would.
    if (request.headers.has("range")) return worker.fetch(request).catch(async () => await kept(request.url) ?? Response.error());
    if (NETWORK_FIRST_PATHS.some((prefix) => url.pathname.startsWith(prefix))) return networkFirst(request, url);
    if (url.pathname.startsWith(APP_FILES_PATH) || FIXED_FILES.includes(url.pathname)) return appFile(request);
    return undefined;
  }

  worker.addEventListener("install", (event) => event.waitUntil(install()));
  worker.addEventListener("activate", (event) => event.waitUntil(activate()));
  worker.addEventListener("message", (event) => {
    if (event.data?.type === CLEAR_PRIVATE_MESSAGE) event.waitUntil(caches.delete(RUNTIME_CACHE));
  });
  worker.addEventListener("fetch", (event) => {
    const response = answer(event.request);
    if (response) event.respondWith(response);
  });
}
