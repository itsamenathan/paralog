import { guard } from "@/lib/request";
import { revisionsForDate } from "@/lib/journal";

export const GET = guard("api", { date: "date" }, (_request, { query: { date } }) => {
  return Response.json({ revisions: revisionsForDate(date) });
});
