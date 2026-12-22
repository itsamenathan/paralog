import { Hono } from "hono";
import { compress } from "hono/compress";
import { isAuthenticated, loginOptions } from "@/lib/auth";
import { entriesMentioning, entriesTagged } from "@/lib/journal";
import { PAGE_DATA_ID, type PageData } from "@/lib/page-data";
import { withCookies } from "@/lib/request/cookies";
import { answer } from "./answer";

type RouteHandler = (request: Request, route: { params: Record<string, string> }) => Response | Promise<Response>;

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;

// Every app/**/route.ts answers at its own folder's path: `[id]` is one path
// segment and `[...path]` is the rest of the path.
const routeModules = import.meta.glob<Record<string, unknown>>("../app/**/route.ts", { eager: true });

function mountRoutes(app: Hono) {
  for (const [file, module] of Object.entries(routeModules)) {
    const route = file.slice("../app".length, -"/route.ts".length);
    const pattern = route.replace(/\[\.\.\.(\w+)\]/g, ":$1{.+}").replace(/\[(\w+)\]/g, ":$1");
    app.all(pattern, (c) => answer(c.req.raw, route, () => {
      const method = METHODS.find((name) => name === c.req.method);
      // A HEAD request falls back to GET; Hono drops the body.
      const handler = method && (module[method] ?? (method === "HEAD" ? module.GET : undefined));
      if (!handler) return new Response(null, { status: 405, headers: { Allow: METHODS.filter((name) => module[name]).join(", ") } });
      return withCookies(c.req.raw, () => (handler as RouteHandler)(c.req.raw, { params: c.req.param() as Record<string, string> }));
    }));
  }
  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
}

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  // Pages carry the owner's writing, so nothing but the service worker keeps a copy.
  "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
};

// `html` returns index.html, which Vite has pointed at the client's scripts.
function mountPages(app: Hono, html: (pathname: string) => string | Promise<string>) {
  const render = async (pathname: string, data: PageData, status = 200) => {
    // "<" is escaped so writing in an Entry excerpt cannot close the script element.
    const json = JSON.stringify(data).replace(/</g, "\\u003c");
    const body = (await html(pathname)).replace("<!--page-data-->", () => `<script id="${PAGE_DATA_ID}" type="application/json">${json}</script>`);
    return new Response(body, { status, headers: PAGE_HEADERS });
  };
  const page = (pattern: string, data: (name: string) => PageData) => app.get(pattern, (c) => answer(c.req.raw, pattern, () => withCookies(c.req.raw, async () =>
    render(c.req.path, await isAuthenticated() ? data(c.req.param("name") ?? "") : { page: "login", ...loginOptions() }))));
  const named = (value: string, sigil: "#" | "@") => {
    const name = value.normalize("NFC");
    return name.startsWith(sigil) ? name.slice(1) : name;
  };

  page("/", () => ({ page: "journal" }));
  page("/attachments", () => ({ page: "attachments" }));
  page("/tags/:name", (value) => { const name = named(value, "#"); return { page: "tag", name, entries: entriesTagged(name) }; });
  page("/people/:name", (value) => { const name = named(value, "@"); return { page: "person", name, entries: entriesMentioning(name) }; });
  app.notFound((c) => c.req.method === "GET" && c.req.header("accept")?.includes("text/html")
    ? render(c.req.path, { page: "not-found" }, 404)
    : c.text("Not found", 404));
}

// `app` may already serve files, as it does in production.
export function createApp(html: (pathname: string) => string | Promise<string>, app = new Hono()) {
  // Attachments are sent as they are: the service worker only keeps the ones whose Content-Length it can read.
  const compressed = compress();
  app.use("/api/*", (c, next) => /^\/api\/(files|attachments\/thumbnail|immich\/thumbnail)(\/|$)/.test(c.req.path) ? next() : compressed(c, next));
  mountRoutes(app);
  mountPages(app, html);
  return app;
}
