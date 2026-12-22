import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterAll, beforeAll, test } from "vite-plus/test";
import { createGuard } from "../../lib/request/guard.ts";

const root = path.resolve(import.meta.dirname, "../..");
const COOKIE_PASSWORD = "correct horse";
let tempRoot;
let mounted;
let app;
let mountRoutes;
let useDataDir;
let cookie;

// The real app, answering in-process on a temporary journal.
beforeAll(async () => {
  process.chdir(root);
  process.env.PARALOG_LOG_LEVEL = "silent";
  process.env.PARALOG_PASSWORD = COOKIE_PASSWORD;
  process.env.PARALOG_AUTH_SECRET = "routes-test";
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "paralog-routes-"));
  ({ useDataDir } = await import("@/lib/db"));
  useDataDir(tempRoot);
  let createApp;
  ({ createApp, mountRoutes } = await import("@/server/app"));
  app = createApp(() => "<html><!--page-data--></html>");
  mounted = mountRoutes(new Hono());
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: COOKIE_PASSWORD }) });
  cookie = login.headers.get("set-cookie").split(";")[0];
});

afterAll(() => {
  useDataDir?.();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

const signedInRequest = (url, init = {}) => app.request(url, { ...init, headers: { cookie, ...init.headers } });
const address = (route) => route.replace("[...path]", "2026/01/photo.png").replace(/\[\w+\]/g, "1");

test("every route is mounted, and only the sign-in routes are public", () => {
  const files = fs.globSync("app/**/route.*", { cwd: root });
  assert.ok(files.length > 25);
  assert.deepEqual([...new Set(mounted.map(({ route }) => `app${route}/route.ts`))].sort(), files.sort());
  assert.deepEqual(mounted.filter(({ access }) => access.access === "public").map(({ route, method }) => `${method} ${route}`).sort(), [
    "GET /api/auth/oidc/callback",
    "GET /api/auth/oidc/login",
    "POST /api/auth/login",
    "POST /api/auth/logout",
  ]);
});

test("without a session every other route refuses, whatever it is sent", async () => {
  for (const { route, method, access } of mounted) {
    if (access.access === "public") continue;
    const response = await app.request(address(route), { method, ...(method === "GET" || method === "HEAD" ? {} : { body: "{" }) });
    assert.equal(response.status, access.kind === "navigation" ? 303 : 401, `${method} ${route}`);
  }
});

test("the server refuses to start with a handler that says nothing about who may call it", () => {
  const mount = (module) => () => mountRoutes(new Hono(), { "../app/api/new/route.ts": module });
  assert.throws(mount({ GET: () => Response.json({}) }), /GET in app\/api\/new\/route\.ts must be wrapped/);
  assert.throws(mount({ GET: signedIn("api", () => Response.json({})), POST: async () => Response.json({}) }), /POST/);
  assert.doesNotThrow(mount({ GET: signedIn("api", () => Response.json({})) }));
});

test("a fixed path wins over a parameter in the same place", async () => {
  const answering = (name) => ({ GET: signedIn("api", () => new Response(name)) });
  const routes = new Hono();
  mountRoutes(routes, {
    "../app/files/[...path]/route.ts": answering("rest"),
    "../app/files/[id]/route.ts": answering("id"),
    "../app/files/latest/route.ts": answering("latest"),
  });
  assert.equal(await (await routes.request("/files/latest")).text(), "latest");
  assert.equal(await (await routes.request("/files/7")).text(), "id");
  assert.equal(await (await routes.request("/files/7/8")).text(), "rest");
});

test("answers are compressed, except files, whose length the service worker has to read", async () => {
  const body = "word ".repeat(1_000);
  const routes = new Hono();
  mountRoutes(routes, {
    "../app/data/route.ts": { GET: signedIn("api", () => Response.json({ body })) },
    "../app/photo/route.ts": { GET: signedIn("file", () => new Response(body, { headers: { "Content-Type": "text/plain", "Content-Length": String(body.length) } })) },
  });
  const headers = { "Accept-Encoding": "gzip" };
  assert.equal((await routes.request("/data", { headers })).headers.get("content-encoding"), "gzip");
  const photo = await routes.request("/photo", { headers });
  assert.equal(photo.headers.get("content-encoding"), null);
  assert.equal(photo.headers.get("content-length"), String(body.length));
});

test("saving an Entry answers bad input with 400, and announces a good save once", async () => {
  const put = (date, body) => signedInRequest(`/api/entries?date=${date}`, { method: "PUT", body });
  for (const body of ["{", "null", "[]", '{"content":5}', '{"content":"a","baseVersion":1}']) assert.equal((await put("2026-01-02", body)).status, 400, body);
  assert.equal((await put("2026-02-31", '{"content":"a"}')).status, 400, "31 February is not a Day");
  const { subscribeToEntryChanges } = await import("@/lib/entry-events");
  const heard = [];
  const stop = subscribeToEntryChanges(({ date }) => heard.push(date));
  assert.equal((await put("2026-01-02", '{"content":"Good."}')).status, 200);
  stop();
  assert.deepEqual(heard, ["2026-01-02"]);
  assert.equal((await (await signedInRequest("/api/entries?date=2026-01-02")).json()).content, "Good.\n");
});

test("unknown paths and methods are refused", async () => {
  assert.equal((await signedInRequest("/api/nothing")).status, 404);
  const response = await signedInRequest("/api/calendar", { method: "DELETE" });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
});

test("pages show the sign-in page until there is a session, then their own data", async () => {
  assert.match(await (await app.request("/tags/walk")).text(), /"page":"login"/);
  assert.match(await (await signedInRequest("/tags/walk")).text(), /"page":"tag"/);
  assert.equal((await signedInRequest("/nowhere", { headers: { accept: "text/html" } })).status, 404);
});

// The wrapper itself, with a fake sign-in check instead of a session.

const get = (url) => new Request(`http://paralog.test${url}`);
const signedOut = createGuard(async () => false);
const signedIn = createGuard(async () => true);
const never = () => { throw new Error("the handler must not run"); };

const UNAUTHORIZED = [
  { kind: "api", status: 401, type: "application/json", body: '{"error":"Unauthorized"}' },
  { kind: "file", status: 401, type: "text/plain;charset=UTF-8", body: "Unauthorized" },
  { kind: "navigation", status: 303, type: null, body: "", location: "/" },
];

for (const { kind, status, type, body, location } of UNAUTHORIZED) {
  test(`a ${kind} request without a session gets its unauthorized response`, async () => {
    const response = await signedOut(kind, never)(get("/anything?date=2026-01-02"), undefined);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("content-type"), type);
    assert.equal(response.headers.get("location"), location ?? null);
    assert.equal(await response.text(), body);
  });

  test(`a ${kind} request with an invalid date but no session is unauthorized, not a bad request`, async () => {
    const response = await signedOut(kind, { date: "date" }, never)(get("/anything?date=nope"), undefined);
    assert.equal(response.status, status);
  });
}

const INVALID = [
  { kind: "api", type: "application/json", body: (message) => JSON.stringify({ error: message }) },
  { kind: "file", type: "text/plain;charset=UTF-8", body: (message) => message },
  { kind: "navigation", type: "text/plain;charset=UTF-8", body: (message) => message },
];
const BAD_INPUT = [
  { spec: { date: "date" }, url: "/x", message: "A valid date is required." },
  { spec: { date: "date" }, url: "/x?date=", message: "A valid date is required." },
  { spec: { date: "date" }, url: "/x?date=2026-1-2", message: "A valid date is required." },
  { spec: { date: "date" }, url: "/x?date=2026-01-02T00", message: "A valid date is required." },
  { spec: { date: "date" }, url: "/x?date=2026-02-31", message: "A valid date is required." },
  { spec: { month: "month" }, url: "/x?month=2026-13", message: "A valid month is required." },
  { spec: { date: "date?" }, url: "/x?date=yesterday", message: "A valid date is required." },
  { spec: { from: "date?", to: "date?" }, url: "/x?from=2026-01-02&to=2026/01/05", message: "A valid date is required." },
  { spec: { month: "month" }, url: "/x", message: "A valid month is required." },
  { spec: { month: "month" }, url: "/x?month=2026-01-02", message: "A valid month is required." },
  { spec: { month: "month?" }, url: "/x?month=January", message: "A valid month is required." },
];

for (const { kind, type, body } of INVALID) {
  for (const { spec, url, message } of BAD_INPUT) {
    test(`a signed-in ${kind} request to ${url} with ${JSON.stringify(spec)} gets one consistent 400`, async () => {
      const response = await signedIn(kind, spec, never)(get(url), undefined);
      assert.equal(response.status, 400);
      assert.equal(response.headers.get("content-type"), type);
      assert.equal(await response.text(), body(message));
    });
  }
}

test("a signed-in request reaches the handler with parsed values and the route context", async () => {
  const route = { params: Promise.resolve({ id: "7" }) };
  let seen;
  const handler = signedIn("api", { date: "date", month: "month?", today: "date?" }, (_request, input) => {
    seen = input;
    return Response.json({ ok: true });
  });
  const response = await handler(get("/x?date=2026-01-02&today=2026-01-03"), route);
  assert.equal(response.status, 200);
  assert.deepEqual(seen.query, { date: "2026-01-02", month: undefined, today: "2026-01-03" });
  assert.equal(seen.route, route);
});

test("a handler without query parameters is not asked for any", async () => {
  const response = await signedIn("file", () => new Response("bytes"))(get("/x?date=whatever"), undefined);
  assert.equal(await response.text(), "bytes");
});

test("the session is checked before the query is read", async () => {
  const order = [];
  const guard = createGuard(async () => { order.push("session"); return true; });
  const request = get("/x?date=2026-01-02");
  Object.defineProperty(request, "url", { get() { order.push("query"); return "http://paralog.test/x?date=2026-01-02"; } });
  await guard("api", { date: "date" }, () => Response.json({}))(request, undefined);
  assert.deepEqual(order, ["session", "query"]);
});
