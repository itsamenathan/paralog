import { guard } from "@/lib/request";
import { sendTestNotification } from "@/lib/notifications";

export const POST = guard("api", async (request) => {
  try {
    const body = await request.json();
    return Response.json(await sendTestNotification(body.endpoint, body.title, body.body));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to send test notification" }, { status: 400 });
  }
});
