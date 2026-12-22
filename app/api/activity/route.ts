import { guard } from "@/lib/request";
import { activitiesForDate } from "@/lib/day-providers";

export const GET = guard("api", { date: "date" }, async (request, { query: { date } }) => {
  const params = new URL(request.url).searchParams;
  const offset = Number.parseInt(params.get("utcOffset") || "0", 10);
  const nextOffset = Number.parseInt(params.get("nextUtcOffset") || String(offset), 10);
  if (![offset, nextOffset].every((value) => Number.isInteger(value) && value >= -840 && value <= 840)) {
    return Response.json({ error: "A valid timezone offset is required." }, { status: 400 });
  }
  const providers = params.getAll("provider");
  return Response.json(await activitiesForDate(date, { utcOffsetMinutes: offset, nextUtcOffsetMinutes: nextOffset }, providers.length ? providers : undefined));
});
