import assert from "node:assert/strict";
import { onTestFinished, test } from "vite-plus/test";
import { trace } from "@opentelemetry/api";
import { outboundFetch } from "../../lib/outbound.ts";

test("a call to another service leaves a span without the address it asked for", async () => {
  const spans = [];
  trace.setGlobalTracerProvider({ getTracer: () => ({
    startActiveSpan(name, options, run) {
      const span = { name, attributes: { ...options.attributes }, ended: false };
      spans.push(span);
      return run({
        setAttribute: (key, value) => { span.attributes[key] = value; },
        setStatus: (status) => { span.status = status; },
        end: () => { span.ended = true; },
      });
    },
  }) });
  const original = globalThis.fetch;
  onTestFinished(() => { trace.disable(); globalThis.fetch = original; });

  globalThis.fetch = async () => new Response("", { status: 503 });
  assert.equal((await outboundFetch("Geocoding", "https://places.example/reverse?lat=39.7")).status, 503);
  globalThis.fetch = async () => { throw new TypeError("could not reach https://places.example/reverse?lat=39.7"); };
  await assert.rejects(outboundFetch("Geocoding", "https://places.example/reverse?lat=39.7"), TypeError);

  assert.deepEqual(spans.map((span) => [span.name, span.attributes["server.address"], span.ended]), [
    ["GET Geocoding", "places.example", true],
    ["GET Geocoding", "places.example", true],
  ]);
  assert.equal(spans[0].attributes["http.response.status_code"], 503);
  assert.equal(spans[1].attributes["error.type"], "TypeError");
  assert.doesNotMatch(JSON.stringify(spans), /39\.7/);
});
