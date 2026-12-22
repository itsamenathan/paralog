import { context, propagation, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { log } from "@/lib/log";

// Runs one request inside its server span, named by route rather than by path,
// so dates and names from the journal stay out of span names. A handler that
// throws is logged with its trace and answered with a plain 500.
export async function answer(request: Request, route: string, respond: () => Response | Promise<Response>): Promise<Response> {
  const parent = propagation.extract(context.active(), Object.fromEntries(request.headers));
  const attributes = { "http.request.method": request.method, "http.route": route };
  const span = trace.getTracer("paralog").startSpan(`${request.method} ${route}`, { kind: SpanKind.SERVER, attributes }, parent);
  return context.with(trace.setSpan(parent, span), async () => {
    let response: Response;
    try {
      response = await respond();
    } catch (error) {
      log.error(`Paralog request failed: ${request.method} ${new URL(request.url).pathname}`, error, attributes);
      span.recordException(error instanceof Error ? error : String(error));
      response = new Response("Internal Server Error", { status: 500 });
    }
    span.setAttribute("http.response.status_code", response.status);
    if (response.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();
    return response;
  });
}
