import { AsyncLocalStorage } from "node:async_hooks";

// The cookies of the request being answered. `server/app.ts` runs every handler
// inside withCookies, so the sign-in code can read and set them without the
// request being passed through every call.
type CookieOptions = { httpOnly?: boolean; sameSite?: "lax" | "strict"; secure?: boolean; maxAge?: number; path?: string };

const requests = new AsyncLocalStorage<{ header: string; set: string[] }>();

function current() {
  const store = requests.getStore();
  if (!store) throw new Error("Cookies are only available while answering a request.");
  return store;
}

export async function withCookies(request: Request, respond: () => Response | Promise<Response>): Promise<Response> {
  const store = { header: request.headers.get("cookie") ?? "", set: [] as string[] };
  const response = await requests.run(store, async () => respond());
  for (const cookie of store.set) response.headers.append("Set-Cookie", cookie);
  return response;
}

export function requestCookie(name: string): string | undefined {
  for (const part of current().header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    try { return decodeURIComponent(value); } catch { return value; }
  }
  return undefined;
}

export function setCookie(name: string, value: string, options: CookieOptions = {}) {
  current().set.push([
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? "/"}`,
    options.maxAge !== undefined && `Max-Age=${options.maxAge}`,
    options.httpOnly && "HttpOnly",
    options.secure && "Secure",
    options.sameSite && `SameSite=${options.sameSite}`,
  ].filter(Boolean).join("; "));
}

export function deleteCookie(name: string) { setCookie(name, "", { maxAge: 0 }); }
