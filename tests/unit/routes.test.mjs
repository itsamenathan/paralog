import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "vite-plus/test";
import { createGuard } from "../../lib/request/guard.ts";

const root = path.resolve(import.meta.dirname, "../..");
const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

// Routes that are reachable without a session because they are how a session starts.
const PUBLIC_ROUTES = [
  "app/api/auth/login/route.ts",
  "app/api/auth/logout/route.ts",
  "app/api/auth/oidc/callback/route.ts",
  "app/api/auth/oidc/login/route.ts",
];

const isRouteFile = (name) => /^route\.(?:[cm]?[jt]s|[jt]sx)$/.test(name);

function routeFiles(dir = path.join(root, "app")) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return isRouteFile(entry.name) ? [path.relative(root, full).split(path.sep).join("/")] : [];
  });
}

// Every handler a route file exports, as written: `export function GET`, `export const GET = ...`, or `export { x as GET }`.
function exportedHandlers(code) {
  const handlers = [];
  // A commented-out handler is not a handler, whichever way it is written.
  const source = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
  const methods = HTTP_METHODS.join("|");
  for (const match of source.matchAll(new RegExp(`export\\s+(?:async\\s+)?function\\s+(${methods})\\b`, "g"))) handlers.push({ method: match[1], wrapped: false });
  const guarded = (expression) => /^guard\(\s*["'](api|file|navigation)["']/.test(expression);
  for (const match of source.matchAll(new RegExp(`export\\s+const\\s+(${methods})\\s*=\\s*([^\\n]*)`, "g"))) {
    // `export const GET = respond;` is wrapped when `const respond = guard(...)` says so.
    const alias = /^(\w+);?$/.exec(match[2].trim())?.[1];
    const aliased = alias ? new RegExp(`\\bconst\\s+${alias}\\s*=\\s*([^\\n]*)`).exec(source)?.[1] : undefined;
    handlers.push({ method: match[1], wrapped: guarded(match[2]) || (aliased !== undefined && guarded(aliased)) });
  }
  for (const match of source.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const name of match[1].split(",")) {
      const method = name.trim().split(/\s+as\s+/).pop();
      if (HTTP_METHODS.includes(method)) handlers.push({ method, wrapped: false });
    }
  }
  return handlers;
}

test("the route enumeration finds the routes and the public list is current", () => {
  const routes = routeFiles();
  assert.ok(routes.length > 25, `expected to find the app's routes, found ${routes.length}`);
  for (const publicRoute of PUBLIC_ROUTES) assert.ok(routes.includes(publicRoute), `${publicRoute} is on the public list but is not a route`);
  assert.ok(routes.includes("app/api/entries/route.ts"));
  assert.ok(routes.includes("app/attachments/[...path]/route.ts"));
});

test("the handler scan tells wrapped handlers from bare ones", () => {
  assert.deepEqual(exportedHandlers('export const GET = guard("api", async () => Response.json({}));'), [{ method: "GET", wrapped: true }]);
  assert.deepEqual(exportedHandlers('export const GET = guard("file", respond);'), [{ method: "GET", wrapped: true }]);
  assert.deepEqual(exportedHandlers("export async function GET() {}"), [{ method: "GET", wrapped: false }]);
  assert.deepEqual(exportedHandlers("export function POST() {}"), [{ method: "POST", wrapped: false }]);
  assert.deepEqual(exportedHandlers("export const GET = respond;"), [{ method: "GET", wrapped: false }]);
  assert.deepEqual(exportedHandlers("const respond = async () => {};\nexport const GET = respond;"), [{ method: "GET", wrapped: false }]);
  assert.deepEqual(exportedHandlers("const respond = guard('file', handle);\nexport const GET = respond;\nexport const HEAD = respond;"), [{ method: "GET", wrapped: true }, { method: "HEAD", wrapped: true }]);
  assert.deepEqual(exportedHandlers("export { respond as GET };"), [{ method: "GET", wrapped: false }]);
  assert.deepEqual(exportedHandlers('export const runtime = "nodejs";'), []);
});

test("the handler scan ignores commented-out code", () => {
  assert.deepEqual(exportedHandlers('// export const GET = guard("api", handle);\nexport async function GET() {}'), [{ method: "GET", wrapped: false }]);
  assert.deepEqual(exportedHandlers('/* export const GET = guard("api", handle); */\nexport async function GET() {}'), [{ method: "GET", wrapped: false }]);
  assert.deepEqual(exportedHandlers('// export async function GET() {}\nexport const GET = guard("api", handle);'), [{ method: "GET", wrapped: true }]);
  assert.deepEqual(exportedHandlers('// export const POST = guard("api", handle);'), []);
});

test("the route enumeration notices a route file of any extension", () => {
  assert.equal(isRouteFile("route.ts"), true);
  assert.equal(isRouteFile("route.tsx"), true);
  assert.equal(isRouteFile("route.js"), true);
  assert.equal(isRouteFile("route.mjs"), true);
  assert.equal(isRouteFile("route.test.ts"), false);
  assert.equal(isRouteFile("page.tsx"), false);
});

for (const route of routeFiles().filter((file) => !PUBLIC_ROUTES.includes(file))) {
  test(`${route} wraps every handler in guard()`, () => {
    const source = fs.readFileSync(path.join(root, route), "utf8");
    assert.match(source, /from ["']@\/lib\/request["']/, "imports guard from @/lib/request");
    const handlers = exportedHandlers(source);
    assert.ok(handlers.length > 0, "exports at least one handler");
    for (const handler of handlers) assert.ok(handler.wrapped, `${handler.method} must be exported as guard("api" | "file" | "navigation", ...)`);
    assert.doesNotMatch(source, /isAuthenticated/, "does not repeat the sign-in check by hand");
  });
}

test("the public routes do not use the guard, so the list cannot hide a guarded route", () => {
  for (const route of PUBLIC_ROUTES) assert.doesNotMatch(fs.readFileSync(path.join(root, route), "utf8"), /guard\(/);
});

test("the entries route leaves publishing the change event to saveEntry, so a save is announced once", () => {
  const source = fs.readFileSync(path.join(root, "app/api/entries/route.ts"), "utf8");
  assert.doesNotMatch(source, /publishEntryChange|entry-events/);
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
