import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { notificationBootstrap, registerPushSubscription, removePushSubscription } from "@/lib/notifications";

export const runtime = "nodejs";

export const GET = guard("api", () => NextResponse.json(notificationBootstrap()));

export const POST = guard("api", async (request) => {
  try {
    const body = await request.json();
    return NextResponse.json(registerPushSubscription(body.subscription));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid subscription" }, { status: 400 });
  }
});

export const DELETE = guard("api", async (request) => {
  try {
    const body = await request.json();
    return NextResponse.json(removePushSubscription(body.endpoint));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid subscription" }, { status: 400 });
  }
});
