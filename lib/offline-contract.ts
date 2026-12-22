// The offline device contract between the app and the service worker.
//
// `public/sw.js` is plain JavaScript with no build step, so it cannot import
// this file and spells these values out itself. This file is the canonical
// definition: every client module that needs one of them imports it from here,
// and `tests/unit/offline-contract.test.mjs` loads the real service worker and
// fails when it stops agreeing. Signing out leaves no readable journal text on
// the device only while both sides agree.

// Every cache the app creates starts with this, so a clean-up by prefix reaches
// them all.
export const CACHE_PREFIX = "paralog-";

// The service worker's offline copies of journal responses (Entries, calendar
// months, attachments). Names carry a version suffix after this prefix.
export const RUNTIME_CACHE_PREFIX = `${CACHE_PREFIX}runtime`;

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
  "/_next/",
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
