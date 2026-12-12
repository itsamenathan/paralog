import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { settings, updateSettings } from "@/lib/journal";
import { notificationSettings, updateNotificationSettings } from "@/lib/notifications";
export const runtime = "nodejs";
export const GET = guard("api", () => NextResponse.json({ ...settings(), ...notificationSettings() }));
export const PUT = guard("api", async (request) => {
  try {
    const values = await request.json();
    return NextResponse.json({ ...updateSettings(values), ...updateNotificationSettings(values) });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid settings" }, { status: 400 }); }
});
