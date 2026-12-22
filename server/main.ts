// The production server: `node dist/server/main.js`, after `vp build`.
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { endEntryStreams } from "@/lib/entry-events";
import { log } from "@/lib/log";
import { createApp } from "./app";
import { start } from "./start";
import { flushTelemetry } from "./telemetry";

const SHUTDOWN_GRACE_MS = 5_000;

start();

const client = path.resolve(import.meta.dirname, "../client");
const html = readFileSync(path.join(client, "index.html"), "utf8");

const app = new Hono();
// Built files carry a hash of their content in their name, so a browser never has to ask again.
app.use("/_next/static/*", serveStatic({ root: client, precompressed: true, onFound: (_file, c) => c.header("Cache-Control", "public, max-age=31536000, immutable") }));
// Icons, the manifest and the service worker keep their names, so they are checked on every use.
const publicFile = serveStatic({ root: client, onFound: (_file, c) => c.header("Cache-Control", "public, max-age=0") });
app.get("/:file{[\\w-]+\\.(?:js|png|svg|webmanifest)}", publicFile);
createApp(() => html, app);

const server = serve({ fetch: app.fetch, port: Number(process.env.PORT || 3000), hostname: process.env.HOSTNAME || "0.0.0.0" }, ({ address, port }) => {
  log.info(`Paralog is listening on http://${address}:${port}`);
}) as Server;

// Docker stops the container with SIGTERM. Requests under way, such as a save, get a moment to finish.
function shutDown() {
  const force = setTimeout(() => server.closeAllConnections(), SHUTDOWN_GRACE_MS);
  const idle = setInterval(() => server.closeIdleConnections(), 50);
  server.close(async () => {
    clearTimeout(force);
    clearInterval(idle);
    await flushTelemetry();
    process.exit(0);
  });
  endEntryStreams();
}
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, shutDown);
