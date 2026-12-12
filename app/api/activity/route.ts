import { NextResponse } from "next/server";
import { guard } from "@/lib/request";
import { activitiesForDate } from "@/lib/day-providers";

export const runtime = "nodejs";

export const GET = guard("api", { date: "date" }, async (request, { query: { date } }) => {
  const offset = Number.parseInt(request.nextUrl.searchParams.get("utcOffset") || "0", 10);
  const nextOffset = Number.parseInt(request.nextUrl.searchParams.get("nextUtcOffset") || String(offset), 10);
  if (![offset, nextOffset].every((value) => Number.isInteger(value) && value >= -840 && value <= 840)) {
    return NextResponse.json({ error: "A valid timezone offset is required." }, { status: 400 });
  }
  const providers = request.nextUrl.searchParams.getAll("provider");
  return NextResponse.json(await activitiesForDate(date, { utcOffsetMinutes: offset, nextUtcOffsetMinutes: nextOffset }, providers.length ? providers : undefined));
});
