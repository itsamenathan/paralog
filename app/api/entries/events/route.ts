import { guard } from "@/lib/request";
import { onEntryStreamsEnd, subscribeToEntryChanges } from "@/lib/entry-events";

export const GET = guard("api", (request) => {
  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (value: string) => controller.enqueue(encoder.encode(value));
      const unsubscribe = subscribeToEntryChanges((change) => send(`data: ${JSON.stringify(change)}\n\n`));
      const heartbeat = setInterval(() => send(": heartbeat\n\n"), 20_000);
      const offEnd = onEntryStreamsEnd(() => close());
      stop = () => {
        clearInterval(heartbeat);
        unsubscribe();
        offEnd();
        stop = () => {};
      };
      const close = () => {
        stop();
        try { controller.close(); } catch { /* The reader already cancelled it. */ }
      };

      send("retry: 1500\n\n");
      request.signal.addEventListener("abort", close, { once: true });
    },
    // A closed tab can cancel the stream without aborting the request; writing to it after that throws.
    cancel() { stop(); },
  });

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-cache, no-transform",
      "Content-Type": "text/event-stream",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
});
