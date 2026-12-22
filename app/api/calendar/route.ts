import { entriesForMonth } from "@/lib/journal";
import { guard } from "@/lib/request";

export const GET = guard("api", { month: "month" }, (_request, { query: { month } }) => {
  const entries = entriesForMonth(month);
  return Response.json({ dates: entries.map((entry) => entry.date), entries });
});
