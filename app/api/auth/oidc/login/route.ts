import { publicRoute } from "@/lib/request";
import { setCookie } from "@/lib/request/cookies";
import { oidcConfig, sessionSecret } from "@/lib/auth";
import { log } from "@/lib/log";
import { newPending, OIDC_COOKIE_PATH, OIDC_PENDING_COOKIE, OIDC_PENDING_MAX_AGE_SECONDS, sealPending, secureCookies } from "@/lib/oidc";
import { authorizationUrl } from "@/lib/oidc-provider";

const back = (error: string) => new Response(null, { status: 303, headers: { Location: `/?oidc_error=${error}` } });

export const GET = publicRoute(async (request: Request) => {
  const config = oidcConfig();
  if (!config) return back("unavailable");
  try {
    const pending = newPending(new URL(request.url).searchParams.get("returnTo"));
    const location = String(await authorizationUrl(config, pending));
    // Lax still sends the cookie on the provider's top-level redirect back to the callback.
    setCookie(OIDC_PENDING_COOKIE, sealPending(pending, sessionSecret()), { httpOnly: true, sameSite: "lax", secure: secureCookies(config), maxAge: OIDC_PENDING_MAX_AGE_SECONDS, path: OIDC_COOKIE_PATH });
    return new Response(null, { status: 303, headers: { Location: location } });
  } catch (error) {
    log.error("Pocket ID sign-in could not start", error, { issuer: config.issuer });
    return back("unavailable");
  }
});
