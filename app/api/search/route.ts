import { guard } from "@/lib/request";
import { searchEntries } from "@/lib/journal";

export const GET = guard("api", (request) => {
  const query = new URL(request.url).searchParams.get("q")?.trim() || "";
  if (!query) return Response.json({ results: [] });
  if (query.length > 120) return Response.json({ error: "Search queries can be up to 120 characters." }, { status: 400 });
  return Response.json({ results: searchEntries(query) });
});
