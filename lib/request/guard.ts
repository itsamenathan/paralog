import { isRealDate } from "../iso-date.ts";

// The one place route handlers get their sign-in check, their unauthorized
// response, and their `date`/`month` query parsing. Tests supply a fake sign-in
// check and `lib/request.ts` binds the guard to the real one.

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
export type GuardedHandler<S extends QuerySpec, Route> = (request: Request, input: GuardInput<S, Route>) => Response | Promise<Response>;

const MONTH = /^\d{4}-\d{2}$/;

export const isDate = isRealDate;
export const isMonth = (value: string) => MONTH.test(value) && isRealDate(`${value}-01`);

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

// How a handler may be reached. The server refuses to start with a route handler
// that says neither, so a forgotten guard is an error and not an open door.
export type Access = { access: "session"; kind: RequestKind } | { access: "public" };
const handlerAccess = Symbol.for("paralog.handler-access");

function declare<Handler extends (...input: never[]) => unknown>(handler: Handler, access: Access): Handler {
  return Object.assign(handler, { [handlerAccess]: access });
}

export function accessOf(handler: unknown): Access | undefined {
  return typeof handler === "function" ? (handler as { [handlerAccess]?: Access })[handlerAccess] : undefined;
}

// For the few routes that work without a session because they start or end one.
export const publicRoute = <Handler extends (request: Request) => Promise<Response>>(handler: Handler) => declare(handler, { access: "public" });

export function createGuard(authenticated: () => Promise<boolean>) {
  function guard<Route = unknown>(kind: RequestKind, handler: GuardedHandler<{}, Route>): (request: Request, route: Route) => Promise<Response>;
  function guard<S extends QuerySpec, Route = unknown>(kind: RequestKind, query: S, handler: GuardedHandler<S, Route>): (request: Request, route: Route) => Promise<Response>;
  function guard(kind: RequestKind, ...rest: [GuardedHandler<QuerySpec, unknown>] | [QuerySpec, GuardedHandler<QuerySpec, unknown>]) {
    const [spec, handler] = rest.length === 1 ? [{}, rest[0]] : rest;
    return declare(async (request: Request, route: unknown) => {
      // The sign-in check comes first, so a signed-out request learns nothing
      // about which parameters would have been valid.
      if (!await authenticated()) return unauthorized(kind);
      const parsed = parseQuery(request.url, spec);
      if ("error" in parsed) return invalidInput(kind, parsed.error);
      return handler(request, { query: parsed.query as ParsedQuery<QuerySpec>, route });
    }, { access: "session", kind });
  }
  return guard;
}
