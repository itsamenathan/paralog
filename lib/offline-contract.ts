// The offline device contract between the app and the service worker.
//
// Both sides import it, so they cannot disagree. Values that installed devices
// already hold or listen for (cache names, the clear message) must keep working
// for the worker they have now, which is replaced only after they next connect.

// Every cache the app creates starts with this, so a clean-up by prefix reaches
// them all.
export const CACHE_PREFIX = "paralog-";

// The service worker's offline copies of journal responses (Entries, calendar
// months, attachments). Names carry a version suffix after this prefix.
export const RUNTIME_CACHE_PREFIX = `${CACHE_PREFIX}runtime`;

// The app's own files, which hold nothing private. One cache per build.
export const SHELL_CACHE_PREFIX = `${CACHE_PREFIX}shell`;

// Where the build puts scripts and stylesheets. Their names change with their
// content, so the service worker answers them from the device first.
export const APP_FILES_PATH = "/_next/static/";

// Set by the service worker on a cached copy served because the network failed,
// so the app can tell it from a fresh answer.
export const OFFLINE_RESPONSE_HEADER = "X-Paralog-Offline";

// Posted to the service worker to make it drop its offline copies.
export const CLEAR_PRIVATE_MESSAGE = "CLEAR_PRIVATE";

// GET paths (matched by prefix) the service worker tries on the network first
// and keeps the last answer of for offline use.
export const NETWORK_FIRST_PATHS = [
  "/api/entries",
  "/api/calendar",
  "/api/settings",
  "/api/tags",
  "/api/people",
  "/api/references",
  "/api/activity",
  "/api/random-memory",
  "/api/files",
  "/api/attachments",
  "/attachments/",
] as const;

// API route directories the service worker deliberately leaves alone: sign-in,
// writes, third-party photo providers and views that are not kept for offline
// use. Every directory under app/api is in exactly one of these two lists, so
// adding a route forces a decision about whether its answers reach the device.
export const UNCACHED_API_PATHS = [
  "/api/auth",
  "/api/immich",
  "/api/location",
  "/api/maintenance",
  "/api/notifications",
  "/api/properties",
  "/api/revisions",
  "/api/search",
  "/api/stats",
  "/api/uploads",
] as const;

// The live change stream, which is passed to the network and never cached.
export const LIVE_STREAM_PATH = "/api/entries/events";
