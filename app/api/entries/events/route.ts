import { guard } from "@/lib/request";
import { subscribeToEntryChanges } from "@/lib/entry-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = guard("api", (request) => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const send = (value: string) => {
        if (!closed) controller.enqueue(encoder.encode(value));
      };
      const unsubscribe = subscribeToEntryChanges((change) => {
        send(`data: ${JSON.stringify(change)}\n\n`);
      });
      const heartbeat = setInterval(() => send(": heartbeat\n\n"), 20_000);
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        controller.close();
      };

      send("retry: 1500\n\n");
      request.signal.addEventListener("abort", close, { once: true });
    },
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
