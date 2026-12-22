import { guard } from "@/lib/request";
import { notificationBootstrap, registerPushSubscription, removePushSubscription } from "@/lib/notifications";

export const GET = guard("api", () => Response.json(notificationBootstrap()));

export const POST = guard("api", async (request) => {
  try {
    const body = await request.json();
    return Response.json(registerPushSubscription(body.subscription));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid subscription" }, { status: 400 });
  }
});

export const DELETE = guard("api", async (request) => {
  try {
    const body = await request.json();
    return Response.json(removePushSubscription(body.endpoint));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Invalid subscription" }, { status: 400 });
  }
});
