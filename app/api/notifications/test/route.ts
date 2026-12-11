import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { sendTestNotification } from "@/lib/notifications";

export const runtime = "nodejs";

export const POST = guard("api", async (request) => {
  try {
    const body = await request.json();
    return NextResponse.json(await sendTestNotification(body.endpoint, body.title, body.body));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to send test notification" }, { status: 400 });
  }
});
