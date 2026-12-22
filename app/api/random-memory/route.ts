import { guard } from "@/lib/request";
import { randomMemory } from "@/lib/journal";
import type { RandomMemoryScope } from "@/lib/journal-insight-types";

export const GET = guard("api", { date: "date" }, (request, { query: { date } }) => {
  const scope = new URL(request.url).searchParams.get("scope");
  if (!scope || !(["all", "month", "season"] as string[]).includes(scope)) return Response.json({ error: "A valid scope is required." }, { status: 400 });
  return Response.json({ memory: randomMemory(date, scope as RandomMemoryScope) });
});
