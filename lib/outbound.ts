import { SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";

// fetch() for calls to other services, inside a client span. The span names the
// service and the host only: addresses can hold a Day, a photo or coordinates.
export async function outboundFetch(service: string, input: string | URL, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? "GET";
  const attributes = { "http.request.method": method, "server.address": new URL(input).hostname, "peer.service": service };
  return trace.getTracer("paralog").startActiveSpan(`${method} ${service}`, { kind: SpanKind.CLIENT, attributes }, async (span) => {
    try {
      const response = await fetch(input, init);
      span.setAttribute("http.response.status_code", response.status);
      if (response.status >= 400) span.setStatus({ code: SpanStatusCode.ERROR });
      return response;
    } catch (error) {
      // The message can repeat the address, so only the kind of failure is kept.
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.setAttribute("error.type", error instanceof Error ? error.name : "unknown");
      throw error;
    } finally {
      span.end();
    }
  });
}
