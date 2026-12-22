import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { allSettings, saveSettings } from "@/lib/settings";
export const runtime = "nodejs";
export const GET = guard("api", () => NextResponse.json(allSettings()));
export const PUT = guard("api", async (request) => {
  try {
    return NextResponse.json(saveSettings(await request.json()));
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid settings" }, { status: 400 }); }
});
