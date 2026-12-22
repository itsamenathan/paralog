import { publicRoute } from "@/lib/request";
import { passwordConfigured, passwordMatches, signIn } from "@/lib/auth";
import { requestIsSecure } from "@/lib/request-origin";
import { clearLoginFailures, loginClient, loginRetryAfter, recordLoginFailure, type LoginThrottle } from "@/lib/login-throttle";

const globalThrottle = globalThis as typeof globalThis & { paralogLoginThrottle?: LoginThrottle };
const throttle = globalThrottle.paralogLoginThrottle ??= new Map();

export const POST = publicRoute(async (request: Request) => {
  if (!passwordConfigured()) return Response.json({ error: "Set PARALOG_PASSWORD before using Paralog." }, { status: 503 });
  const client = loginClient(request.headers);
  const retryAfter = loginRetryAfter(throttle, client);
  if (retryAfter > 0) {
    const seconds = Math.ceil(retryAfter / 1000);
    return Response.json({ error: `Too many attempts. Try again in ${Math.ceil(seconds / 60)} minute${seconds > 60 ? "s" : ""}.` }, { status: 429, headers: { "Retry-After": String(seconds) } });
  }
  let password: unknown;
  try { ({ password } = await request.json()); } catch { /* Treated as a wrong password below. */ }
  if (typeof password !== "string" || !passwordMatches(password)) {
    recordLoginFailure(throttle, client);
    return Response.json({ error: "Incorrect password." }, { status: 401 });
  }
  clearLoginFailures(throttle, client);
  await signIn(requestIsSecure(request));
  return Response.json({ ok: true });
});
