import type { NextRequest } from "next/server";

// The one place route handlers get their sign-in check, their unauthorized
// response, and their `date`/`month` query parsing. It imports nothing from the
// app, so tests can drive it with a fake sign-in check; `lib/request.ts` binds
// it to the real one.

// What the caller is: the client or a script fetching JSON ("api"), a browser
// loading bytes for an <img> or a download ("file"), or a browser following a
// link that opens as a page ("navigation").
export type RequestKind = "api" | "file" | "navigation";

// A query parameter to read: "date" is YYYY-MM-DD and "month" is YYYY-MM. A
// trailing "?" makes the parameter optional; a value that is present must
// still be valid.
export type QueryField = "date" | "date?" | "month" | "month?";
export type QuerySpec = Record<string, QueryField>;
export type ParsedQuery<S extends QuerySpec> = { [K in keyof S]: S[K] extends `${string}?` ? string | undefined : string };

export type GuardInput<S extends QuerySpec, Route> = { query: ParsedQuery<S>; route: Route };
export type GuardedHandler<S extends QuerySpec, Route> = (request: NextRequest, input: GuardInput<S, Route>) => Response | Promise<Response>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

// Kept as they were in the routes: the pattern is checked, not whether the day exists.
export function isDate(value: string) { return DATE.test(value); }
export function isMonth(value: string) { return MONTH.test(value); }

const text = (message: string, status: number) => new Response(message, { status, headers: { "Content-Type": "text/plain;charset=UTF-8" } });

export function unauthorized(kind: RequestKind): Response {
  if (kind === "api") return Response.json({ error: "Unauthorized" }, { status: 401 });
  // A link followed from the page: a signed-out visitor lands on the sign-in
  // page, by a relative address so they stay on the origin the browser used.
  if (kind === "navigation") return new Response(null, { status: 303, headers: { Location: "/" } });
  return text("Unauthorized", 401);
}

export function invalidInput(kind: RequestKind, message: string): Response {
  return kind === "api" ? Response.json({ error: message }, { status: 400 }) : text(message, 400);
}

type Parsed = { query: Record<string, string | undefined> } | { error: string };

function parseQuery(url: string, spec: QuerySpec): Parsed {
  const params = new URL(url).searchParams;
  const query: Record<string, string | undefined> = {};
  for (const [name, field] of Object.entries(spec)) {
    const type = field.startsWith("month") ? "month" : "date";
    const value = params.get(name) || undefined;
    if (value === undefined) {
      if (!field.endsWith("?")) return { error: `A valid ${type} is required.` };
    } else if (!(type === "month" ? isMonth(value) : isDate(value))) {
      return { error: `A valid ${type} is required.` };
    }
    query[name] = value;
  }
  return { query };
}

export function createGuard(authenticated: () => Promise<boolean>) {
  function guard<Route = unknown>(kind: RequestKind, handler: GuardedHandler<{}, Route>): (request: NextRequest, route: Route) => Promise<Response>;
  function guard<S extends QuerySpec, Route = unknown>(kind: RequestKind, query: S, handler: GuardedHandler<S, Route>): (request: NextRequest, route: Route) => Promise<Response>;
  function guard(kind: RequestKind, ...rest: [GuardedHandler<QuerySpec, unknown>] | [QuerySpec, GuardedHandler<QuerySpec, unknown>]) {
    const [spec, handler] = rest.length === 1 ? [{}, rest[0]] : rest;
    return async (request: NextRequest, route: unknown) => {
      // The sign-in check comes first: it reads the session cookie, which is
      // also what keeps Next.js from prerendering the route.
      if (!await authenticated()) return unauthorized(kind);
      const parsed = parseQuery(request.url, spec);
      if ("error" in parsed) return invalidInput(kind, parsed.error);
      return handler(request, { query: parsed.query as ParsedQuery<QuerySpec>, route });
    };
  }
  return guard;
}
